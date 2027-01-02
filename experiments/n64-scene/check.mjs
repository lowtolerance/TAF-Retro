// SPDX-License-Identifier: GPL-2.0-or-later
// Sends a recording through both halves: node check.mjs log kind [packets.bin]. Fails if the client's scene is not the server's.
// SCENE=1 makes the older packets, which page.py needs.
import { openSync, writeSync } from 'node:fs'; import { scenes } from './pairs.mjs'; import { Encoder as Encoder1 } from './encoder.mjs'; import { Scene as Scene1 } from './scene.js';
import { Encoder } from '../gamecube-scene/encoder.mjs'; import { Scene } from '../gamecube-scene/scene.mjs'; import { Plain } from '../gamecube-scene/plain.mjs';
const [, , log, kind, out] = process.argv, old = process.env.SCENE === '1', plain = new Plain(), E = old ? new Encoder1() : new Encoder(), S = old ? new Scene1() : new Scene(), sizes = [], ms = []; E.measure = true; const fd = out && openSync(out, 'w'); let first = null, lastTick = 0;
for (const f of scenes(log, +kind)) {
  const t = performance.now(), p = E.frame(old ? f : plain.frame(f)); ms.push(performance.now() - t); S.next(p, { texture() {}, mesh() {} });
  if (S.nodes.length !== E.nodes.length || S.nodes.some((m, i) => !!m !== !!E.nodes[i] || (m && m.some((v, k) => v !== E.nodes[i][k]))) || S.draws.length !== E.draws.length || S.draws.some((d, i) => d.style !== E.draws[i].style || d.mesh !== E.draws[i].mesh || String(d.nodes) !== String(E.draws[i].nodes) || String(d.box) !== String(E.draws[i].box)) || String(S.clouds?.[0] ?? []) !== String(E.clouds?.[0] ?? [])) throw Error('The client has a different scene at ' + f.n);
  sizes.push(p.length); first ??= f.tick; lastTick = f.tick; if (fd) { const h = Buffer.alloc(8); h.writeUInt32LE(p.length); h.writeUInt32LE(f.tick, 4); writeSync(fd, h); writeSync(fd, p); }
}
const sum = a => a.reduce((x, y) => x + y, 0), N = sizes.length, fps = (N - 1) / (lastTick - first) * 60; console.log(N, 'scenes at', fps.toFixed(1), 'a second. Average', (sum(sizes) / N).toFixed(0), 'bytes,', (sum(sizes) / N * fps / 1000).toFixed(1), 'KB a second. Encoding', (sum(ms) / N).toFixed(1), 'ms.');
for (let i = 0; i < N; i += 100) console.log(String(i).padStart(5), (sum(sizes.slice(i, i + 100)) / Math.min(100, N - i)).toFixed(0).padStart(6), 'average', String([...sizes.slice(i, i + 100)].sort((a, b) => a - b)[50] ?? '').padStart(6), 'median', String(Math.max(...sizes.slice(i, i + 100))).padStart(7), 'largest');
console.log('Parts, packed alone, bytes a scene:', Object.fromEntries(Object.entries(E.sizes).map(([k, v]) => [k, +(v / N).toFixed(1)])));
if (plain.skipped.size) console.log('Only roughly:', [...plain.skipped].map(v => v.join(' ')).join(', '));
