// SPDX-License-Identifier: GPL-2.0-or-later
// node check-general.mjs path/to/TAF/packages/taf-scene-draft game.nes [frames] [buttons.txt] [bytes a frame]
// Plays a game through the general engine. Every pixel must match the emulator. Sound is measured, not required to match exactly.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readPicture, readSound } from './log.mjs';
import { NesTranslator, setup } from './translate.mjs';

const [kit, game, frames = '1500', buttons, link = '60'] = process.argv.slice(2);
if (!game) { console.error('Usage: node check-general.mjs path/to/TAF/packages/taf-scene-draft game.nes [frames] [buttons.txt] [bytes a frame]'); process.exit(2); }
const load = f => import(pathToFileURL(resolve(kit, f)));
const { Engine } = await load('engine.mjs'), { Encoder, quantize } = await load('encoder.mjs');
const tap = fileURLToPath(new URL('../../build/nes-stream/nestap', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'nes-general-'));
try {
  let script = buttons;
  if (!script || script === '-') {
    let seed = 7, text = '';
    const pick = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 65521 % n;
    for (let f = 60; f < +frames; f += 9) text += `${f} ${f < 300 ? (f % 27 === 6 ? 8 : 0) : [8, 0, 256, 0, 128, 64, 16, 32, 1, 384, 0][pick(11)]}\n`;
    writeFileSync(script = join(dir, 'buttons.txt'), text);
  }
  execFileSync(tap, [game, script, '0', frames, join(dir, 'p'), join(dir, 's')]);
  // Distinct grays instead of the NES palette, so two similar colors can never be mistaken for a match.
  const colors = Array.from({ length: 256 }, (_, i) => i * 0x010101), sounds = readSound(readFileSync(join(dir, 's')));
  const server = new NesTranslator({ Engine, Encoder, quantize, colors, link: +link }), client = new Engine(setup(colors)), sizes = [];
  let pixels = 0, waiting = 0, late = 0, worst = 0, power = [0, 0];
  for (const p of readPicture(readFileSync(join(dir, 'p')))) {
    const s = sounds.next().value, packet = server.frame(p.ev, s, p.want), got = client.frame(packet);
    sizes.push(packet.length);
    for (let i = 0; i < 61440; i++) if (got.picture[i] !== colors[p.want[i]]) pixels++;
    for (const v of got.samples) power[0] += v * v;
    for (const v of s.want) power[1] += v * v;
    // A 48,000 bit a second modem carries 100 bytes each frame.
    waiting = Math.max(0, waiting - 100) + packet.length + 3;
    const ms = waiting / 6; worst = Math.max(worst, ms); if (ms > 50) late++;
  }
  const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  console.log(`${sizes.length} frames, wrong pixels ${pixels}. Average ${avg.toFixed(1)} bytes a frame, largest ${Math.max(...sizes)}. Loudness ${(100 * Math.sqrt(power[0] / power[1])).toFixed(0)}% of the emulator's. Frames patched ${server.stats.patched}, in order ${server.stats.split}. On a 48k modem: ${(100 * late / sizes.length).toFixed(1)}% of frames wait over 50 ms, longest ${worst.toFixed(0)} ms.`);
  process.exitCode = pixels || !sizes.length ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
