// SPDX-License-Identifier: GPL-2.0-or-later
// node check.mjs game.nes [frames] [buttons.txt]
// Runs the tapped emulator, sends each frame as one packet and compares the rebuilt picture and sound with the emulator's own.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPicture, readSound } from './log.mjs';
import { StreamDecoder, StreamEncoder } from './stream.mjs';

const [game, frames = '1500', buttons] = process.argv.slice(2);
if (!game) { console.error('Usage: node check.mjs game.nes [frames] [buttons.txt]'); process.exit(2); }
const tap = fileURLToPath(new URL('../../build/nes-stream/nestap', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'nes-stream-'));
try {
  let script = buttons;
  if (!script) {
    // Repeatable random presses. Each line is a frame number and a libretro button mask.
    let seed = 7, text = '';
    const pick = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 65521 % n;
    for (let f = 60; f < +frames; f += 9) text += `${f} ${f < 300 ? (f % 27 === 6 ? 8 : 0) : [8, 0, 256, 0, 128, 64, 16, 32, 1, 384, 0][pick(11)]}\n`;
    writeFileSync(script = join(dir, 'buttons.txt'), text);
  }
  execFileSync(tap, [game, script, '0', frames, join(dir, 'p'), join(dir, 's')]);
  const sounds = readSound(readFileSync(join(dir, 's'))), encoder = new StreamEncoder(), decoder = new StreamDecoder(), sizes = [];
  let pixels = 0, samples = 0, heard = 0, writes = 0, sampled = 0;
  for (const p of readPicture(readFileSync(join(dir, 'p')))) {
    const s = sounds.next().value, packet = encoder.frame(p.ev, s), got = decoder.frame(packet);
    sizes.push(packet.length);
    writes += s.ev.length; sampled += s.dmc.length; heard += s.want.length;
    for (let i = 0; i < 61440; i++) if (got.picture[i] !== p.want[i]) pixels++;
    if (got.samples.length !== s.want.length) samples++;
    for (let i = 0; i < s.want.length; i++) if (got.samples[i] !== s.want[i]) samples++;
  }
  const total = sizes.reduce((a, b) => a + b, 0);
  console.log(`${sizes.length} frames, ${heard} samples. Wrong pixels ${pixels}, wrong samples ${samples}. Average ${(total / sizes.length).toFixed(1)} bytes a frame, largest ${Math.max(...sizes)}. Sample channel bytes ${sampled}.`);
  process.exitCode = pixels || samples || !sizes.length ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
