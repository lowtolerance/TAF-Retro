// SPDX-License-Identifier: GPL-2.0-or-later
// node play-taf-dos.mjs path/to/TAF/packages/taf-scene-draft path/to/TAF-DOS folder PROGRAM.EXE seconds [keys.json] [recording.json]
// Runs a program in TAF-DOS and sends its graphics and AdLib music through the general engine, live, checking every pixel.
// Needs TAF-DOS's experimental/render-by-instruction branch, set up and prebooted with --video, and Node 24.
// keys.json is a list of [milliseconds, key name, true for down or false for up]. Save games go to the folder, so use a copy.
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DosSound, soundSetup } from './dos-sound.mjs';
import { ScreenTranslator, memoryOf } from './screen.mjs';

const [kit, dos, folder, program, seconds, keys, out] = process.argv.slice(2);
if (!seconds) { console.error('Usage: node play-taf-dos.mjs path/to/TAF/packages/taf-scene-draft path/to/TAF-DOS folder PROGRAM.EXE seconds [keys.json] [recording.json]'); process.exit(2); }
const load = (...p) => import(pathToFileURL(resolve(...p))), { run } = await load(dos, 'src/worker.js');
const { Engine } = await load(kit, 'engine.mjs'), { Encoder, quantize } = await load(kit, 'encoder.mjs'), { repaint } = await load(kit, 'paint.mjs');
const port = new EventEmitter(), sound = new DosSound({ encode: null }), { sound: voices, player } = soundSetup(), rows = [];
let server, client, shape, last, shown, layers = [], fm = [], wrong = 0, began;
port.postMessage = m => {
  if (m.bootError) { console.error(m.bootError); process.exit(1); }
  if (m.audio) port.emit('message', { audioAck: 1 });
  if (m.phase === 'connected') { began = performance.now(); if (keys) for (const [t, name, down] of JSON.parse(readFileSync(keys))) setTimeout(() => port.emit('message', { key: { name, down } }), t); }
};
function send() {
  const now = performance.now(), { width, height, indices, palette: p, rgba, memory } = shown, key = [width, height, memory?.pitch].join();
  if (key !== shape) { shape = key; server = new ScreenTranslator({ Engine, Encoder, quantize, repaint, width, height, memory, sound: { sound: voices, player } }); client = new Engine(server.setup); rows.length = 0; }
  last ??= now - 33;
  const total = Math.max(1, Math.min(96000, Math.round((now - last) * 48))), heard = sound.frame({ total, fm: fm.map(([t, r, v]) => [Math.max(0, Math.min(total, Math.round((t - last) * 48))), r, v]) });
  fm = []; last = now;
  const packet = server.frame(Uint16Array.from(indices), Array.from({ length: 256 }, (_, i) => ((p[i * 3] >> 2) << 12) | ((p[i * 3 + 1] >> 2) << 6) | (p[i * 3 + 2] >> 2)), [], { vga: memory, sound: heard.sound, notes: heard.notes }), { picture } = client.frame(packet);
  for (let i = 0; i < picture.length; i++) if ((picture[i] ^ ((rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2])) & 0xfcfcfc) wrong++;
  rows.push([now - began, packet]);
}
const tap = {
  fm: (r, v) => fm.push([performance.now(), r, v]),
  frame(f, vm) {
    setImmediate(() => port.emit('message', { videoAck: true }));
    if (!tap.ready) { tap.ready = true; const show = vm.screen_adapter.update_buffer; layers = vm.v86.cpu.devices.vga.layers; vm.screen_adapter.update_buffer = l => { layers = l.map(x => ({ ...x, image_data: null })); show.call(vm.screen_adapter, l); }; }
    if (f.mode !== 'graphics' || !f.indices) return;
    const m = memoryOf(vm.v86.cpu.devices.vga, layers);
    shown = { width: f.width, height: f.height, indices: Buffer.from(f.indices), palette: Buffer.from(f.palette), rgba: Buffer.from(f.rgba), memory: m && { ...m, memory: m.memory.slice() } };
    send();
  },
};
// The picture only comes when it changes. Music and held notes need a steady clock.
setInterval(() => { if (shown && performance.now() - last > 45) send(); }, 20);
setTimeout(() => {
  if (!rows.length) { console.error('The program never drew any graphics.'); process.exit(1); }
  let waiting = 0, worst = 0, before = rows[0][0];
  for (const [t, z] of rows) { waiting = Math.max(0, waiting - (t - before) * 6) + z.length + 3; before = t; worst = Math.max(worst, waiting / 6); }
  const bytes = rows.reduce((n, r) => n + r[1].length, 0);
  console.log(`${rows.length} packets, wrong pixels ${wrong}. ${(bytes / (rows.at(-1)[0] - rows[0][0])).toFixed(2)} KB a second. Longest wait on a 48k modem ${worst.toFixed(0)} ms.`);
  if (out) { const { colors, ...setup } = server.setup; writeFileSync(out, JSON.stringify([{ setup }, ...rows.map(([t, z]) => ({ t: Math.round(t - rows[0][0]), d: z.toString('base64') }))])); }
  process.exit(wrong ? 1 : 0);
}, seconds * 1000);
await run({ launch: true, video: true, fps: 30, sound: true, idleKeys: false, warmBoot: true, xms: false, handles: 100, buffers: 20, idleHalt: 3, memsize: 16, directory: resolve(folder), command: program, drops: {}, cwd: '', before: [], apiDriver: 'com' }, port, tap);
