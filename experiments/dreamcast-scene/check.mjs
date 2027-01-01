// SPDX-License-Identifier: GPL-2.0-or-later
// Sends a recording through both halves: node check.mjs game.scene [packets.bin] [from] [to]. Fails if the client's scene is not the server's.
import { openSync, writeSync } from 'node:fs'; import { records } from './log.mjs'; import { Reader } from './reader.mjs'; import { Encoder } from '../n64-scene/encoder.mjs'; import { Scene } from '../n64-scene/scene.js';
const [, , path, out, from = 0, to = 1e9] = process.argv, R = new Reader(), E = new Encoder({ version: 2 }), S = new Scene(2), sizes = [], ms = []; const fd = out && openSync(out, 'w'); let n = 0, first = null, last = 0, pictures = 0;
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
for (const [k, b] of records(path)) {
  if (k === 'V') { if (fd && pictures) { const d = b.readUInt32LE(0); if (d >= from && d <= to) { const h = Buffer.alloc(8); h.writeUInt32LE(b.length); h.writeUInt32LE(0xffffffff, 4); writeSync(fd, h); writeSync(fd, b); } } continue; }
  const f = R.record(k, b); if (!f) continue; if (f.tick < from) continue; if (f.tick > to) break; pictures++; const t = performance.now(), p = E.frame(f); ms.push(performance.now() - t); S.next(p, { texture() {}, mesh() {} });
  if (S.nodes.length !== E.nodes.length || S.nodes.some((m, i) => !!m !== !!E.nodes[i] || (m && m.some((v, k) => v !== E.nodes[i][k]))) || S.draws.length !== E.draws.length || S.draws.some((d, i) => d.style !== E.draws[i].style || d.mesh !== E.draws[i].mesh || String(d.nodes) !== String(E.draws[i].nodes) || String(d.hide ?? []) !== String(E.draws[i].hide ?? []))) throw Error('The client has a different scene at ' + f.tick);
  if (pictures % 20 === 0) for (const [i, m] of E.held) { const q = S.held.get(i); if (!q || !same(q.v, m.v) || (m.spec && !same(q.spec, m.spec))) throw Error('A mesh differs at ' + f.tick); }
  sizes.push(p.length); first ??= f.tick; last = f.tick; if (fd) { const h = Buffer.alloc(8); h.writeUInt32LE(p.length); h.writeUInt32LE(f.tick, 4); writeSync(fd, h); writeSync(fd, p); }
}
const sum = a => a.reduce((x, y) => x + y, 0), N = sizes.length, mid = a => [...a].sort((x, y) => x - y)[a.length >> 1]; console.log(N, 'scenes. Average', (sum(sizes) / N).toFixed(0), 'bytes, median', mid(sizes), 'largest', Math.max(...sizes), 'total', (sum(sizes) / 1000).toFixed(0), 'KB. Encoding', (sum(ms) / N).toFixed(1), 'ms. At 60 a second', (sum(sizes) / N * 60 / 1000).toFixed(1), 'KB a second.', [...R.skipped].join(', '));
for (let i = 0; i < N; i += 100) { const q = sizes.slice(i, i + 100); console.log(String(i).padStart(5), (sum(q) / q.length).toFixed(0).padStart(7), 'average', String(mid(q)).padStart(6), 'median', String(Math.max(...q)).padStart(7), 'largest'); }
console.log('Parts, packed alone, bytes a scene:', JSON.stringify(Object.fromEntries(Object.entries(E.sizes).map(([k, v]) => [k, +(v / N).toFixed(1)]))));
