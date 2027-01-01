// SPDX-License-Identifier: GPL-2.0-or-later
// node check-mini.mjs path/to/TAF/packages/taf-scene-draft game [frames] [buttons.txt] [bytes a frame]
// Plays a game for a simple console through the general engine. Every pixel must match the emulator. Sound is measured only.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { read } from './mini-log.mjs';
import { PaintedTranslator } from './mini-screen.mjs';
import * as tiled from './mini-tiles.mjs';

const systems = {
  ch8: ['chip8', PaintedTranslator, 'chip8'], a26: ['stella2014', PaintedTranslator, 'vcs'], a78: ['prosystem', PaintedTranslator, 'a78'],
  sms: ['smsplus', tiled.MasterSystem, 'sms'], gg: ['smsplus', tiled.MasterSystem, 'sms'], sg: ['smsplus', tiled.MasterSystem, 'sms'],
  pce: ['pcefast', tiled.PcEngine, 'pce'], ngp: ['ngp', tiled.NeoGeoPocket, 'ngp'], ngc: ['ngp', tiled.NeoGeoPocket, 'ngp'], ws: ['wswan', tiled.WonderSwan, 'ws'], wsc: ['wswan', tiled.WonderSwan, 'ws'],
};
const [kit, game, frames = '1500', buttons = '-', link = '60'] = process.argv.slice(2), [core, System, chip] = systems[game?.split('.').pop().toLowerCase()] ?? [];
if (!System) { console.error('Usage: node check-mini.mjs path/to/TAF/packages/taf-scene-draft game [frames] [buttons.txt] [bytes a frame]'); process.exit(2); }
const load = f => import(pathToFileURL(resolve(kit, f))), { Engine } = await load('engine.mjs'), { Encoder, quantize } = await load('encoder.mjs'), { repaint, follow } = await load('paint.mjs');
const dir = mkdtempSync(join(tmpdir(), 'mini-')), log = join(dir, 'log'), tool = process.env.TAPS ? join(process.env.TAPS, core + '-tap') : fileURLToPath(new URL(`../../build/general-stream/${core}-tap`, import.meta.url));

// How close two sounds are in each of 24 bands, frame by frame, once their overall loudness is matched.
function compare(a, b, rate) {
  const N = 2048, band = Array.from({ length: 25 }, (_, i) => Math.round((80 * (rate / 2.4 / 80) ** (i / 24)) / rate * N)), spec = (x, at) => {
    const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = (x[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    for (let i = 1, j = 0; i < N; i++) { let k = N >> 1; for (; j & k; k >>= 1) j ^= k; j ^= k; if (i < j) [re[i], re[j]] = [re[j], re[i]]; }
    for (let L = 2; L <= N; L <<= 1) for (let s = 0; s < N; s += L) for (let k = 0; k < L / 2; k++) { const c = Math.cos((-2 * Math.PI * k) / L), d = Math.sin((-2 * Math.PI * k) / L), p = s + k, q = p + L / 2, r = re[q] * c - im[q] * d, t = re[q] * d + im[q] * c; re[q] = re[p] - r; im[q] = im[p] - t; re[p] += r; im[p] += t; }
    return Array.from({ length: 24 }, (_, i) => { let e = 0; for (let k = band[i]; k < Math.max(band[i] + 1, band[i + 1]); k++) e += re[k] ** 2 + im[k] ** 2; return e; });
  };
  const A = [], B = []; for (let at = 0; at + N < Math.min(a.length, b.length); at += N) { A.push(spec(a, at)); B.push(spec(b, at)); }
  const total = x => x.reduce((s, v) => s + v.reduce((p, q) => p + q, 0), 0), ta = total(A), tb = total(B); if (!ta || !tb) return { gain: 0, error: ta === tb ? 0 : 99, silent: !ta };
  const g = ta / tb, floor = (ta / A.length / 24) * 1e-3; let e = 0, n = 0;
  A.forEach((x, i) => x.forEach((v, k) => { const u = B[i][k] * g; if (v < floor && u < floor) return; const w = Math.sqrt(Math.max(v, u)); e += w * Math.abs(10 * Math.log10((v + floor) / (u + floor))); n += w; }));
  // The same over the whole run, which forgives a note that starts at another point of its waveform.
  const sum = (x, k) => x.reduce((p, v) => p + v[k], 0); let far = 0, all = 0; for (let k = 0; k < 24; k++) { const u = sum(A, k), v = sum(B, k) * g; if (Math.max(u, v) < ta * 1e-3) continue; const q = Math.sqrt(Math.max(u, v)); far += q * Math.abs(10 * Math.log10(u / v)); all += q; }
  return { gain: 10 * Math.log10(g), error: e / n, whole: far / all };
}
const resample = (x, from, to) => { const out = new Float64Array(Math.floor(x.length * to / from)), r = from / to; for (let i = 0; i < out.length; i++) { const p = i * r, k = p | 0; out[i] = x[k] + ((x[k + 1] ?? 0) - x[k]) * (p - k); } return out; };
try {
  let script = buttons;
  if (script === '-') {
    let seed = 7, text = ''; const pick = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 65521 % n;
    for (let f = 60; f < +frames; f += 9) text += `${f} ${f < 400 ? [8, 0, 256, 0, 1, 0][((f / 9) | 0) % 6] : [256, 0, 1, 0, 128, 64, 16, 32, 256, 128, 8, 0][pick(12)]}\n`;
    writeFileSync((script = join(dir, 'b')), text);
  }
  execFileSync(tool, [game, script, frames, log], { stdio: ['ignore', 'ignore', 'inherit'] });
  const sizes = [], mine = [], theirs = [], fix = {}; let server, client, w = 0, h = 0, wrong = 0, late = 0, waiting = 0, worst = 0, starts = 0, stats = { patched: 0, split: 0, pixels: 0 }, rate = 0, fps = 60;
  for (const f of read(readFileSync(log))) {
    if (!f.want) continue;
    // A new screen size is a new picture, so both ends start again.
    if (f.w !== w || f.h !== h) { ({ w, h } = f); server = new System({ Engine, Encoder, quantize, repaint, follow, link: +link, chip, w, h, memory: server?.memory }); client = new Engine(server.setup); starts++; server.stats = stats = { ...server.stats, ...stats }; }
    const packet = server.frame(f), { picture, samples } = client.frame(packet); sizes.push(packet.length); rate = f.rate; fps = f.fps;
    for (let i = 0; i < f.want.length; i++) if (picture[i] !== client.colors[f.want[i]]) wrong++;
    for (let i = 0; i < (samples?.length ?? 0); i += 2) mine.push((samples[i] + samples[i + 1]) / 2);
    for (let i = 0; i < f.heard.length; i += 2) theirs.push((f.heard[i] + f.heard[i + 1]) / 2);
    const room = 6000 / fps; waiting = Math.max(0, waiting - room) + packet.length + 3; worst = Math.max(worst, waiting / 6); if (waiting > 300) late++;
  }
  const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length, tail = sizes.slice(120), steady = tail.reduce((a, b) => a + b, 0) / tail.length, s = compare(resample(theirs, rate, 48000), mine, 48000);
  console.log(`${sizes.length} frames, wrong pixels ${wrong}. Average ${avg.toFixed(1)} bytes a frame (${(avg * fps / 1000).toFixed(1)} KB/s), ${steady.toFixed(1)} after two seconds, largest ${Math.max(...sizes)}. Frames patched ${stats.patched}, pixels ${stats.pixels}, in order ${stats.split}, sizes ${starts}. On a 48k modem ${(100 * late / sizes.length).toFixed(1)}% wait over 50 ms, longest ${worst.toFixed(0)} ms. Sound ${s.silent ? 'none' : s.error.toFixed(1) + ' dB off, ' + (s.whole ?? 0).toFixed(1) + ' over the whole run, level ' + s.gain.toFixed(1)}.`);
  if (process.env.WAV) for (const [n, x, r] of [['mine', mine, 48000], ['theirs', theirs, rate]]) { const b = Buffer.alloc(44 + x.length * 2); b.write('RIFF'); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(r, 24); b.writeUInt32LE(r * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40); x.forEach((v, i) => b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), 44 + i * 2)); writeFileSync(`${process.env.WAV}-${n}.wav`, b); }
  process.exitCode = wrong || !sizes.length ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
