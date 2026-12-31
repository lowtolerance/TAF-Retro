// SPDX-License-Identifier: GPL-2.0-or-later
// node check.mjs path/to/TAF/packages/taf-scene-draft folder PROGRAM.EXE [seconds] [keys.txt] [cycles]
// Runs a DOS program and sends its graphics and sound through the general engine. Every pixel must match DOSBox.
// Each line of keys.txt is a time in milliseconds, a libretro key number, and 1 for down or 0 for up.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codec } from '../general-stream/codec.mjs';
import { readDos } from './dos-log.mjs';
import { DosSound, soundSetup } from './dos-sound.mjs';
import { ScreenTranslator } from './screen.mjs';

const [kit, folder, program, seconds = '30', keys, cycles = '15000'] = process.argv.slice(2);
if (!program) { console.error('Usage: node check.mjs path/to/TAF/packages/taf-scene-draft folder PROGRAM.EXE [seconds] [keys.txt] [cycles]'); process.exit(2); }
const load = f => import(pathToFileURL(resolve(kit, f)));
const { Engine } = await load('engine.mjs'), { Encoder, quantize } = await load('encoder.mjs'), { repaint } = await load('paint.mjs');
const tool = p => fileURLToPath(new URL('../../build/dos-stream/' + p, import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'dos-')), log = join(dir, 'log'), conf = join(dir, 'run.conf');
try {
  writeFileSync(conf, `[dosbox]\nmachine=svga_s3\n[cpu]\ncore=normal\ncycles=fixed ${+cycles}\n[mixer]\nrate=48000\n[sblaster]\nsbtype=sb16\noplrate=49716\n[speaker]\npcrate=48000\ntandy=off\ndisney=false\n[midi]\nmpu401=none\n[autoexec]\nmount c "${resolve(folder)}"\nc:\n${program}\n`);
  writeFileSync(join(dir, 'none'), '');
  execFileSync(tool('dos-run'), [tool('dosbox/libretro/dosbox_svn_libretro.so'), conf, keys ? resolve(keys) : join(dir, 'none'), seconds], { env: { ...process.env, DOSTAP: log }, stdio: ['ignore', 'ignore', 'inherit'] });
  const { encode, decode } = await codec(), sound = new DosSound({ encode }), rows = [];
  const colors = p => Array.from({ length: 256 }, (_, i) => ((p[i * 3] >> 2) << 12) | ((p[i * 3 + 1] >> 2) << 6) | (p[i * 3 + 2] >> 2));
  let server, client, shape, wrong = 0, text = 0, patched = 0, early = { fm: [], speaker: [] };
  for (const q of readDos(log)) {
    // Text screens already have a better path in TAF: they go out as text. Their sound settings still count.
    if (q.bpp !== 8 || (q.width === 640 && q.height === 400)) { text++; for (const k of ['fm', 'speaker']) early[k].push(...q[k].map(([, ...x]) => [0, ...x])); continue; }
    for (const k of ['fm', 'speaker']) q[k] = [...early[k], ...q[k]];
    early = { fm: [], speaker: [] };
    const v = q.vga && q.vga.pitch !== q.width ? q.vga : null, now = [q.width, q.height, v?.pitch, v?.memory.length].join();
    if (now !== shape) { shape = now; server = new ScreenTranslator({ Engine, Encoder, quantize, repaint, width: q.width, height: q.height, memory: v && { pitch: v.pitch, length: v.memory.length }, sound: soundSetup() }); client = new Engine(server.setup, [], decode); }
    const pixels = Uint16Array.from(q.screen), palette = colors(q.palette), heard = sound.frame({ total: q.total, fm: q.fm, speaker: q.speaker, pcm: q.stems.S });
    const packet = server.frame(pixels, palette, heard.extras, { vga: v, sound: heard.sound, notes: heard.notes }), { picture } = client.frame(packet);
    for (let i = 0; i < pixels.length; i++) if (picture[i] !== client.colors[palette[pixels[i]]]) wrong++;
    rows.push([packet.length, q.t]); patched += server.stats.patched - (server.was ?? 0); server.was = server.stats.patched;
  }
  let waiting = 0, late = 0, worst = 0, last = rows[0]?.[1] ?? 0;
  for (const [n, t] of rows) { waiting = Math.max(0, waiting - (t - last) * 6) + n + 3; last = t; worst = Math.max(worst, waiting / 6); if (waiting > 300) late++; }
  const total = rows.reduce((a, r) => a + r[0], 0), span = (rows.at(-1)?.[1] - rows[0]?.[1]) / 1000;
  console.log(`${rows.length} graphics frames, wrong pixels ${wrong}. Average ${(total / rows.length).toFixed(1)} bytes a frame, ${(total / span / 1000).toFixed(2)} KB a second. Frames patched ${patched}, text frames skipped ${text}. On a 48k modem ${((100 * late) / rows.length).toFixed(1)}% of frames wait over 50 ms, longest ${worst.toFixed(0)} ms.`);
  process.exitCode = wrong || !rows.length ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
