// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// The server's half of SCENE3: compares each scene with what the client already has, and writes only the difference.
// Matrices, movements and the drawing list work as in ../n64-scene/encoder.mjs, which this follows closely.
import { deflateRawSync } from 'node:zlib';
import { motion, place, step, times, sweep, TURN, GENERAL } from '../n64-scene/scene.js';
import { NORMAL, COLOR, NODES, COORDS, FIELDS } from './scene.mjs';
import * as swarms from './swarm.mjs';
class Out {
  b = [];
  u(v) { while (v > 127) { this.b.push((v % 128) | 128); v = Math.floor(v / 128); } this.b.push(v); }
  s(v) { this.u(v < 0 ? -2 * v - 1 : 2 * v); }
  f(v) { const q = Buffer.alloc(4); q.writeFloatLE(v); this.b.push(q[0], q[1], q[2], q[3]); }
  word(v) { this.b.push(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); }
  text(t) { const q = Buffer.from(t); this.u(q.length); for (const c of q) this.b.push(c); }
  list(a) { this.u(a.length); for (const v of a) this.u(v); }
}
const same = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));
function mul(a, b) { const o = new Array(16); for (let r = 0; r < 16; r += 4) for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + a[r + 3] * b[12 + c]; return o; }
function inverse(a) {
  const d = a[0] * (a[5] * a[10] - a[6] * a[9]) - a[1] * (a[4] * a[10] - a[6] * a[8]) + a[2] * (a[4] * a[9] - a[5] * a[8]); if (!(Math.abs(d) > 1e-12)) return null;
  const r = [(a[5] * a[10] - a[6] * a[9]) / d, (a[2] * a[9] - a[1] * a[10]) / d, (a[1] * a[6] - a[2] * a[5]) / d, 0, (a[6] * a[8] - a[4] * a[10]) / d, (a[0] * a[10] - a[2] * a[8]) / d, (a[2] * a[4] - a[0] * a[6]) / d, 0, (a[4] * a[9] - a[5] * a[8]) / d, (a[1] * a[8] - a[0] * a[9]) / d, (a[0] * a[5] - a[1] * a[4]) / d, 0];
  return [...r, -(a[12] * r[0] + a[13] * r[4] + a[14] * r[8]), -(a[12] * r[1] + a[13] * r[5] + a[14] * r[9]), -(a[12] * r[2] + a[13] * r[6] + a[14] * r[10]), 1];
}
export const KINDS = ['art', 'meshes', 'styles', 'eyes'], BUDGET = { art: 2048, texels: 8 << 20, meshes: 8192, corners: 1 << 20, styles: 2048, eyes: 2048 };
export class Encoder {
  constructor({ limit = 0.35, grain = 600, budget = {} } = {}) { Object.assign(this, { limit, grain, // grain: how finely steps are counted. More costs digits, and less makes steady movement drift
     budget: { ...BUDGET, ...budget }, clock: 0, back: null, kept: KINDS.map(() => new Map()), known: KINDS.map(() => new Map()), made: KINDS.map(() => 0), held: new Map(), cells: [], nodes: [], draws: [], past: Buffer.alloc(0), sizes: {}, laws: { known: new Map(), next: 0 } }); }
  frame(f) {
    const art = new Out(), shapes = new Out(), bends = new Out(), styles = new Out(), eyes = new Out(), cells = new Out(), list = new Out(), moves = new Out(), count = [0, 0, 0, 0]; let nb = 0, nc = 0; this.clock++; if (f.limit) this.limit = f.limit; if (f.grain) this.grain = f.grain;
    const find = (kind, k, size, write) => { let i = this.known[kind].get(k); const kept = this.kept[kind]; if (i === undefined) { this.known[kind].set(k, i = this.made[kind]++); kept.set(i, { k, size, used: 0 }); count[kind]++; write(i); } kept.get(i).used = this.clock; return i; };
    const mesh = m => { if (!m.bounds) box(m); let fresh = false; const i = find(1, m.id, m.tris.length, i => { shape(shapes, m); this.held.set(i, { m: { ...m }, before: null }); fresh = true; }); if (!fresh && this.held.get(i).m.rev !== m.rev) nb += edit(bends, i, this.held.get(i), m); return i; };
    // Swarms move on both ends whether or not they are drawn, so all of them are named in every picture. One the client has not met is sent whole, unless it is new here too (fresh), when its changes say it all.
    const swarm = new Out(); if (f.swarms?.length) { const q = f.swarms.map(s => { const n = this.made[1], id = mesh(s.mesh); return this.made[1] > n && !s.fresh ? { id, births: s.mesh.swarm.all(), fixes: [] } : { id, births: s.births, fixes: s.fixes }; }); if (q.some(s => s.births.length || s.fixes.length)) swarms.write(swarm, q, this.laws); }
    const now = f.draws.map(d => {
      const k = (d.eye.k ??= d.eye.P.join() + '/' + d.eye.view.join());
      return { style: find(2, d.style, 0, () => styles.text(d.style)), mesh: mesh(d.mesh), tex: d.art.map(t => (t ? find(0, t.id, t.w * t.h, () => picture(art, t, f.sorted)) + 1 : 0)), colors: d.colors, eye: find(3, k, 0, () => { d.eye.P.forEach(v => eyes.f(v)); d.eye.view.forEach(v => eyes.f(v)); }), want: d.mats, bounds: d.mesh.bounds, P: d.eye.P, view: d.eye.weigh ?? d.eye.view, cells: [d.lamps, d.paths], hide: d.hide ?? [] };
    });
    // Line the drawing list up with the last one.
    const old = this.draws, key = q => (q.key ??= q.style + '/' + q.mesh + '/' + q.tex), pairs = [], runs = []; let i = 0, j = 0;
    const op = (k, v) => { const q = runs.at(-1); if (q && q[0] === k) q[1].push(v); else runs.push([k, [v]]); };
    while (i < old.length || j < now.length) {
      if (i < old.length && j < now.length && key(old[i]) === key(now[j])) { op(0, now[j]); pairs.push([old[i++], now[j++]]); continue; }
      let skip = -1, add = -1; if (j < now.length) for (let k = 1; k < 260 && i + k < old.length; k++) if (key(old[i + k]) === key(now[j])) { skip = k; break; } if (i < old.length) for (let k = 1; k < 260 && j + k < now.length; k++) if (key(now[j + k]) === key(old[i])) { add = k; break; }
      if (j >= now.length || (skip > 0 && (add < 0 || skip <= add))) { op(1, old[i]); i++; } else { op(2, now[j]); pairs.push([null, now[j]]); j++; if (i < old.length && add < 0 && skip < 0) { op(1, old[i]); i++; } }
    }
    // Which number each matrix goes by.
    const claimed = new Map(), byWhat = new Map(), fresh = [], what = m => (m.k ??= m.join()), free = () => { let n = 0; while (this.nodes[n] || claimed.has(n)) n++; return n; };
    for (const [o, q] of pairs) q.nodes = q.want.map((m, x) => { const k = what(m), n = o?.nodes?.[x]; if (n !== undefined && this.nodes[n] && (!claimed.has(n) || claimed.get(n) === k)) { if (!claimed.has(n)) { claimed.set(n, k); if (!byWhat.has(k)) byWhat.set(k, n); } return n; } return [k, m]; });
    for (const [, q] of pairs) q.nodes = q.nodes.map(n => { if (typeof n === 'number') return n; const [k, m] = n; let v = byWhat.get(k); if (v === undefined) { v = free(); claimed.set(v, k); byWhat.set(k, v); fresh.push([v, m]); } return v; });
    this.place(pairs, (n, v) => { cells.u(n); cells.u(v.length); v.forEach(x => cells.f(x)); nc++; });
    const change = (o, q) => { let m = 0; const b = new Out(); FIELDS.forEach((k, x) => { if (Array.isArray(q[k]) ? !same(q[k], o?.[k] ?? []) : q[k] !== (o?.[k] ?? 0)) m |= 1 << x; }); b.u(m); if (m & 1) { b.u(q.colors.length); q.colors.forEach((v, x) => b.s(v - (o?.colors[x] ?? 0))); } if (m & 2) b.u(q.eye); for (const [x, k] of [[4, 'nodes'], [8, 'lamps'], [16, 'paths'], [32, 'hide']]) if (m & x) b.list(q[k]); return m ? b.b : null; };
    const from = new Map(pairs.map(([o, q]) => [q, o])), into = b => { for (const c of b) list.b.push(c); };
    for (const [k, v] of runs) { list.u(v.length * 4 + k); if (k === 2) for (const q of v) { list.u(q.style); list.u(q.mesh); list.list(q.tex); into(change(null, q) ?? [0]); } } list.u(3);
    const edits = []; now.forEach((q, n) => { const o = from.get(q); if (o) { const b = change(o, q); if (b) edits.push([n, b]); } });
    list.u(edits.length); let last = -1; for (const [n, b] of edits) { list.u(n - last - 1); last = n; into(b); }
    this.move(moves, now, fresh); this.draws = now; sweep(now, this.nodes);
    const gone = this.retire(), head = new Out(), sky = f.back !== this.back, tone = f.gamma ?? 100, turn = tone !== (this.tone ?? 100); head.u((gone ? 1 : 0) | (sky ? 2 : 0) | (swarm.b.length ? 4 : 0) | (turn ? 8 : 0) | (f.keep ? 16 : 0)); if (gone) for (const c of gone) head.b.push(c); if (sky) head.word(this.back = f.back); if (turn) head.u(this.tone = tone);
    const num = v => { const o = new Out(); o.u(v); return Buffer.from(o.b); }, parts = [head.b, num(count[0]), art.b, num(count[1]), shapes.b, num(nb), bends.b, swarm.b, num(count[2]), styles.b, num(count[3]), eyes.b, num(nc), cells.b, list.b, moves.b], all = Buffer.concat(parts.map(b => (Buffer.isBuffer(b) ? b : Buffer.from(b))));
    const packet = deflateRawSync(all, this.past.length ? { dictionary: this.past, level: this.level ?? 9, memLevel: 9 } : { level: this.level ?? 9, memLevel: 9 }); this.past = Buffer.concat([this.past, all]).subarray(-32768);
    if (this.measure) for (const [k, v] of Object.entries({ art, shapes, bends, swarm, styles, eyes, cells, list, moves })) this.sizes[k] = (this.sizes[k] ?? 0) + (v.b.length > 1 ? deflateRawSync(Buffer.from(v.b), { level: 9 }).length : 0);
    return packet;
  }
  // Lamps and coordinate matrices live in numbered cells. Equal ones share a cell, and one that changed keeps its number.
  place(pairs, write) {
    const taken = new Map(), where = new Map(); this.cells.forEach((c, n) => { if (c && !where.has(c.k)) where.set(c.k, n); }); const names = ['lamps', 'paths'];
    const all = pairs.flatMap(([o, q]) => q.cells.flatMap((l, w) => { q[names[w]] = new Array(l.length); return l.map((v, x) => ({ v, k: (v.k ??= v.join()), had: o?.[names[w]]?.[x], to: q[names[w]], x })); })), left = [];
    for (const c of all) { const n = taken.get(c.k) ?? where.get(c.k); if (n === undefined) { left.push(c); continue; } taken.set(c.k, n); c.to[c.x] = n; }
    const used = new Set(taken.values()); let low = 0;
    for (const c of left) { let n = taken.get(c.k); if (n === undefined) { n = c.had; if (n === undefined || used.has(n)) { while (used.has(low)) low++; n = low; } used.add(n); taken.set(c.k, n); this.cells[n] = { k: c.k, v: c.v }; write(n, c.v); } c.to[c.x] = n; }
  }
  retire() {
    const o = new Out(), B = this.budget; let any = false;
    KINDS.forEach((name, kind) => {
      const kept = this.kept[kind], most = kind === 0 ? B.texels : kind === 1 ? B.corners : Infinity, ids = []; let size = 0; for (const q of kept.values()) size += q.size;
      if (kept.size > B[name] || size > most) { let n = kept.size; for (const [i, q] of [...kept].sort((a, b) => a[1].used - b[1].used)) { if (q.used === this.clock || (n <= B[name] * 0.75 && size <= most * 0.75)) break; kept.delete(i); if (kind === 1) this.held.delete(i); this.known[kind].delete(q.k); ids.push(i); n--; size -= q.size; } }
      ids.sort((a, b) => a - b); o.u(ids.length); let last = 0; for (const i of ids) { o.u(i - last); last = i; } any ||= ids.length > 0;
    });
    return any ? o.b : null;
  }
  move(o, now, fresh) {
    const put = new Map(fresh), jobs = new Map(), gather = (j, q) => { const had = j.at.find(a => a.P === q.P && a.view === q.view); if (had) had.b = around(had.b, q.bounds); else j.at.push({ b: q.bounds, P: q.P, view: q.view }); };
    for (const q of now) q.nodes.forEach((n, i) => { const j = jobs.get(n) ?? { n, want: q.want[i], at: [] }; gather(j, q); jobs.set(n, j); });
    let todo = []; for (const j of jobs.values()) { if (put.has(j.n)) continue; const had = this.nodes[j.n]; if (j.want.every((v, i) => Math.fround(v) === had[i])) continue; j.goal = points(j, j.want); if (wrong(j, had, this.limit) > this.limit) todo.push(j); } const moves = [], which = new Map();
    const shift = j => Math.max(0, Math.min(40, Math.floor(Math.log2(Math.max(1e-6, j.goal.near * this.limit / this.grain))) + 8));
    const fit = (j, general) => { const v = inverse(this.nodes[j.n]); if (!v) return null; const D = mul(v, j.want), k = shift(j), t = step(k), tr = D[0] + D[5] + D[10] + 1; if (!general) { if (tr < 0.5) return null; return { k, v: [(D[6] - D[9]) / tr, (D[8] - D[2]) / tr, (D[1] - D[4]) / tr].map(x => Math.round(x * TURN)).concat([D[12], D[13], D[14]].map(x => Math.round(x / t))) }; } return { k, v: [D[0] - 1, D[1], D[2], D[4], D[5] - 1, D[6], D[8], D[9], D[10] - 1].map(x => Math.round(x * GENERAL)).concat([D[12], D[13], D[14]].map(x => Math.round(x / t))) }; };
    while (todo.length && moves.length < 250) {
      const tries = [], stride = Math.max(1, Math.floor(todo.length / 6));
      for (let i = 0; i < todo.length; i += stride) for (const g of [false, true]) { const m = fit(todo[i], g); if (!m || m.v.some(x => !(Math.abs(x) <= 1e7))) continue; const D = motion(m), ok = todo.filter(j => wrong(j, times(this.nodes[j.n], D), this.limit) <= this.limit); if (ok.length) { tries.push([ok.length - (g ? 0.5 : 0), m, D, ok]); if (!g) break; } }
      if (!tries.length) { const j = todo.shift(); fresh.push([j.n, j.want]); continue; }
      const [, m, D, ok] = tries.sort((a, b) => b[0] - a[0])[0]; moves.push(m); for (const j of ok) { which.set(j.n, moves.length); this.nodes[j.n] = times(this.nodes[j.n], D); } const gone = new Set(ok); todo = todo.filter(j => !gone.has(j));
    }
    for (const j of todo) fresh.push([j.n, j.want]);
    o.u(fresh.length); for (const [n, m] of fresh) {
      o.u(n); const j = jobs.get(n); j.goal = points(j, m); let big = 0; for (let i = 0; i < 12; i++) if (i % 4 !== 3) big = Math.max(big, Math.abs(m[i]));
      const top = big ? Math.max(-60, Math.ceil(Math.log2(big))) : 0, far = Math.ceil(Math.log2(Math.max(1e-9, Math.abs(m[12]), Math.abs(m[13]), Math.abs(m[14])))) - 36, t0 = Math.floor(Math.log2(j.goal.near * this.limit / this.grain)); let k, v, M;
      for (let bits = 10; bits <= 24; bits++) { k = [top - bits, Math.max(Math.min(t0, t0 + 10 - bits), far)]; v = [0, 1, 2, 4, 5, 6, 8, 9, 10].map(i => Math.round(m[i] / 2 ** k[0])).concat([12, 13, 14].map(i => Math.round(m[i] / 2 ** k[1]))); M = place(k, v); if (wrong(j, M, this.limit) <= this.limit * 0.5) break; }
      k.forEach(x => o.s(x)); v.forEach(x => o.s(x)); this.nodes[n] = M;
    }
    o.u(moves.length); for (const m of moves) { o.u(m.k * 2 + (m.v.length > 6 ? 1 : 0)); m.v.forEach(v => o.s(v)); }
    if (moves.length) for (let i = 0; i < this.nodes.length; i++) o.b.push(which.get(i) ?? 0);
  }
}
function box(m) { const lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30], k = 2 ** m.exp; for (let i = 0; i < m.pos.length; i++) { const v = m.pos[i] * k, c = i % 3; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } m.bounds = [lo, hi]; }
const around = ([a, b], [c, d]) => [a.map((v, i) => Math.min(v, c[i])), b.map((v, i) => Math.max(v, d[i]))];
// The same for a projection that holds the camera too: depth is a distance times one number plus another.
function cut(P) { const d = P[3] * P[3] + P[7] * P[7] + P[11] * P[11]; if (!d) return 1; const a = (P[2] * P[3] + P[6] * P[7] + P[10] * P[11]) / d, b = P[14] - a * P[15]; return Math.max(1e-6, -b / (1 + a) * 0.999 || 0); }
// Where the corners of everything a matrix carries land on screen.
function points(j, M) {
  const at = new Float64Array(j.at.length * 24), least = []; let near = Infinity, i = 0;
  for (const { b: [lo, hi], P } of j.at) { const m = mul(M, P); let far = 0; for (let k = 0; k < 8; k++, i += 3) { const x = k & 1 ? hi[0] : lo[0], y = k & 2 ? hi[1] : lo[1], z = k & 4 ? hi[2] : lo[2], w = x * m[3] + y * m[7] + z * m[11] + m[15]; at[i] = x * m[0] + y * m[4] + z * m[8] + m[12]; at[i + 1] = x * m[1] + y * m[5] + z * m[9] + m[13]; at[i + 2] = w; if (w > far) far = w; } const close = P[3] || P[7] || P[15] ? cut(P) : P[11] ? Math.max(1e-6, Math.abs(P[14] / (P[10] - 1)) * 0.999 || 0) : 1; least.push(close); for (let k = i - 24; k < i; k += 3) near = Math.min(near, Math.max(at[k + 2], close)); } // close: the near plane
  return { at, least, near: Number.isFinite(near) ? near : 1 };
}
function sides(u, v, z) { const w = z * 1.1; return (u > w) | ((u < -w) << 1) | ((v > w) << 2) | ((v < -w) << 3) | ((w <= 0) << 4); }
// How far off a matrix would put things, in pixels. Gives up as soon as that is more than most.
function wrong(j, M, most = Infinity) {
  const a = j.goal.at; let worst = 0, all = 31, i = 0, e = 0;
  for (const { b: [lo, hi], P, view } of j.at) {
    const m = mul(M, P), X = view[0], Y = view[1], near = j.goal.least[e++];
    for (let k = 0; k < 8; k++, i += 3) {
      const x = k & 1 ? hi[0] : lo[0], y = k & 2 ? hi[1] : lo[1], z = k & 4 ? hi[2] : lo[2], w = x * m[3] + y * m[7] + z * m[11] + m[15], u = x * m[0] + y * m[4] + z * m[8] + m[12], v = x * m[1] + y * m[5] + z * m[9] + m[13];
      all &= sides(a[i], a[i + 1], a[i + 2]) & sides(u, v, w); const p = Math.max(near, a[i + 2]), q = Math.max(near, w);
      // Corners behind the eye only steer what is in front, so they count for less.
      const d = Math.hypot((a[i] / p - u / q) * X, (a[i + 1] / p - v / q) * Y) * (a[i + 2] < near ? 0.1 : 1); worst = Math.max(worst, Number.isFinite(d) ? d : 1e9, Math.abs(q / p - 1) * 500); if (!all && worst > most) return 1e9;
    }
  }
  return all ? 0 : worst;
}
function run(o, a, k) { for (let c = 0; c < k; c++) for (let i = c, last = 0; i < a.length; i += k) { o.s(a[i] - last); last = a[i]; } }
function planes(o, a, k, b) { for (let c = 0; c < k; c++) for (let i = c; i < a.length; i += k) o.b.push((a[i] - (b ? b[i] : 0)) & 255); }
function shape(o, m) {
  if (m.swarm) { swarms.shape(o, m); return; }
  o.u(m.n); o.u(m.has); o.s(m.exp); run(o, m.pos, 3); if (m.has & NORMAL) planes(o, m.normal, 3); for (let j = 0; j < 2; j++) if (m.has & (COLOR << j)) planes(o, m.colors[j], 4); if (m.has & NODES) for (const v of m.node) o.b.push(v);
  for (let j = 0; j < 8; j++) if (m.has & (COORDS << j)) { o.s(m.uvexp[j]); run(o, m.coords[j], 2); } o.u(m.tris.length / 3); let last = 0; for (const t of m.tris) { o.s(t - last); last = t; }
}
// What changed in a model the client has. Places are guessed from the last step, so steady movement costs little.
function edit(o, i, had, m) {
  const a = had.m; let what = same(a.pos, m.pos) ? 0 : 1; if (m.has & NORMAL && !same(a.normal, m.normal)) what |= 2; for (let j = 0; j < 2; j++) if (m.has & (COLOR << j) && !same(a.colors[j], m.colors[j])) what |= 4 << j; for (let j = 0; j < 8; j++) if (m.has & (COORDS << j) && !same(a.coords[j], m.coords[j])) what |= 16 << j;
  if (what) { o.u(i); o.u(what); if (what & 1) { const old = had.before ?? a.pos; for (let c = 0; c < 3; c++) for (let k = c; k < m.pos.length; k += 3) o.s(m.pos[k] - 2 * a.pos[k] + old[k]); had.before = a.pos; } if (what & 2) planes(o, m.normal, 3, a.normal); for (let j = 0; j < 2; j++) if (what & (4 << j)) planes(o, m.colors[j], 4, a.colors[j]); for (let j = 0; j < 8; j++) if (what & (16 << j)) for (let c = 0; c < 2; c++) for (let k = c; k < m.coords[j].length; k += 2) o.s(m.coords[j][k] - a.coords[j][k]); }
  had.m = { ...m }; return what ? 1 : 0;
}
// Up to 256 squares of four pixels, as many games pack artwork. Finding those again is far smaller than the pixels.
function blocks(t) {
  if (t.w & 1 || t.h & 1 || t.w * t.h < 256) return null; const px = new Uint32Array(t.px.buffer, t.px.byteOffset, t.w * t.h), seen = new Map(), at = new Uint8Array((t.w * t.h) >> 2); let n = 0;
  for (let y = 0; y < t.h; y += 2) for (let x = 0; x < t.w; x += 2) { const i = y * t.w + x, k = px[i] + ',' + px[i + 1] + ',' + px[i + t.w] + ',' + px[i + t.w + 1]; let q = seen.get(k); if (q === undefined) { if (seen.size === 256) return null; seen.set(k, q = [seen.size, i]); } at[n++] = q[0]; }
  const book = [...seen.values()].map(v => v[1]), o = new Uint8Array(book.length * 16); book.forEach((i, q) => { [i, i + 1, i + t.w, i + t.w + 1].forEach((p, k) => { for (let c = 0; c < 4; c++) o[(c * 4 + k) * book.length + q] = t.px[p * 4 + c]; }); }); return { n: book.length, book: o, at };
}
// Artwork as in SCENE2. Wrapping is always 0 here, because styles carry it.
// Sorted: palettes in order of color, so that changing artwork stays alike, and none that saves nothing. Suits small pictures.
function picture(o, t, sorted) {
  const pal = new Map(), px = new Uint32Array(t.px.buffer, t.px.byteOffset, t.w * t.h), n = px.length, idx = new Uint8Array(n); let i = 0; for (; i < n; i++) { let q = pal.get(px[i]); if (q === undefined) { if (pal.size === 256) break; pal.set(px[i], q = pal.size); } idx[i] = q; }
  const few = i === n, put = b => { for (const v of b) o.b.push(v); }, colors = () => { if (sorted) { const w = c => (c << 24 | (c & 65280) << 8 | c >>> 8 & 65280 | c >>> 24) >>> 0, keys = [...pal.keys()].sort((a, b) => w(a) - w(b)), to = new Map(keys.map((c, i) => [pal.get(c), i])); for (let k = 0; k < n; k++) idx[k] = to.get(idx[k]); pal.clear(); keys.forEach((c, i) => pal.set(c, i)); } o.u(pal.size - 1); for (const c of pal.keys()) o.b.push(c & 255, c >>> 8 & 255, c >>> 16 & 255, c >>> 24); }; o.u(t.w); o.u(t.h); o.u(0);
  if (few && pal.size <= 16) { o.u(0); colors(); for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x += 2) o.b.push(idx[y * t.w + x] << 4 | (x + 1 < t.w ? idx[y * t.w + x + 1] : 0)); return; }
  if (few && (!sorted || pal.size * 4 < n)) { o.u(1); colors(); put(idx); return; }
  const b = sorted ? null : blocks(t); if (b) { o.u(3); o.u(b.n - 1); put(b.book); put(b.at); return; }
  o.u(2); for (let c = 0; c < 4; c++) for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) { const k = (y * t.w + x) * 4 + c, L = x ? t.px[k - 4] : 0, U = y ? t.px[k - t.w * 4] : 0; o.b.push((t.px[k] - (x && y ? (L + U) >> 1 : L + U)) & 255); }
}
