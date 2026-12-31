// SPDX-License-Identifier: GPL-2.0-or-later
// node check-taf-sci.mjs path/to/TAF/packages/taf-scene-draft path/to/TAF-SCI game-folder [seconds]
// Plays an SCI0 game with TAF-SCI, sends its picture as a painted surface and its songs as AdLib notes.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Fm, soundSetup } from './dos-sound.mjs';
import { SciAdlib, forAdlib } from './sci-adlib.mjs';
import { ScreenTranslator } from './screen.mjs';

const [kit, sci, folder, seconds = '200'] = process.argv.slice(2);
if (!folder) { console.error('Usage: node check-taf-sci.mjs path/to/TAF/packages/taf-scene-draft path/to/TAF-SCI game-folder [seconds]'); process.exit(2); }
const load = f => import(pathToFileURL(resolve(f))), { Engine: Game } = await load(join(sci, 'src/sci/engine.js')), { EGA } = await load(join(sci, 'src/sci/surface.js'));
const { Engine } = await load(join(kit, 'engine.mjs')), { Encoder, quantize } = await load(join(kit, 'encoder.mjs')), { repaint } = await load(join(kit, 'paint.mjs'));
let time = 0, seed = 1;
const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
const game = new Game(new Map(readdirSync(folder).filter(f => /^resource\.(map|\d+)$/i.test(f)).map(f => [f.toLowerCase(), new Uint8Array(readFileSync(join(folder, f)))])), { clock: { now: () => time, date: () => new Date(2026, 0, 1) }, random });
const bank = game.resources.get('patch', 3), card = bank && new SciAdlib(bank), fm = new Fm(), { player } = soundSetup();
if (card) game.songs.onEvent = (s, a, b) => card.event(s, a, b, forAdlib(game.songs, s & 15));
const server = new ScreenTranslator({ Engine, Encoder, quantize, repaint, width: 320, height: 200, sound: { player } }), client = new Engine(server.setup), palette = Array.from({ length: 256 }, (_, i) => { const [r, g, b] = EGA[i] ?? [0, 0, 0]; return ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2); }), sizes = [];
let wrong = 0, loud = 0;
for (let f = 0; f < seconds * 30; f++) {
  time += 1000 / 30; game.run();
  if (f > 60 && f % 45 === 0) { const r = random(); if (f < 500 || (f > 600 && f < 1000)) game.key(27); else if (f < 1500 || r > 0.95) game.key(13); else if (r > 0.85) for (const c of 'look\r') game.key(c.charCodeAt(0)); else game.key([0x4800, 0x4d00, 0x5000, 0x4b00][(r * 4.7) | 0]); }
  const { vis } = game.frame(), notes = fm.frame((card?.take() ?? []).map(w => [0, ...w]), 1600), packet = server.frame(Uint16Array.from(vis), palette, [], { notes }), { picture, samples } = client.frame(packet);
  sizes.push(packet.length);
  for (let i = 0; i < vis.length; i++) if (picture[i] !== client.colors[palette[vis[i]]]) wrong++;
  if (samples?.some(v => Math.abs(v) > 200)) loud++;
}
const average = sizes.reduce((a, b) => a + b, 0) / sizes.length;
console.log(`${sizes.length} frames, wrong pixels ${wrong}. Average ${average.toFixed(1)} bytes a frame, ${((average * 30) / 1000).toFixed(2)} KB a second, largest ${Math.max(...sizes)}. Music in ${loud} frames.`);
process.exitCode = wrong ? 1 : 0;
