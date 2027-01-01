// SPDX-License-Identifier: MIT
// Copyright (c) 2026 lowtolerance
// The server's half: compares each scene with what the client already has, and writes only the difference.
// It keeps the client's copy of every matrix, so small errors never build up past the limit below.
import { deflateRawSync } from 'node:zlib';
import { motion, place, step, times, drift, sweep, TURN, GENERAL } from './scene.js';
// Row vectors times matrix, rows stored one after another.
function mul(a, b) { const o = new Array(16); for (let r = 0; r < 16; r += 4) for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + a[r + 3] * b[12 + c]; return o; }
class Out {
  b = [];
  u(v) { while (v > 127) { this.b.push((v % 128) | 128); v = Math.floor(v / 128); } this.b.push(v); }
  s(v) { this.u(v < 0 ? -2 * v - 1 : 2 * v); }
  f(v) { const q = Buffer.alloc(4); q.writeFloatLE(v); this.b.push(...q); }
  word(v) { this.b.push(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); }
  text(t) { const q = Buffer.from(t); this.u(q.length); this.b.push(...q); }
}
const same = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));
function inverse(a) {
  const d = a[0] * (a[5] * a[10] - a[6] * a[9]) - a[1] * (a[4] * a[10] - a[6] * a[8]) + a[2] * (a[4] * a[9] - a[5] * a[8]); if (!(Math.abs(d) > 1e-12)) return null;
  const r = [(a[5] * a[10] - a[6] * a[9]) / d, (a[2] * a[9] - a[1] * a[10]) / d, (a[1] * a[6] - a[2] * a[5]) / d, 0, (a[6] * a[8] - a[4] * a[10]) / d, (a[0] * a[10] - a[2] * a[8]) / d, (a[2] * a[4] - a[0] * a[6]) / d, 0, (a[4] * a[9] - a[5] * a[8]) / d, (a[1] * a[8] - a[0] * a[9]) / d, (a[0] * a[5] - a[1] * a[4]) / d, 0];
  return [...r, -(a[12] * r[0] + a[13] * r[4] + a[14] * r[8]), -(a[12] * r[1] + a[13] * r[5] + a[14] * r[9]), -(a[12] * r[2] + a[13] * r[6] + a[14] * r[10]), 1];
}
// What a client is sure to hold. Past this, the things unused for longest are retired. Relay refuses a scene at twice these.
export const KINDS = ['textures', 'meshes', 'styles', 'eyes'], BUDGET = { textures: 2048, texels: 4 << 20, meshes: 8192, corners: 1 << 19, styles: 2048, eyes: 2048 };
export class Encoder {
  constructor({ limit = 0.35, budget = {}, version = 1 } = {}) { Object.assign(this, { version, held: new Map(), fog: '', limit, budget: { ...BUDGET, ...budget }, clock: 0, kept: KINDS.map(() => new Map()), made: KINDS.map(() => 0), styles: new Map(), eyes: new Map(), textures: new Map(), meshes: new Map(), lamps: [], nodes: [], draws: [], clouds: [], past: Buffer.alloc(0), turn: [[0, 0, 0, 0]], sizes: {} }); }
  frame(f) {
    const art = new Out(), shapes = new Out(), styles = new Out(), eyes = new Out(), lamps = new Out(), list = new Out(), moves = new Out(); let na = 0, ns = 0, ny = 0, ne = 0, nl = 0;
    this.clock++; this.near = f.near ?? 1;
    const find = (kind, map, k, size, write) => { let i = map.get(k); const kept = this.kept[kind]; if (i === undefined) { map.set(k, i = this.made[kind]++); kept.set(i, { k, size, used: 0 }); write(); } kept.get(i).used = this.clock; return i; };
    const style = o => { const k = JSON.stringify(o); return find(2, this.styles, k, 0, () => { styles.text(k); ny++; }); };
    const texture = t => { if (!t) return -1; return find(0, this.textures, t.id, t.w * t.h, () => { picture(art, t, this.version); na++; }); };
    const mesh = m => { if (!m.bounds) box(m); let fresh = false; const i = find(1, this.meshes, m.id, m.tris.length, () => { shape(shapes, m, this.version); ns++; fresh = true; }); if (m.rev !== undefined) { if (fresh) this.held.set(i, { rev: m.rev, v: m.v, spec: m.spec, before: null }); else if (this.held.get(i).rev !== m.rev) nd += edit(bends, i, this.held.get(i), m); } return i; };
    const bends = new Out(); let nd = 0;
    // Runs of single dots become one cloud.
    const now = []; let dots = null;
    const dot = d => d.rect && !d.uv && d.rect[2] - d.rect[0] === 1 && d.rect[3] - d.rect[1] === 1 && d.s.how === 'solid';
    for (let i = 0; i < f.draws.length; i++) {
      const d = f.draws[i];
      if (d.clear) { now.push({ style: style({ clear: d.clear }), mesh: -1, tex: [-1, -1] }); continue; }
      if (!dots && dot(d)) { let n = i; while (n < f.draws.length && dot(f.draws[n])) n++; if (n - i > 15) { dots = f.draws.slice(i, n).map(q => [q.rect[0], q.rect[1], q.prim >>> 8]); now.push({ style: style({ cloud: 1, scissor: d.scissor }), mesh: -1, tex: [-1, -1] }); i = n - 1; continue; } }
      const { tex, ...s } = d.s, t = d.place.map((_, n) => (tex[n] == null ? null : d.art[n])), q = { style: style({ s, fog: d.fog, blend: d.blend, scissor: d.scissor, ...(d.rect ? {} : { scale: d.scale, fogz: d.fogz }) }), mesh: d.rect ? -1 : mesh(d.mesh), tex: [texture(t[0]), texture(t[1])], prim: d.prim, env: d.env, primf: Math.round(d.primf * 256), place0: d.place[0]?.map(v => Math.round(v * 128)), place1: d.place[1]?.map(v => Math.round(v * 128)) };
      if (d.rect) q.box = [...d.rect.map(v => Math.round(v * 4)), ...(d.uv ? [Math.round(d.uv[0] * 32), Math.round(d.uv[1] * 32), ...d.uv.slice(2).map(v => Math.round(v * 1024))] : [0, 0, 0, 0, 0, 0])];
      else { const k = d.P.join() + '/' + d.view.join(); q.eye = find(3, this.eyes, k, 0, () => { d.P.forEach(v => eyes.f(v)); d.view.forEach(v => eyes.f(v)); ne++; }); q.want = d.mats; q.bounds = d.mesh.bounds; q.P = d.P; q.view = d.view; q.lights = d.lights && lit(d.lights, !!d.s.sphere); if (d.hide) q.hide = d.hide; }
      now.push(q);
    }
    // Line the drawing list up with the last one.
    const old = this.draws, key = q => (q.key ??= q.style + '/' + q.mesh + '/' + q.tex), pairs = []; let i = 0, j = 0;
    const runs = []; const op = (k, v) => { const q = runs.at(-1); if (q && q[0] === k) q[1].push(v); else runs.push([k, [v]]); };
    while (i < old.length || j < now.length) {
      if (i < old.length && j < now.length && key(old[i]) === key(now[j])) { op(0, now[j]); pairs.push([old[i], now[j]]); i++; j++; continue; }
      let skip = -1, add = -1; if (j < now.length) for (let k = 1; k < 260 && i + k < old.length; k++) if (key(old[i + k]) === key(now[j])) { skip = k; break; } if (i < old.length) for (let k = 1; k < 260 && j + k < now.length; k++) if (key(now[j + k]) === key(old[i])) { add = k; break; }
      if (j >= now.length || (skip > 0 && (add < 0 || skip <= add))) { op(1, old[i]); i++; } else { op(2, now[j]); pairs.push([null, now[j]]); j++; if (i < old.length && add < 0 && skip < 0) { op(1, old[i]); i++; } }
    }
    // Runs of one kind can sit either side of another, so put additions in place exactly as the client will.
    // Which number each matrix goes by.
    const claimed = new Map(), byWhat = new Map(), fresh = []; const what = m => (m.k ??= m.join());
    const free = () => { let n = 0; while (this.nodes[n] || claimed.has(n)) n++; return n; };
    for (const [o, q] of pairs) if (q.want) q.nodes = q.want.map((m, x) => {
      const k = what(m), n = o?.nodes?.[x]; if (n !== undefined && this.nodes[n] && (!claimed.has(n) || claimed.get(n) === k)) { if (!claimed.has(n)) { claimed.set(n, k); if (!byWhat.has(k)) byWhat.set(k, n); } return n; }
      return [k, m];
    });
    for (const [, q] of pairs) if (q.nodes) q.nodes = q.nodes.map(n => { if (typeof n === 'number') return n; const [k, m] = n; let v = byWhat.get(k); if (v === undefined) { v = free(); claimed.set(v, k); byWhat.set(k, v); fresh.push([v, m]); } return v; });
    // Lamps keep their numbers the same way.
    const lampOf = new Map(), lampKey = new Map();
    for (const [o, q] of pairs) if (q.lights) {
      const k = JSON.stringify(q.lights); let n = lampKey.get(k);
      if (n === undefined) { n = o?.lamp; if (n === undefined || lampOf.has(n)) { n = 0; while (lampOf.has(n)) n++; } lampOf.set(n, q.lights); lampKey.set(k, n); if (!near(this.lamps[n], q.lights)) { lamps.u(n); q.lights.ambient.forEach(v => lamps.u(v)); lamps.u(q.lights.list.length); for (const l of q.lights.list) { l.d.forEach(v => lamps.s(v)); l.c.forEach(v => lamps.u(v)); } lamps.u(q.lights.look ? 1 : 0); q.lights.look?.flat().forEach(v => lamps.f(v)); nl++; this.lamps[n] = q.lights; } }
      q.lamp = n;
    }
    const fields = ['prim', 'env', 'primf', 'place0', 'place1', 'lamp', 'eye', 'box', 'nodes', 'hide'], first = { prim: 0xffffffff, env: 0xffffffff, primf: 0, hide: [] };
    const change = (o, q) => {
      const base = o ?? first; let m = 0; const b = new Out();
      fields.forEach((k, x) => { if (q[k] !== undefined && !(Array.isArray(q[k]) ? same(q[k], base[k]) : q[k] === base[k])) m |= 1 << x; });
      b.u(m); if (m & 1) b.word(q.prim); if (m & 2) b.word(q.env); if (m & 4) b.u(q.primf); if (m & 8) q.place0.forEach(v => b.s(v)); if (m & 16) q.place1.forEach(v => b.s(v)); if (m & 32) b.u(q.lamp); if (m & 64) b.u(q.eye); if (m & 128) q.box.forEach((v, x) => b.s(v - (base.box?.[x] ?? 0))); if (m & 256) { b.u(q.nodes.length); q.nodes.forEach(n => b.u(n)); } if (m & 512) { b.u(q.hide.length / 2); q.hide.forEach(v => b.u(v)); } return m ? b.b : null;
    };
    const from = new Map(pairs.map(([o, q]) => [q, o]));
    for (const [k, v] of runs) { list.u(v.length * 4 + k); if (k === 2) for (const q of v) { list.u(q.style); list.s(q.mesh); list.s(q.tex[0]); list.s(q.tex[1]); list.b.push(...(change(null, q) ?? [0])); } } list.u(3);
    const edits = []; now.forEach((q, n) => { const o = from.get(q); if (o) { const b = change(o, q); if (b) edits.push([n, b]); } });
    list.u(edits.length); let last = -1; for (const [n, b] of edits) { list.u(n - last - 1); last = n; list.b.push(...b); }
    this.move(moves, now, fresh);
    const sky = new Out(); if (dots) this.cloud(sky, dots); else sky.u(0);
    this.draws = now; sweep(now, this.nodes);
    const gone = this.retire(), fog = []; if (f.fog) { const k = JSON.stringify(f.fog, (_, v) => (ArrayBuffer.isView(v) ? [...v] : v)); if (k !== this.fog) { this.fog = k; const o = new Out(); o.b.push(...f.fog.table, ...f.fog.vertex); o.f(f.fog.density); o.b.push(...f.fog.at); fog.push(...o.b); } }
    const all = Buffer.from([(f.gamma ? 1 : 0) | (gone ? 2 : 0) | (nd ? 4 : 0) | (fog.length ? 8 : 0), ...(gone ?? []), ...num(na), ...art.b, ...num(ns), ...shapes.b, ...(nd ? num(nd) : []), ...bends.b, ...fog, ...num(ny), ...styles.b, ...num(ne), ...eyes.b, ...num(nl), ...lamps.b, ...list.b, ...moves.b, ...sky.b]);
    const packet = deflateRawSync(all, this.past.length ? { dictionary: this.past, level: 9, memLevel: 9 } : { level: 9, memLevel: 9 });
    this.past = Buffer.concat([this.past, all]).subarray(-32768);
    for (const [k, v] of Object.entries({ art, shapes, styles, eyes, lamps, list, moves, sky })) this.sizes[k] = (this.sizes[k] ?? 0) + (v.b.length > 1 ? deflateRawSync(Buffer.from(v.b), { level: 9 }).length : 0);
    return packet;
  }
  // Four lists of numbers the client can forget, or nothing. Never anything in the picture being sent.
  retire() {
    const o = new Out(), B = this.budget; let any = false;
    KINDS.forEach((name, kind) => {
      const kept = this.kept[kind], most = kind === 0 ? B.texels : kind === 1 ? B.corners : Infinity, ids = []; let size = 0; for (const q of kept.values()) size += q.size;
      if (kept.size > B[name] || size > most) {
        // Clear some room, so this does not happen in every packet.
        let n = kept.size; for (const [i, q] of [...kept].sort((a, b) => a[1].used - b[1].used)) { if (q.used === this.clock || (n <= B[name] * 0.75 && size <= most * 0.75)) break; kept.delete(i); if (kind === 1) this.held.delete(i); this[name].delete(q.k); ids.push(i); n--; size -= q.size; }
      }
      ids.sort((a, b) => a - b); o.u(ids.length); let last = 0; for (const i of ids) { o.u(i - last); last = i; } any ||= ids.length > 0;
    });
    return any ? o.b : null;
  }
  move(o, now, fresh) {
    const put = new Map(fresh), jobs = new Map(), least = this.version > 1 ? this.near * 0.5 : 0;
    for (const q of now) if (q.nodes) q.nodes.forEach((n, i) => { if (put.has(n)) return; const j = jobs.get(n) ?? { n, want: q.want[i], at: [], least }; const had = least ? j.at.find(a => a.P === q.P && a.view === q.view) : null; if (had) had.b = around(had.b, q.bounds); else if (!j.at.some(a => a.P === q.P && a.view === q.view && a.b === q.bounds)) j.at.push({ b: q.bounds, P: q.P, view: q.view }); jobs.set(n, j); });
    let todo = [...jobs.values()].map(j => ({ ...j, goal: points(j, j.want) })).filter(j => wrong(j, this.nodes[j.n], this.limit) > this.limit); const moves = [], which = new Map();
    const shift = j => Math.max(0, Math.min(20, Math.floor(Math.log2(Math.max(1e-6, j.goal.near * this.limit / 600))) + 8));
    const fit = (j, general) => { const v = inverse(this.nodes[j.n]); if (!v) return null; const D = mul(v, j.want), k = shift(j), t = step(k), tr = D[0] + D[5] + D[10] + 1; if (!general) { if (tr < 0.5) return null; return { k, v: [(D[6] - D[9]) / tr, (D[8] - D[2]) / tr, (D[1] - D[4]) / tr].map(x => Math.round(x * TURN)).concat([D[12], D[13], D[14]].map(x => Math.round(x / t))) }; } return { k, v: [D[0] - 1, D[1], D[2], D[4], D[5] - 1, D[6], D[8], D[9], D[10] - 1].map(x => Math.round(x * GENERAL)).concat([D[12], D[13], D[14]].map(x => Math.round(x / t))) }; };
    while (todo.length && moves.length < 250) {
      const tries = []; const stride = Math.max(1, Math.floor(todo.length / 10));
      for (let i = 0; i < todo.length; i += stride) for (const g of [false, true]) { const m = fit(todo[i], g); if (!m || m.v.some(x => Math.abs(x) > 1e7)) continue; const D = motion(m), ok = todo.filter(j => wrong(j, times(this.nodes[j.n], D), this.limit) <= this.limit); if (ok.length) { tries.push([ok.length - (g ? 0.5 : 0), m, D, ok]); if (!g) break; } }
      if (!tries.length) { const j = todo.shift(); fresh.push([j.n, j.want]); continue; }
      const [, m, D, ok] = tries.sort((a, b) => b[0] - a[0])[0]; moves.push(m); for (const j of ok) { which.set(j.n, moves.length); this.nodes[j.n] = times(this.nodes[j.n], D); } const gone = new Set(ok); todo = todo.filter(j => !gone.has(j));
    }
    for (const j of todo) fresh.push([j.n, j.want]);
    o.u(fresh.length); for (const [n, m] of fresh) { o.u(n); const j = jobs.get(n) ?? { least, at: now.flatMap(q => (q.nodes?.includes(n) ? [{ b: q.bounds, P: q.P, view: q.view }] : [])) }; j.goal = points(j, m);
      // As coarse as the picture allows.
      let big = 0; for (let i = 0; i < 12; i++) if (i % 4 !== 3) big = Math.max(big, Math.abs(m[i])); const top = big ? Math.ceil(Math.log2(big)) : 0, far = this.version > 1 ? Math.ceil(Math.log2(Math.max(1e-9, Math.abs(m[12]), Math.abs(m[13]), Math.abs(m[14])))) - 36 : -Infinity, t0 = Math.floor(Math.log2(j.goal.near * this.limit / 600)); let k, v, M;
      for (let bits = 7; bits <= 20; bits++) { k = [top - bits, Math.max(Math.min(t0, t0 + 10 - bits), far)]; v = [0, 1, 2, 4, 5, 6, 8, 9, 10].map(i => Math.round(m[i] / 2 ** k[0])).concat([12, 13, 14].map(i => Math.round(m[i] / 2 ** k[1]))); M = place(k, v); if (bits > 9 && wrong(j, M, this.limit) <= this.limit) break; }
      k.forEach(x => o.s(x)); v.forEach(x => o.s(x)); this.nodes[n] = M; }
    o.u(moves.length); for (const m of moves) { o.u(m.k * 2 + (m.v.length > 6 ? 1 : 0)); m.v.forEach(v => o.s(v)); }
    if (moves.length) for (let i = 0; i < this.nodes.length; i++) o.b.push(which.get(i) ?? 0);
    this.sizes.moves_n = (this.sizes.moves_n ?? 0) + moves.length; this.sizes.fresh_n = (this.sizes.fresh_n ?? 0) + fresh.length;
  }
  cloud(o, want) {
    const c = this.clouds[0] ??= [], n = c.length / 3, m = want.length; let best = this.turn[0], pairs = [];
    const align = (t, far) => {
      const p = c.slice(); drift(p, t); const W = m + 1, L = new Uint16Array((n + 1) * W);
      const ok = (i, j) => p[i * 3 + 2] === want[j][2] && Math.abs(p[i * 3] - want[j][0]) < far && Math.abs(p[i * 3 + 1] - want[j][1]) < far;
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * W + j] = ok(i, j) ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
      const r = []; for (let i = 0, j = 0; i < n && j < m;) if (ok(i, j)) r.push([i++, j++]); else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) i++; else j++; return r;
    };
    if (n) for (const far of [14, 4, 1.6]) {
      pairs = align(best, far); if (pairs.length < 4) break; if (far < 2) break;
      // The turn and shift that fit best, leaving out the worst.
      for (let pass = 0; pass < 2; pass++) {
        let sx = 0, sy = 0, tx = 0, ty = 0; const k = pairs.length; for (const [i, j] of pairs) { sx += c[i * 3] - 160; sy += c[i * 3 + 1] - 120; tx += want[j][0] - 160; ty += want[j][1] - 120; } sx /= k; sy /= k; tx /= k; ty /= k;
        let a = 0, b = 0, q = 0; for (const [i, j] of pairs) { const u = c[i * 3] - 160 - sx, v = c[i * 3 + 1] - 120 - sy, x = want[j][0] - 160 - tx, y = want[j][1] - 120 - ty; a += u * x + v * y; b += u * y - v * x; q += u * u + v * v; }
        a = a / q; b = b / q; best = [Math.round((a - 1) * 65536), Math.round(b * 65536), Math.round((tx - a * sx + b * sy) * 64), Math.round((ty - b * sx - a * sy) * 64)];
        const p = c.slice(); drift(p, best); const e = pairs.map(([i, j]) => Math.hypot(p[i * 3] - want[j][0], p[i * 3 + 1] - want[j][1])), cut = [...e].sort((x, y) => x - y)[Math.floor(e.length * 0.7)] * 1.5 + 0.3; const kept = pairs.filter((_, i) => e[i] <= cut); if (kept.length > 3) pairs = kept;
      }
    }
    if (pairs.length < 4) { pairs = []; best = [0, 0, 0, 0]; }
    this.turn[0] = best; drift(c, best); o.u(1); best.forEach(v => o.s(v));
    const ops = []; let i = 0, j = 0, run = 0; const keep = [];
    for (const [a, b] of [...pairs, [n, m]]) { if (a > i || b > j || a === n) { ops.push([run, a - i, want.slice(j, b)]); run = 0; } keep.push(...want.slice(j, b).flat()); if (a < n) { keep.push(c[a * 3], c[a * 3 + 1], c[a * 3 + 2]); run++; } i = a + 1; j = b + 1; }
    o.u(ops.length); for (const [q, cut, add] of ops) { o.u(q); o.u(cut); o.u(add.length); for (const [x, y, k] of add) { o.u(x * 4); o.u(y * 4); o.u(k); } }
    this.clouds[0] = keep;
  }
}
const num = v => { const o = new Out(); o.u(v); return o.b; };
function box(m) { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < m.n; i++) for (let c = 0; c < 3; c++) { const v = m.v[i * 7 + c]; lo[c] = Math.min(lo[c], v); hi[c] = Math.max(hi[c], v); } m.bounds = [lo, hi]; }
// One box around two, for version 2, where a single matrix can carry a hundred meshes.
const around = ([a, b], [c, d]) => [a.map((v, i) => Math.min(v, c[i])), b.map((v, i) => Math.max(v, d[i]))];
// Where the corners of everything a matrix carries land on screen.
function points(j, M) {
  const at = new Float64Array(j.at.length * 40); let near = 1e9, k5 = 0; for (const { b: [lo, hi], P, view } of j.at) { const m = mul(M, P); for (let k = 0; k < 8; k++) { const x = k & 1 ? hi[0] : lo[0], y = k & 2 ? hi[1] : lo[1], z = k & 4 ? hi[2] : lo[2], w = x * m[3] + y * m[7] + z * m[11] + m[15], u = x * m[0] + y * m[4] + z * m[8] + m[12], v = x * m[1] + y * m[5] + z * m[9] + m[13]; at[k5] = u; at[k5 + 1] = v; at[k5 + 2] = w; at[k5 + 3] = view[0]; at[k5 + 4] = view[1]; k5 += 5; if (w > 0) near = Math.min(near, w); } } return { at, near: near === 1e9 ? j.least || 1 : Math.max(near, j.least || 1e-3) };
}
function sides(u, v, z) { const w = z * 1.1; return (u > w) | ((u < -w) << 1) | ((v > w) << 2) | ((v < -w) << 3) | ((w <= 0) << 4); }
// How far off a matrix would put things, in pixels. Gives up as soon as that is more than most.
function wrong(j, M, most = Infinity) {
  const a = j.goal.at; let worst = 0, all = 31, i = 0; const near = j.least ? j.goal.near : Math.max(1e-3, Math.min(10, j.goal.near));
  for (const { b: [lo, hi], P, view } of j.at) {
    const m = mul(M, P), X = view[0], Y = view[1];
    for (let k = 0; k < 8; k++, i += 5) {
      const x = k & 1 ? hi[0] : lo[0], y = k & 2 ? hi[1] : lo[1], z = k & 4 ? hi[2] : lo[2], w = x * m[3] + y * m[7] + z * m[11] + m[15], u = x * m[0] + y * m[4] + z * m[8] + m[12], v = x * m[1] + y * m[5] + z * m[9] + m[13];
      all &= sides(a[i], a[i + 1], a[i + 2]) & sides(u, v, w); const p = Math.max(near, a[i + 2]), q = Math.max(near, w);
      if (a[i + 2] < near && w < near) { const d = Math.hypot(a[i] - u, a[i + 1] - v, a[i + 2] - w) / near * 20; worst = Math.max(worst, Math.min(d, 1e9) * 0.1); }
      else { worst = Math.max(worst, Math.hypot((a[i] / p - u / q) * X, (a[i + 1] / p - v / q) * Y)); if (j.least) worst = Math.max(worst, Math.abs(q / p - 1) * 1000); }
      if (!all && !(worst <= most)) return 1e9;
    }
  }
  return all ? 0 : Number.isFinite(worst) ? worst : 1e9;
}
// Lamps that shine the same way add up to one.
function lit(L, sphere) { const c = v => [(v >>> 16) & 255, (v >>> 8) & 255, v & 255], by = new Map(); for (const l of L.list) if (l && l.rgb) { const k = l.d.join(), o = by.get(k); if (o) c(l.rgb).forEach((v, i) => { o.c[i] += v; }); else by.set(k, { d: l.d, c: c(l.rgb) }); } return { ambient: c(L.ambient), list: [...by.values()], look: sphere ? L.look : null }; }
const near = (a, b) => a && a.list.length === b.list.length && same(a.ambient, b.ambient) && JSON.stringify(a.look) === JSON.stringify(b.look) && a.list.every((l, i) => same(l.c, b.list[i].c) && l.d.every((v, k) => Math.abs(v - b.list[i].d[k]) < 2));
function shape(o, m, version) { o.u(m.n); for (let c = 0; c < 5; c++) for (let i = 0, last = 0; i < m.n; i++) { o.s(m.v[i * 7 + c] - last); last = m.v[i * 7 + c]; } for (let c = 24; c >= 0; c -= 8) for (let i = 0; i < m.n; i++) o.b.push((m.v[i * 7 + 5] >>> c) & 255); const many = m.v.some((v, i) => i % 7 === 6 && v); o.u(many ? 1 : 0); if (many) for (let i = 0; i < m.n; i++) o.b.push(m.v[i * 7 + 6]); if (version > 1) { o.u(m.spec ? 1 : 0); if (m.spec) for (let c = 24; c >= 0; c -= 8) for (let i = 0; i < m.n; i++) o.b.push((m.spec[i] >>> c) & 255); } o.u(m.tris.length / 3); let last = 0; for (const t of m.tris) { o.s(t - last); last = t; } }
// What changed in a mesh the client has. Places are guessed from the last step, so steady movement costs little.
function edit(o, i, had, m) {
  const moved = m.v.some((v, k) => k % 7 < 3 && v !== had.v[k]), tint = m.v.some((v, k) => k % 7 === 5 && v !== had.v[k]), second = !!m.spec && (!had.spec || m.spec.some((v, k) => v !== had.spec[k])), what = (moved ? 1 : 0) | (tint ? 2 : 0) | (second ? 4 : 0); had.rev = m.rev; if (!what) return 0; o.u(i); o.u(what);
  if (moved) { const old = had.before ?? had.v; for (let c = 0; c < 3; c++) for (let k = c; k < m.v.length; k += 7) o.s(m.v[k] - 2 * had.v[k] + old[k]); had.before = had.v; }
  if (tint) for (let c = 24; c >= 0; c -= 8) for (let k = 5; k < m.v.length; k += 7) o.b.push(((m.v[k] >>> c) - (had.v[k] >>> c)) & 255);
  if (second) for (let c = 24; c >= 0; c -= 8) for (let k = 0; k < m.n; k++) o.b.push(((m.spec[k] >>> c) - ((had.spec?.[k] ?? 0) >>> c)) & 255);
  had.v = m.v; had.spec = m.spec; return 1;
}
// Many games pack artwork as up to 256 squares of four pixels. Finding those again is far smaller than the pixels.
function blocks(t) {
  if (t.w & 1 || t.h & 1 || t.w * t.h < 256) return null; const px = new Uint32Array(t.px.buffer, t.px.byteOffset, t.w * t.h), seen = new Map(), at = new Uint8Array((t.w * t.h) >> 2); let n = 0;
  for (let y = 0; y < t.h; y += 2) for (let x = 0; x < t.w; x += 2) { const i = y * t.w + x, k = px[i] + ',' + px[i + 1] + ',' + px[i + t.w] + ',' + px[i + t.w + 1]; let q = seen.get(k); if (q === undefined) { if (seen.size === 256) return null; seen.set(k, q = [seen.size, i]); } at[n++] = q[0]; }
  const book = [...seen.values()].map(v => v[1]), o = new Uint8Array(book.length * 16); book.forEach((i, q) => { [i, i + 1, i + t.w, i + t.w + 1].forEach((p, k) => { for (let c = 0; c < 4; c++) o[(c * 4 + k) * book.length + q] = t.px[p * 4 + c]; }); }); return { n: book.length, book: o, at };
}
function picture(o, t, version) {
  const W = ['edge', 'repeat', 'mirror'], pal = new Map(), idx = [], n = t.w * t.h; for (let i = 0; i < n && pal.size <= 256; i++) { const k = (t.px[i * 4] << 24) | (t.px[i * 4 + 1] << 16) | (t.px[i * 4 + 2] << 8) | t.px[i * 4 + 3]; if (!pal.has(k)) pal.set(k, pal.size); idx.push(pal.get(k)); }
  const small = pal.size <= 16, mid = pal.size <= 256 && pal.size * 4 < n, sq = version > 1 && !small ? blocks(t) : null; if (sq && sq.n * 16 + n / 4 < (mid ? pal.size * 4 + n : n * 4)) { o.u(t.w); o.u(t.h); o.u(W.indexOf(t.wx) + 3 * W.indexOf(t.wy)); o.u(3); o.u(sq.n - 1); for (const v of sq.book) o.b.push(v); for (const v of sq.at) o.b.push(v); return; } o.u(t.w); o.u(t.h); o.u(W.indexOf(t.wx) + 3 * W.indexOf(t.wy)); o.u(small ? 0 : mid ? 1 : 2);
  if (small || mid) { const keys = [...pal.keys()].sort((a, b) => (a >>> 0) - (b >>> 0)), rank = new Map(keys.map((k, i) => [pal.get(k), i])); o.u(keys.length - 1); keys.forEach(k => o.word(k)); const q = idx.map(i => rank.get(i)); if (small) for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x += 2) o.b.push((q[y * t.w + x] << 4) | (x + 1 < t.w ? q[y * t.w + x + 1] : 0)); else for (const v of q) o.b.push(v); return; }
  for (let c = 0; c < 4; c++) for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) { const i = (y * t.w + x) * 4 + c, L = x ? t.px[i - 4] : 0, U = y ? t.px[i - t.w * 4] : 0; o.b.push((t.px[i] - (x && y ? (L + U) >> 1 : L + U)) & 255); }
}
