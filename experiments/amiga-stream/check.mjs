// SPDX-License-Identifier: GPL-2.0-or-later
// check.mjs tap.log [first] [last] [memory KB]: encodes a recording, plays the packets in a second client, compares every pixel, and reports the traffic.
import { inflateRawSync } from 'node:zlib';
import { records } from './log.mjs';
import { Encoder } from './encoder.mjs';
import { Client, LINES } from './draw.js';
const [file, a = 0, z = 1e9, kb = 1024] = process.argv.slice(2), size = kb * 1024, e = new Encoder(size), c = new Client(size); let n = 0, window = Buffer.alloc(0), wrong = 0; c.keep = true; let like = [0, 0, 0], rate = 0, L = new Float32Array(1), R = L; const bytes = [], heard = [], real = [], fixed = [], t0 = Date.now();
for (const [k, b] of records(file)) {
  if (k === 'V') n++;
  if (n < a) { if (k === 'M') e.memory(b); if (k === 'P') e.palette(b); if (k === 'A') e.sound(b), e.a.b.length = 0; continue; }
  if (k === 'S' && e.count.frames) { const m = b.length >> 2; L = new Float32Array(m); R = new Float32Array(m); c.play(L, R, 71051 / m); for (let i = 0; i < m; i++) { heard.push(L[i] + R[i]); real.push(b.readInt16LE(i * 4) + b.readInt16LE(i * 4 + 2)); } }
  if (k === 'M') e.memory(b); else if (k === 'A') e.sound(b); else if (k === 'B') e.blit(b); else if (k === 'L') e.row(b); else if (k === 'P') e.palette(b);
  else if (k === 'V') { const zip = e.frame(b), plain = inflateRawSync(zip, { dictionary: window }); window = Buffer.concat([window, plain]).subarray(-32768); c.packet(plain); if (Buffer.compare(Buffer.from(c.picture.buffer), Buffer.from(e.client.picture.buffer))) wrong++; bytes.push(zip.length); if (e.bad) fixed.push([n, e.bad, e.worst]); if (process.env.EACH && n % process.env.EACH === 0) console.log(n, zip.length, e.sizes.join(' '), e.bad, e.worst); if (n >= z) break; }
}
const q = bytes.slice().sort((x, y) => x - y), sum = bytes.reduce((x, y) => x + y, 0);
console.log({ frames: bytes.length, mean: Math.round(sum / bytes.length), median: q[q.length >> 1], p95: q[Math.floor(q.length * .95)], most: q[q.length - 1], kbps: +(sum / bytes.length * 50 / 1000).toFixed(1), clientsDiffer: wrong, mendedFrames: fixed.length, mendedPixels: e.count.fixed, seconds: (Date.now() - t0) / 1000 });
console.log('before packing', Object.fromEntries(Object.entries(e.total).map(([k, v]) => [k, Math.round(v / bytes.length)])), e.count); console.log('mended', JSON.stringify(fixed.slice(0, 8)));
// How alike the two sounds are in short pieces. The emulator hands its sound over about a picture late.
const mean = (a) => { const o = new Float32Array(a.length); let m = 0; a.forEach((v, i) => { m += (v - m) * .01; o[i] = v - m; }); return o; }, x = mean(real), y = mean(heard), size1 = 2048, found = [];
for (let p = 44100; p + 2 * size1 < x.length; p += 4096) { let loud = 0; for (let i = 0; i < size1; i++) loud += x[p + i] ** 2; if (loud / size1 < 100) continue; let best = 0; for (let d = -1100; d <= -900; d++) { let a = 0, b = 0, c = 0; for (let i = 0; i < size1; i++) { const u = x[p + i], v = y[p + i + d]; a += u * v; b += u * u; c += v * v; } const r = a / Math.sqrt(b * c || 1); best = Math.max(best, r); } found.push(best); }
found.sort((a, b) => a - b); console.log(found.length ? `sound: ${found.length} pieces, likeness median ${found[found.length >> 1].toFixed(3)}, lowest twentieth ${found[Math.floor(found.length / 20)].toFixed(3)}; ${e.samples.size} samples, ${e.count.samples} bytes` : 'silent');
