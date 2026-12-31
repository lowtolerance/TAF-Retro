// SPDX-License-Identifier: GPL-2.0-or-later
// node check.mjs path/to/TAF/packages/taf-scene-draft program.exe [frames] [buttons.txt] [sound.wav]
// Runs a PlayStation program and sends it through the general engine. All of video memory and the picture must match the emulator.
// Each line of buttons.txt is a frame and a libretro button mask.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codec } from '../general-stream/codec.mjs';
import { readPsx } from './psx-log.mjs';

const [kit, program, frames = '600', buttons, wav] = process.argv.slice(2);
if (!program) { console.error('Usage: node check.mjs path/to/TAF/packages/taf-scene-draft program.exe [frames] [buttons.txt] [sound.wav]'); process.exit(2); }
const load = f => import(pathToFileURL(resolve(kit, f)));
const { Engine } = await load('engine.mjs'), { Encoder, quantize } = await load('encoder.mjs'), { repaint } = await load('paint.mjs'), { Out } = await load('wire.mjs');
const { PsxTranslator } = await import('./psx.mjs'), tool = process.env.PSXTAP ?? fileURLToPath(new URL('../../build/psx-stream/psxtap', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'psx-')), log = join(dir, 'log');
try {
  execFileSync(tool, [resolve(program), buttons ? resolve(buttons) : '/dev/null', frames, log], { stdio: ['ignore', 'ignore', 'inherit'] });
  const { encode, decode } = await codec(), sizes = new Map(); for (const q of readPsx(log)) { const k = q.screen.w + 'x' + q.screen.h; sizes.set(k, (sizes.get(k) ?? 0) + 1); }
  const [width, height] = [...sizes].sort((a, b) => b[1] - a[1])[0][0].split('x').map(Number), server = new PsxTranslator({ Engine, Encoder, quantize, repaint, Out, width, height, room: 60, encode }), client = new Engine(server.setup, [], decode), rows = [], heard = [];
  let memory = 0, picture = 0, other = 0;
  for (const q of readPsx(log)) {
    const packet = server.frame(q), r = client.frame(packet), { b } = client.surfaces[0]; rows.push(packet.length); if (wav) heard.push(Buffer.from(r.samples.buffer.slice(0)));
    for (let i = 0; i < b.length; i++) if (b[i] !== q.vram[i]) memory++;
    // Three-byte color, used for films, is not drawn yet.
    const { x, y, w, h, status } = q.screen; if (w !== width || h !== height || status & (1 << 21)) { other++; continue; }
    for (let j = 0, o = 0; j < h; j++) for (let i = 0; i < w; i++, o++) if (r.picture[o] !== (status & (1 << 23) ? client.colors[0] : client.colors[q.vram[((y + j) & 511) * 1024 + ((x + i) & 1023)]])) picture++;
  }
  let waiting = 0, late = 0, worst = 0; const from = Math.min(60, rows.length >> 2), later = rows.slice(from); for (const n of rows) { waiting = Math.max(0, waiting - 100) + n + 3; worst = Math.max(worst, waiting / 6); } waiting = 0; let calm = 0; for (const n of later) { waiting = Math.max(0, waiting - 100) + n + 3; calm = Math.max(calm, waiting / 6); if (waiting > 300) late++; }
  const { stats: s } = server, avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  console.log(`${program.split('/').pop().padEnd(40)} ${width}x${height}, ${rows.length} frames. Wrong: memory ${memory}, picture ${picture}. First second ${rows.slice(0, from).reduce((a, b) => a + b, 0)} bytes, then ${avg(later).toFixed(1)} a frame, ${(avg(later) * 0.06).toFixed(2)} KB a second. Shapes ${(s.shapes / s.frames).toFixed(0)}, corners from 3D ${((100 * s.seen3d) / (s.corners || 1)).toFixed(0)}%, repaired frames ${s.repaired} (${s.pixels} pixels)${other ? ', other screen sizes ' + other : ''}. On a 48k modem ${((100 * late) / later.length).toFixed(1)}% wait over 50 ms after the start, longest ${calm.toFixed(0)} ms (${worst.toFixed(0)} with loading).`);
  if (wav) { const d = Buffer.concat(heard), h = Buffer.alloc(44); h.write('RIFF'); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(44100, 24); h.writeUInt32LE(176400, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40); writeFileSync(wav, Buffer.concat([h, d])); }
  process.exitCode = memory || picture || !rows.length ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
