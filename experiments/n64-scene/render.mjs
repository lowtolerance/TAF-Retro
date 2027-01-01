// SPDX-License-Identifier: GPL-2.0-or-later
// Draws every nth packet in a headless browser, after decoding, and compares it with the emulator: node render.mjs log kind step [sheet.png numbers]
import { scenes } from './pairs.mjs'; import { Encoder } from './encoder.mjs'; import { open } from './page.mjs'; import { writeFileSync } from 'node:fs';
const [, , log, kind, every, sheet, ...pick] = process.argv, want = new Set(pick.map(Number)), E = new Encoder(), { b, p, shot } = await open(1, ['scene.js', 'view.js']), res = [], db = [];
await p.evaluate(() => { window.v = new View(document.getElementById('c')); window.s = new Scene(); window.go = (q, show) => { const f = s.next(b64(q), { texture: (i, t) => v.texture(i, t), mesh: (i, m) => v.meshes(i, m), drop: (k, i) => v.drop(k, i) }); if (show) v.draw(f); }; });
for (const f of scenes(log, +kind)) {
  const see = f.want && (f.n % +every === 0 || want.has(f.n)), q = E.frame(f).toString('base64'); await p.evaluate(([q, s]) => go(q, s), [q, !!see]); if (!see) continue;
  const got = await shot(), w = f.want, a = Buffer.alloc(320 * 237 * 3), c = Buffer.alloc(320 * 237 * 3); let se = 0, lit = 0; for (let y = 0; y < Math.min(237, w.h); y++) for (let x = 0; x < 960; x++) { const u = y + f.top < 240 ? got[(y + f.top) * 960 + x] : 0, v = w.rgb[y * w.w * 3 + x]; a[y * 960 + x] = u; c[y * 960 + x] = v; se += (u - v) ** 2; lit += v; }
  if (lit / a.length > 4) db.push([f.n, 10 * Math.log10(65025 / (se / a.length + 1e-9))]); if (want.has(f.n)) res.push(a, c);
}
if (res.length) writeFileSync(sheet, Buffer.concat(res)); db.sort((x, y) => x[1] - y[1]); console.log(db.length, 'pictures. PSNR median', db[db.length >> 1][1].toFixed(1), 'dB. Worst:', db.slice(0, 8).map(([n, v]) => n + ' ' + v.toFixed(1)).join(', ')); await b.close();
