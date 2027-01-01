// SPDX-License-Identifier: GPL-2.0-or-later
// Deflate, with the last 32 KB kept from one packet to the next.
const BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const FAR = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], MORE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13], ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
function tree(lengths) { const count = new Uint16Array(16), next = new Uint16Array(16), sym = []; for (const l of lengths) count[l]++; count[0] = 0; for (let i = 1, c = 0; i < 16; i++) next[i] = (c = (c + count[i - 1]) << 1); const first = Array(16).fill(0), at = Array(16).fill(0); let n = 0; for (let l = 1; l < 16; l++) { first[l] = next[l]; at[l] = n; lengths.forEach((v, i) => { if (v === l) { sym.push(i); n++; } }); } return { count, first, at, sym }; }
export class Inflate {
  constructor() { this.past = new Uint8Array(0); }
  next(b) {
    let out = new Uint8Array(this.past.length + b.length * 6 + 1024), o = this.past.length, i = 0, hold = 0, have = 0; out.set(this.past); const start = o;
    const bits = n => { while (have < n) { hold |= b[i++] << have; have += 8; } const v = hold & ((1 << n) - 1); hold >>>= n; have -= n; return v; };
    const sym = t => { let c = 0; for (let l = 1; l < 16; l++) { c = (c << 1) | bits(1); const k = c - t.first[l]; if (k >= 0 && k < t.count[l]) return t.sym[t.at[l] + k]; } throw Error('Bad packet'); };
    const room = n => { if (o + n > out.length) { const q = new Uint8Array((o + n) * 2); q.set(out); out = q; } };
    for (let end = 0; !end;) {
      end = bits(1); const type = bits(2);
      if (type === 0) { hold = 0; have = 0; const n = b[i] | (b[i + 1] << 8); i += 4; room(n); out.set(b.subarray(i, i + n), o); o += n; i += n; continue; }
      let a, d;
      if (type === 1) { a = tree([...Array(144).fill(8), ...Array(112).fill(9), ...Array(24).fill(7), ...Array(8).fill(8)]); d = tree(Array(30).fill(5)); }
      else { const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = Array(19).fill(0); for (let k = 0; k < nc; k++) cl[ORDER[k]] = bits(3); const ct = tree(cl), l = []; while (l.length < nl + nd) { const s = sym(ct); if (s < 16) l.push(s); else { const v = s === 16 ? l.at(-1) : 0; let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); while (n--) l.push(v); } } a = tree(l.slice(0, nl)); d = tree(l.slice(nl)); }
      for (;;) { const s = sym(a); if (s < 256) { room(1); out[o++] = s; } else if (s === 256) break; else { const n = BASE[s - 257] + bits(EXTRA[s - 257]), q = sym(d), far = FAR[q] + bits(MORE[q]); room(n); for (let k = 0; k < n; k++, o++) out[o] = out[o - far]; } }
    }
    this.past = out.slice(Math.max(0, o - 32768), o); return out.slice(start, o);
  }
}
