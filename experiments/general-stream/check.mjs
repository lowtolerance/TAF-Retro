// SPDX-License-Identifier: GPL-2.0-or-later
// node check.mjs path/to/TAF/packages/taf-scene-draft game [frames] [buttons.txt] [bytes a frame]
// Plays a .nes, .gb, .gbc, .gba, .gen, .sfc or .smc game through the general engine. Every pixel must match the emulator. Sound is measured only.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as nesLog from '../nes-stream/log.mjs';
import { codec } from './codec.mjs';
import { GbaTranslator } from './gba.mjs';
import * as gbaLog from './gba-log.mjs';
import { GameBoyTranslator } from './gb.mjs';
import * as gbLog from './gb-log.mjs';
import { GenesisTranslator } from './md.mjs';
import * as mdLog from './md-log.mjs';
import { NesTranslator } from './nes.mjs';
import { SnesTranslator } from './snes.mjs';
import * as snesLog from './snes-log.mjs';

const systems = {
  nes: [nesLog, NesTranslator, 'nes-stream/nestap'], gb: [gbLog, GameBoyTranslator, 'general-stream/gbtap'], gbc: [gbLog, GameBoyTranslator, 'general-stream/gbtap'],
  gen: [mdLog, GenesisTranslator, 'general-stream/mdtap'], md: [mdLog, GenesisTranslator, 'general-stream/mdtap'], sfc: [snesLog, SnesTranslator, 'general-stream/snestap'], smc: [snesLog, SnesTranslator, 'general-stream/snestap'],
  gba: [gbaLog, GbaTranslator, 'general-stream/gbatap'],
};

const [kit, game, frames = '1500', buttons = '-', link = '60'] = process.argv.slice(2);
if (!game) { console.error('Usage: node check.mjs path/to/TAF/packages/taf-scene-draft game [frames] [buttons.txt] [bytes a frame]'); process.exit(2); }
const load = f => import(pathToFileURL(resolve(kit, f))), kind = game.split('.').pop().toLowerCase(), nes = kind === 'nes', [log, System, tapped] = systems[kind] ?? [];
if (!System) { console.error('Not a console this knows: .' + kind); process.exit(2); }
const { Engine } = await load('engine.mjs'), { Encoder, quantize } = await load('encoder.mjs'), { repaint } = await load('paint.mjs'), { encode, decode } = kind === 'gba' ? await codec() : {};
const tool = p => fileURLToPath(new URL('../../build/' + p, import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'general-')), out = ['p', 's', 'b'].map(f => join(dir, f));
try {
  let script = buttons;
  if (script === '-') {
    // Repeatable random presses. Each line is a frame number and a libretro button mask.
    let seed = 7, text = '';
    const pick = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 65521 % n;
    for (let f = 60; f < +frames; f += 9) text += `${f} ${f < 400 ? [8, 0, 256, 0][((f / 9) | 0) % 4] : [256, 0, 1, 0, 128, 64, 16, 32, 256, 128, 8, 0][pick(12)]}\n`;
    writeFileSync(script = out[2], text);
  }
  if (nes) execFileSync(tool(tapped), [game, script, '0', frames, out[0], out[1]]);
  else execFileSync(tool(tapped), [game, script, frames, out[0], out[1]], { stdio: ['ignore', 'ignore', 'ignore'] });
  // Distinct grays instead of the NES palette, so two similar colors can never be mistaken for a match.
  const shared = { Engine, Encoder, quantize, repaint, encode, link: +link, colors: Array.from({ length: 256 }, (_, i) => i * 0x010101) };
  const server = new System({ ...shared, rate: 32768 }), client = new Engine(server.setup, [], decode);
  const sounds = log.readSound(readFileSync(out[1])), sizes = [];
  let pixels = 0, waiting = 0, late = 0, worst = 0;
  for (const p of log.readPicture(readFileSync(out[0]))) {
    const packet = server.frame(p.ev, sounds.next().value, p.want), { picture } = client.frame(packet), lit = server.lit?.();
    sizes.push(packet.length);
    for (let i = 0; i < p.want.length; i++) if (picture[i] !== (lit ? lit(p.want[i], i) : client.colors[p.want[i]])) pixels++;
    // A 48,000 bit a second modem carries 100 bytes each frame.
    waiting = Math.max(0, waiting - 100) + packet.length + 3;
    worst = Math.max(worst, waiting / 6); if (waiting > 300) late++;
  }
  const s = server.stats, avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  console.log(`${sizes.length} frames, wrong pixels ${pixels}. Average ${avg.toFixed(1)} bytes a frame, largest ${Math.max(...sizes)}. Frames patched ${s.patched}, redrawn in order ${s.split}. On a 48k modem ${(100 * late / sizes.length).toFixed(1)}% of frames wait over 50 ms, longest ${worst.toFixed(0)} ms.`);
  process.exitCode = pixels || !sizes.length ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
