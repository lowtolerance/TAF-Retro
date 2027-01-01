// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Swarms: models made of many small triangles that move by themselves. Both halves of SCENE3 use this file, and every
// number in it is whole, so that the two ends always agree. SCENE3.md describes the packets.
export const SWARM = 4096, MOST = 16384, LAWS = 4096, REACH = 2 ** 27, FAST = 2 ** 30;
const hold = v => Math.max(-FAST, Math.min(FAST, v));
// How dots move and what color they are. grow: how much speed each step adds to itself, in 65536ths. pull: what each step adds to speed.
// colors: [color, steps] in turn. 0 steps means for good, otherwise the dot is gone after the last.
export function law(grow, pull, colors) { let n = 0; const until = colors.map(([, k]) => (n += k || Infinity)); return { grow, pull, colors, until, life: n, key: grow + '/' + pull + '/' + colors.join(';') }; }
export class Swarm {
  // sides: from the first corner to each of the others as the eye sees it, each x, y and z as so much, and so much more for each unit of distance
  constructor(size, exp, uvexp, uv, sides) { Object.assign(this, { size, exp, uvexp, uv, sides, live: new Uint8Array(size), at: new Float64Array(size * 3), speed: new Float64Array(size * 3), age: new Float64Array(size), law: new Array(size), count: 0, top: 0 }); } // at and speed are in 256ths
  place(i, c) { return Math.floor(this.at[i * 3 + c] / 256); }
  color(i) { const l = this.law[i], a = this.age[i]; let k = 0; while (a >= l.until[k]) k++; return l.colors[k][0]; }
  put(i, l, age, p, v) { if (!this.live[i]) { this.live[i] = 1; this.count++; } this.top = Math.max(this.top, i + 1); this.law[i] = l; this.age[i] = age; for (let c = 0; c < 3; c++) { this.at[i * 3 + c] = p[c] * 256; this.speed[i * 3 + c] = hold(v[c]); } this.settle(i); }
  end(i) { if (this.live[i]) { this.live[i] = 0; this.count--; } }
  settle(i) { if (this.age[i] >= this.law[i].life || [0, 1, 2].some(c => Math.abs(this.at[i * 3 + c]) > REACH * 256)) this.end(i); }
  step() {
    for (let i = 0; i < this.top; i++) if (this.live[i]) { const l = this.law[i]; this.age[i]++; for (let c = 0, k = i * 3; c < 3; c++, k++) { const v = this.speed[k]; this.at[k] += v; this.speed[k] = hold(v + Math.floor(v * l.grow[c] / 65536) + l.pull[c]); } this.settle(i); }
    while (this.top && !this.live[this.top - 1]) this.top--;
  }
  // Everything alive, as births that bring a newcomer to where this one is.
  all() { const by = new Map(); for (let i = 0; i < this.top; i++) if (this.live[i]) { const l = this.law[i]; let g = by.get(l.key); if (!g) by.set(l.key, g = { law: l, coarse: [0, 0], dots: [], exact: true }); g.dots.push({ slot: i, age: this.age[i], at: [0, 1, 2].map(c => this.at[i * 3 + c]), v: [0, 1, 2].map(c => this.speed[i * 3 + c]) }); } return [...by.values()]; }
}
export function shape(o, m) { const s = m.swarm; o.u(s.size); o.u(SWARM); o.s(s.exp); o.s(s.uvexp); for (const v of s.uv) o.s(v); for (const v of s.sides) o.f(v); }
export function readShape(r, size) { const exp = r.s(), uvexp = r.s(); if (!size || size > MOST) throw Error('A swarm of the wrong size'); return { has: SWARM, n: size * 3, tris: [], swarm: new Swarm(size, exp, uvexp, Array.from({ length: 6 }, () => r.s()), Array.from({ length: 12 }, () => r.f())) }; }
// Writes changes: laws, then dots to mend or end, then births, so that a place can be used again at once. laws holds what the other end knows: { known: Map of key to number, next }.
export function write(o, list, laws) {
  const births = list.flatMap(q => q.births.map(b => ({ ...b, id: q.id }))), fixes = list.filter(q => q.fixes.length), fresh = [];
  const number = l => { let n = laws.known.get(l.key); if (n === undefined) { n = laws.next++ % LAWS; for (const [k, v] of laws.known) if (v === n) laws.known.delete(k); laws.known.set(l.key, n); fresh.push([n, l]); } return n; };
  const all = new Set([...births, ...fixes.flatMap(q => q.fixes.filter(f => f.what & 4))].flatMap(q => (q.laws ?? [q.law]).map(l => l.key))); if (all.size > LAWS) throw Error('Too many laws at once');
  for (const b of births) if (b.burst) b.ns = b.laws.map(number); else b.n = number(b.law); for (const q of fixes) for (const f of q.fixes) if (f.what & 4) f.n = number(f.law);
  o.u(fresh.length); for (const [n, l] of fresh) { o.u(n); l.grow.forEach(v => o.s(v)); l.pull.forEach(v => o.s(v)); o.u(l.colors.length); for (const [c, k] of l.colors) { o.word(c); o.u(k); } }
  o.u(fixes.length);
  for (const q of fixes) { const F = q.fixes.sort((a, b) => a.slot - b.slot); o.u(q.id); o.u(F.length); let last = -1; for (const f of F) { o.u(f.slot - last - 1); last = f.slot; } for (const f of F) o.u(f.what); for (let c = 0; c < 3; c++) for (const f of F) if (f.what & 1) o.s(f.move[c]); for (let c = 0; c < 3; c++) for (const f of F) if (f.what & 2) o.s(f.turn[c]); for (const f of F) if (f.what & 4) { o.u(f.n); o.u(f.age); } }
  o.u(births.length);
  for (const b of births) {
    if (b.burst) { o.u(b.id); o.u(b.ns[0]); o.u(2); o.word(b.seed); o.u(b.count); o.u(b.ns.length - 1); b.ns.slice(1).forEach(v => o.u(v)); b.at.forEach(v => o.s(v)); b.wide.forEach(v => o.u(v)); b.v.forEach(v => o.s(v)); b.fast.forEach(v => o.u(v)); continue; }
    const [p, v] = b.coarse, D = b.dots, mid = [0, 1, 2].map(c => (b.exact ? 0 : Math.round(D.reduce((a, d) => a + d.at[c], 0) / D.length / 2 ** p))); o.u(b.id); o.u(b.n); o.u(b.exact ? 1 : 0); o.u(p); o.u(v); mid.forEach(x => o.s(x)); o.u(D.length); let last = -1;
    for (const d of D) { o.u(d.slot - last - 1); last = d.slot; } for (const d of D) o.u(d.age); for (let c = 0; c < 3; c++) for (const d of D) o.s(Math.round(d.at[c] / 2 ** p) - mid[c]); for (let c = 0; c < 3; c++) for (const d of D) o.s(Math.round(d.v[c] / 2 ** v));
  }
}
// A burst: many dots at once, each with a place, a speed and a law picked by chance. Both ends draw the same lots, and newcomers take the lowest free places.
export function burst(s, b) {
  if (b.count > s.size - s.count) throw Error('No room for a burst'); let x = b.seed, i = 0; const lot = n => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return Math.floor((x >>> 16) * n / 65536); };
  for (let n = b.count; n--;) { while (s.live[i]) i++; const l = b.laws[lot(b.laws.length)], p = [0, 1, 2].map(c => b.at[c] + lot(2 * b.wide[c] + 1) - b.wide[c]), v = [0, 1, 2].map(c => b.v[c] + lot(2 * b.fast[c] + 1) - b.fast[c]); s.put(i++, l, 0, p, v); }
}
// What a birth puts where, after rounding. The server uses this too. exact: places are in 256ths of a unit.
export function bear(s, b) { if (b.burst) { burst(s, b); return; } const [p, v] = b.coarse; for (const d of b.dots) { if (b.exact) { s.put(d.slot, b.law, d.age, d.at.map(x => x / 256), d.v); } else s.put(d.slot, b.law, d.age, d.at.map(x => Math.round(x / 2 ** p) * 2 ** p), d.v.map(x => Math.round(x / 2 ** v) * 2 ** v)); } }
export function mend(s, f) { if (!s.live[f.slot]) throw Error('Mends a dot that is not there'); if (f.what & 8) { s.end(f.slot); return; } for (let c = 0, k = f.slot * 3; c < 3; c++, k++) { if (f.what & 1) s.at[k] += f.move[c] * 256; if (f.what & 2) s.speed[k] = hold(s.speed[k] + f.turn[c]); } if (f.what & 4) { s.law[f.slot] = f.law; s.age[f.slot] = f.age; } s.settle(f.slot); }
export function read(r, meshes, laws) {
  const swarm = id => { const m = meshes.get(id); if (!m?.swarm) throw Error('Not a swarm'); return m.swarm; }, named = n => { if (!laws[n]) throw Error('No such law'); return laws[n]; }, many = (n, f) => Array.from({ length: n }, f);
  for (let n = r.u(); n--;) { const q = r.u(); laws[q] = law(many(3, () => r.s()), many(3, () => r.s()), many(r.u(), () => [((r.b[r.i++] << 24) | (r.b[r.i++] << 16) | (r.b[r.i++] << 8) | r.b[r.i++]) >>> 0, r.u()])); }
  const slots = (n, s) => { let last = -1; return many(n, () => { last += r.u() + 1; if (last >= s.size) throw Error('No such place'); return last; }); };
  for (let n = r.u(); n--;) { const s = swarm(r.u()), k = r.u(), F = slots(k, s).map(slot => ({ slot, move: [], turn: [] })); for (const f of F) f.what = r.u(); for (let c = 0; c < 3; c++) for (const f of F) if (f.what & 1) f.move[c] = r.s(); for (let c = 0; c < 3; c++) for (const f of F) if (f.what & 2) f.turn[c] = r.s(); for (const f of F) if (f.what & 4) { f.law = named(r.u()); f.age = r.u(); } for (const f of F) mend(s, f); }
  for (let n = r.u(); n--;) { const s = swarm(r.u()), l = named(r.u()), kind = r.u(); if (kind === 2) { const seed = ((r.b[r.i++] << 24) | (r.b[r.i++] << 16) | (r.b[r.i++] << 8) | r.b[r.i++]) >>> 0, count = r.u(), laws = [l, ...many(r.u(), () => named(r.u()))]; burst(s, { seed, count, laws, at: many(3, () => r.s()), wide: many(3, () => r.u()), v: many(3, () => r.s()), fast: many(3, () => r.u()) }); continue; }
    const exact = !!kind, coarse = [r.u(), r.u()], mid = many(3, () => r.s()), k = r.u(), dots = slots(k, s).map(slot => ({ slot, at: [], v: [] })); for (const d of dots) d.age = r.u(); for (let c = 0; c < 3; c++) for (const d of dots) d.at[c] = (r.s() + mid[c]) * 2 ** coarse[0]; for (let c = 0; c < 3; c++) for (const d of dots) d.v[c] = r.s() * 2 ** coarse[1]; bear(s, { law: l, coarse, dots, exact }); }
}
