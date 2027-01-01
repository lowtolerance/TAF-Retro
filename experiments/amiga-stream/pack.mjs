// SPDX-License-Identifier: GPL-2.0-or-later
// pack.mjs tap.log first last packets.bin [memory KB]: writes each picture's packet after its length, for page.py.
import { writeFileSync } from 'node:fs'; import { records } from './log.mjs'; import { Encoder } from './encoder.mjs';
const [file, a, z, out, kb = 1024] = process.argv.slice(2), e = new Encoder(kb * 1024), parts = []; let n = 0, sum = 0;
for (const [k, b] of records(file)) { if (k === 'V') n++; if (k === 'M') e.memory(b); else if (k === 'P') e.palette(b); else if (k === 'A') { e.sound(b); if (n < +a) e.a.b.length = 0; } if (n < +a) continue; if (k === 'B') e.blit(b); else if (k === 'L') e.row(b); else if (k === 'V') { const p = e.frame(b), h = Buffer.alloc(4); h.writeUInt32LE(p.length); parts.push(h, p); sum += p.length; if (process.env.SUMS) { let c = 0; for (const v of e.client.picture) c = c * 31 + v | 0; console.log(c); } if (n >= +z) break; } }
writeFileSync(out, Buffer.concat(parts)); console.error(parts.length / 2, 'pictures,', sum, 'bytes');
