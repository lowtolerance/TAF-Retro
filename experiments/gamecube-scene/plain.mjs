// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Turns the plain scenes of ../n64-scene/reader.mjs and ../dreamcast-scene/reader.mjs into SCENE3 ones, for encoder.mjs here.
// Those were made for SCENE1 and SCENE2. Everything they can say has a place in SCENE3, so nothing in the format changes for them,
// but for what a client announces as SORT1, GAMMA1, FOG1 and KEEP1.
import { NORMAL, COLOR, NODES, COORDS } from './scene.mjs';
const W = 640, H = 480, WRAP = { edge: 0, repeat: 1, mirror: 2 }, SAME = 228;
const rgba = c => [c >>> 24, c >>> 16 & 255, c >>> 8 & 255, c & 255], clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---- Shading: up to two rounds of (a - b) * c + d become steps of d + a + (b - a) * c.
// A step can read one picture and one constant for color and one for alpha. What does not fit waits in a register.
const KONST = { flat: 0, env: 1, mixf: 2 }, last = 0, spare = 1;
export function compile(stages, tex, more = []) {
  const ops = [], has = n => tex[n] !== undefined && tex[n] !== null, name = (v, alpha) => {
    let t = v; if (/^tex/.test(t) && !has(+t[3])) t = 'one'; if (t === 'lod') t = 'zero'; if (t === 'noise') t = 'half'; if (alpha) t = t.replace(/\.a$/, '');
    return t === 'half' && alpha ? 'zero' : t;
  };
  // One or two sums for a channel. X is what the first of two leaves behind.
  const sums = ([a, b, c, d]) => {
    if (c === 'zero' || a === b) return [{ a: 'zero', b: 'zero', c: 'zero', d }];
    if (d === b) return [{ a: b, b: a, c, d: 'zero' }]; if (b === 'zero') return [c === 'one' ? { a, b: 'zero', c: 'zero', d } : { a: 'zero', b: a, c, d }];
    if (a === 'zero') return [c === 'one' ? { a: b, b: 'zero', c: 'zero', d, op: 1 } : { a: 'zero', b, c, d, op: 1 }]; if (c === 'one' && d === 'zero') return [{ a: b, b: 'zero', c: 'zero', d: a, op: 1 }];
    return [{ a: 'zero', b: a, c, d, free: 1 }, { a: 'zero', b, c, d: 'X', op: 1 }];
  };
  for (const s of stages) {
    const q = [sums(s.slice(0, 4).map(v => name(v, false))), sums(s.slice(4).map(v => name(v, true)))], n = Math.max(q[0].length, q[1].length);
    for (const l of q) if (l.length < n) l.push({ a: 'zero', b: 'zero', c: 'zero', d: 'X' });
    for (let i = 0; i < n; i++) ops.push({ rgb: q[0][i], a: q[1][i], to: i < n - 1 ? spare : last, channel: 0 });
  }
  ops.push(...more);
  const terms = (o, part) => ['a', 'b', 'c', 'd'].map(k => o[part][k]), base = t => t.replace(/\.a$/, '');
  // Constants a part of a step asks for. Full is free for color and a constant for alpha.
  const wants = (o, part) => [...new Set(terms(o, part).filter(t => base(t) in KONST || (part === 'a' && t === 'one')))];
  const kept = new Map(), slots = [3, 2];
  for (;;) { const votes = {}; for (const o of ops) for (const p of ['rgb', 'a']) { const w = wants(o, p).filter(t => !kept.has(base(t))); if (w.length > 1) for (const t of w) if (t !== 'one') votes[base(t)] = (votes[base(t)] ?? 0) + 1; } const [top] = Object.entries(votes).sort((a, b) => b[1] - a[1]); if (!top || !slots.length) break; kept.set(top[0], slots.shift()); }
  const out = [], loaded = new Map(), rough = [];
  const maps = o => [...new Set([...terms(o, 'rgb'), ...terms(o, 'a')].map(base).filter(t => /^tex/.test(t)))];
  for (const o of ops) {
    const need = maps(o).filter(t => !loaded.has(t));
    // Two pictures in one step: read one ahead. The spare register will do if this step is the last to need it.
    while (need.length > 1) { const t = need.pop(); let r = slots.shift(); if (r === undefined) { r = spare; rough.push('pictures'); } loaded.set(t, r); out.push(step({ rgb: { a: 'zero', b: 'zero', c: 'zero', d: t }, a: { a: 'zero', b: 'zero', c: 'zero', d: t }, to: r, channel: 0 }, new Map())); }
    out.push(step(o, loaded));
  }
  function step(o, loaded) {
    let map = -1, kc = 0, ka = 0; const col = t => {
      const b = base(t), A = b !== t; if (b === 'last') return last * 2 + A; if (b === 'X') return spare * 2; if (kept.has(b)) return kept.get(b) * 2 + A; if (loaded.has(b)) return loaded.get(b) * 2 + A;
      if (/^tex/.test(b)) { map = +b[3]; return 8 + A; } if (b === 'shade') return 10 + A; if (b === 'one') return 12; if (b === 'half') return 13; if (b === 'zero') return 15; kc = (A ? 28 : 12) + (KONST[b] ?? 3); return 14;
    }, alp = t => { if (t === 'last') return last; if (t === 'X') return spare; if (kept.has(t)) return kept.get(t); if (loaded.has(t)) return loaded.get(t); if (/^tex/.test(t)) { map = +t[3]; return 4; } if (t === 'shade') return 5; if (t === 'zero') return 7; ka = t === 'one' ? 0 : 28 + (KONST[t] ?? 3); return 6; };
    const c = terms(o, 'rgb').map(col), a = terms(o, 'a').map(alp), math = q => [0, q.op ?? 0, q.free ? 0 : 1, 0, o.to];
    return [...c, ...a, ...math(o.rgb), ...math(o.a), kc, ka, map, Math.max(0, map), o.channel, SAME, SAME];
  }
  if (!rough.length) return { steps: out, kept, rough };
  // Too much for that. Keep nothing, and read whatever a step lacks just before it.
  out.length = rough.length = 0; kept.clear();
  for (const o of ops) {
    const extra = new Set(maps(o).slice(1)), here = new Map(), free = [3, 2, ...(terms(o, 'rgb').includes('X') || terms(o, 'a').includes('X') ? [] : [spare])];
    for (const p of ['rgb', 'a']) for (;;) { const w = wants(o, p).filter(t => !extra.has(base(t))), t = w.find(t => t !== 'one'); if (w.length < 2 || !t) break; extra.add(base(t)); }
    for (const t of extra) { const r = free.shift(); if (r === undefined) { rough.push('terms'); break; } out.push(step({ rgb: { a: 'zero', b: 'zero', c: 'zero', d: t }, a: { a: 'zero', b: 'zero', c: 'zero', d: t }, to: r, channel: 0 }, new Map())); here.set(t, r); }
    out.push(step(o, here));
  }
  return { steps: out.slice(-16), kept, rough };
}

// ---- Fog from a table of 128 pairs, as one of the curves SCENE3 knows. Returns null if there is none to see.
const CURVE = { 2: e => e, 4: e => 1 - 2 ** (-8 * e), 5: e => 1 - 2 ** (-8 * e * e), 6: e => 2 ** (-8 * (1 - e)), 7: e => 2 ** (-8 * (1 - e) ** 2) };
const BACK = { 2: f => f, 4: f => -Math.log2(1 - f) / 8, 5: f => Math.sqrt(-Math.log2(1 - f) / 8), 6: f => 1 + Math.log2(f) / 8, 7: f => 1 - Math.sqrt(-Math.log2(f) / 8) };
export function curve(at, density, K) {
  const q = [], read = z => { z = z >= 1 ? Math.min(z, 255.9999) : 1; const e = Math.floor(Math.log2(z)), m = z * 2 ** (4 - e) - 16, n = Math.floor(m), i = Math.min(n + e * 16, 127); return (at[128 + i] + (at[i] - at[128 + i]) * (m - n)) / 255; };
  const far = Math.max(density, K * 2); for (let i = 0; i <= 200; i++) { const w = K * (far / K) ** (i / 200); q.push([w, read(density / w)]); }
  const top = Math.max(...q.map(v => v[1])), low = Math.min(...q.map(v => v[1])); if (top < 1 / 255) return null; if (top - low < 1 / 255) return { kind: 2, flat: 1, a: 0, b: 0, c: -top, off: 0 };
  let best = null; for (const kind of [2, 4, 5, 6, 7]) for (const flat of [0, 1]) {
    const x = w => (flat ? 1 - K / w : w / K), p = q.filter(([, f]) => f > 0.02 && f < 0.98).map(([w, f]) => [x(w), BACK[kind](f)]); if (p.length < 2) continue;
    const mx = p.reduce((s, v) => s + v[0], 0) / p.length, my = p.reduce((s, v) => s + v[1], 0) / p.length, a = p.reduce((s, v) => s + (v[0] - mx) * (v[1] - my), 0) / (p.reduce((s, v) => s + (v[0] - mx) ** 2, 0) || 1), c = a * mx - my;
    const off = Math.max(...q.map(([w, f]) => Math.abs(CURVE[kind](clamp(a * x(w) - c, 0, 1)) - f))); if (!best || off < best.off - 1e-4) best = { kind, flat, a, b: flat ? 0 : 1, c, off };
  }
  return best;
}

export class Plain {
  constructor() { this.models = new WeakMap(); this.looks = new Map(); this.eyes = new Map(); this.fogs = new Map(); this.skipped = new Map(); this.quads = new Map(); this.dots = []; }
  miss(k) { this.skipped.set(k, (this.skipped.get(k) ?? 0) + 1); }
  // f.fog, near: the Dreamcast reader's. f.width: the N64's, whose pictures are 320 or 640 wide.
  frame(f) {
    const inverse = 'near' in f, big = inverse || f.width > 480 ? 1 : 2, draws = []; let back = 255;
    const K = inverse ? 2 ** (Math.floor(Math.log2(Math.max(f.near * 0.98, 1e-9)) * 8) / 8) : 1, pixel = d => d.rect && !d.uv && d.rect[2] - d.rect[0] === 1 && d.rect[3] - d.rect[1] === 1 && d.s.how === 'solid';
    // A game that does not start by wiping the screen draws over its last picture, to leave trails.
    const first = f.draws.find(d => !d.clear), keep = !inverse && !!first && !(first.rect && !first.uv && first.s.how === 'solid' && first.rect[0] <= 8 && first.rect[1] <= 8 && first.rect[2] >= W / big - 9 && first.rect[3] >= H / big - 9);
    let sky = 0; for (let i = 0; i < f.draws.length; i++) {
      const d = f.draws[i];
      if (d.clear) { if (draws.length) draws.push(this.sheet([0, 0, W, H], 1, big)); continue; } // a picture starts with nothing in front
      if (pixel(d)) { let n = i; while (n < f.draws.length && pixel(f.draws[n])) n++; if (n - i > 15) { draws.push(this.stars(f.draws.slice(i, n), big, sky++)); i = n - 1; continue; } }
      if (!draws.length && d.rect && !d.uv && this.covers(d, f, big)) { back = (d.prim | 255) >>> 0; continue; }
      const q = this.draw(d, f, inverse, big, K); if (q) draws.push(q);
    }
    return { tick: f.tick, back, draws, gamma: f.gamma ? 200 : 100, keep, sorted: true, limit: 0.35 * big, grain: 2400 }; // a third of one of the game's own pixels
  }
  covers(d, f, k) { const s = d.s.stages, [a, b, c, e] = s[0], top = 470 / k; return s.length === 1 && (c === 'zero' || a === b) && e === 'flat' && (d.s.how ?? 'solid') === 'solid' && !d.s.cut && !d.s.fog && [d.rect, d.scissor].every(r => r[0] <= 0 && r[1] <= 1 && r[2] >= W / k - 1 && r[3] >= top); }
  cell(k, make) { let v = this.quads.get(k); if (!v) { if (this.quads.size > 20000) this.quads.clear(); this.quads.set(k, v = make()); } return v; }
  // Something flat on the screen, a unit square until its matrix stretches it. Depth runs from 0 to 1.
  flat(depth) { return this.eye('flat ' + depth, () => ({ P: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, depth - 1, 1], view: [W / 2, H / 2, W / 2, H / 2, 1, 1], weigh: [W * 1.5, H * 1.5] })); } // weigh: edges have to fall on the right pixel
  eye(k, make) { let v = this.eyes.get(k); if (!v) { if (this.eyes.size > 4000) this.eyes.clear(); this.eyes.set(k, v = make()); } return v; }
  spot([x0, y0, x1, y1]) { return this.cell('m' + [x0, y0, x1, y1], () => [(x1 - x0) / (W / 2), 0, 0, 0, 0, (y1 - y0) / (H / 2), 0, 0, 0, 0, 1, 0, x0 / (W / 2) - 1, y0 / (H / 2) - 1, 0, 1]); }
  sheet(box, depth) { return { style: this.look({ steps: compile([['zero', 'zero', 'zero', 'zero', 'zero', 'zero', 'zero', 'zero']], []).steps, art: [], paths: [], light: [null, null], cut: null, blend: [0, 1, 0], write: [0, 0], alpha: -1, depth: [7, 1], cull: 0, fog: null, box: [0, 0, W, H] }), mesh: SQUARE, art: [], colors: [], eye: this.flat(depth), mats: [this.spot(box)], lamps: [], paths: [], hide: [] }; }
  look(o) { return JSON.stringify(o); }

  draw(d, f, inverse, big, K) {
    const s = d.s, art = s.tex.map((t, n) => (t === null || t === undefined ? null : d.art[n])), more = [], light = [null, null], shade = n => ({ a: 'zero', b: 'zero', c: 'zero', d: n }), keep = { rgb: shade('last'), a: shade('last'), to: last, channel: 0 }; let fog = null, fixed = d.fog, stages = s.stages;
    if (d.rect) stages = stages.map(l => l.map(v => (v.startsWith('shade') ? 'one' : v)));
    // With distance fog on, a corner's alpha is how much fog it gets. SCENE3 works that out from depth, so the corner has none.
    if (s.fogz && d.fogz) stages = stages.map(l => l.map((v, i) => (v === 'shade.a' || (i > 3 && v === 'shade') ? 'one' : v)));
    const second = s.second && !!d.mesh?.spec; // a model without second colors adds nothing
    if (second) more.push({ ...keep, rgb: { a: 'shade', b: 'zero', c: 'zero', d: 'last' }, channel: 1 });
    if (s.second) stages = stages.slice(0, 1);
    const color = s.fog === 'vertex' ? word(f.fog.vertex) : s.fog === 'table' ? word(f.fog.table) : fixed;
    if (s.fog === 'vertex') { if (second) more.push({ ...keep, rgb: { a: 'last', b: 'haze', c: 'shade.a', d: 'zero' }, channel: 1 }); }
    else if (s.fog === 'table') {
      const k = [K, f.fog.density, f.fog.at].join(); if (!this.fogs.has(k)) { if (this.fogs.size > 200) this.fogs.clear(); this.fogs.set(k, curve(f.fog.at, f.fog.density, K)); }
      const c = this.fogs.get(k); if (c) { if (c.off > 0.03) this.miss('fog, roughly'); fog = [c.kind, c.flat, c.a, c.b, c.c, ...rgba(color).slice(0, 3)]; }
    } else if (s.fog === 'fixed') fog = [2, 1, 0, 0, -(fixed & 255) / 255, ...rgba(color).slice(0, 3)];
    else if (s.fog === 'shade') { if (s.fogz && d.fogz && !d.rect) { const [m, o] = d.fogz; fog = [3, 1, ROOM * m / 255, 0, (NEAREST * m - o) / 255, ...rgba(color).slice(0, 3)]; } else if (!d.rect) more.push({ ...keep, rgb: { a: 'last', b: 'haze', c: 'shade.a', d: 'zero' } }); else fog = [2, 1, 0, 0, -1, ...rgba(color).slice(0, 3)]; }
    const code = this.cell('c' + JSON.stringify([stages, art.map(t => !!t), more]), () => compile(stages, art.map(t => t || null), more)); for (const r of code.rough) this.miss(r + ' in one step');
    const colors = new Array(32).fill(0), put = (at, c) => rgba(c).forEach((v, i) => { colors[at + i] = v; }), prim = d.prim, env = d.env, mix = Math.round(d.primf * 255), by = { flat: prim, env, mixf: (mix * 0x01010101) >>> 0 };
    put(16, prim); put(20, env); put(24, by.mixf); put(28, color || 0); for (const [n, r] of code.kept) put(r * 4, by[n]);
    const seen = JSON.stringify(stages); if (!/flat/.test(seen)) colors.fill(0, 16, 20); if (!/env/.test(seen)) colors.fill(0, 20, 24); if (!/mixf/.test(seen)) colors.fill(0, 24, 28); if (!more.some(o => o.rgb.b === 'haze')) colors.fill(0, 28, 32);
    // Lamps shine from so far away that only their direction counts.
    const lamps = []; if (d.lights && s.lit) { const L = this.shine(d.lights), mask = (1 << L.list.length) - 1; light[0] = [[1, 1, 0, 2, 0, mask], [1, 0, 0, 0, 0, 0]]; colors.push(...L.ambient, 255); lamps.push(...L.list); }
    while (colors.length && !colors.at(-1)) colors.pop();
    // Coordinates in texels. A picture is blended between the middles of texels, and the consoles' zero is the middle of the first.
    const paths = [], kinds = [], half = !inverse && s.smooth ? 0.5 : 0; let mesh, eye, mats, hide = d.hide ?? [], box = d.scissor.map((v, i) => clamp(Math.floor(v * big + 0.5), 0, i & 1 ? H : W));
    const places = [0, 1].map(n => d.place?.[n] ?? null), top = art[1] ? 2 : art[0] ? 1 : 0;
    if (d.rect) {
      const edge = d.rect.map(v => Math.ceil(v * big - 0.5)); if (edge[2] <= edge[0] || edge[3] <= edge[1]) return null; const e = d.rect, at = edge.map(v => v / big);
      for (let n = 0; n < top; n++) { const p = places[n] ?? [1, 1, 0, 0], u = d.uv ?? [0, 0, 0, 0, 0, 0], row = j => { const x = u[2 + j] * p[j], y = u[4 + j] * p[j], lift = s.smooth ? 0.5 : 0.5 * Math.min(1, Math.abs(x) + Math.abs(y)); return [x * (at[2] - at[0]), y * (at[3] - at[1]), 0, u[j] * p[j] + p[2 + j] + x * (at[0] - e[0] - 0.5) + y * (at[1] - e[1] - 0.5) + lift]; }, m = [...row(0), ...row(1), 0, 0, 0, 1]; paths.push(this.cell('p' + m, () => m)); kinds.push([0, 0]); }
      const z = (s.test || s.write) && s.flatz != null ? clamp((s.flatz * 2 - 1 + NEAREST) / ROOM, 0, 1) : 0; mesh = SQUARE; eye = this.flat(z); mats = [this.spot(edge)];
    } else {
      mesh = this.model(d.mesh, !!s.lit || !!s.sphere, !!s.flat, !!s.lit); mats = d.mats;
      for (let n = 0; n < top; n++) {
        const p = places[n] ?? [1, 1, 0, 0], a = d.scale[0] * p[0], b = d.scale[1] * p[1]; let m;
        if (s.sphere) { const M = d.mats[0], r = d.lights?.look ?? [[1, 0, 0], [0, 1, 0]], g = (s.sphere === 2 ? 0.75 : 1) * 16384, way = v => { const t = [0, 1, 2].map(i => M[i * 4] * v[0] + M[i * 4 + 1] * v[1] + M[i * 4 + 2] * v[2]), l = Math.hypot(...t) || 1; return t.map(x => x / l); }; if (s.sphere === 2) this.miss('reflections, roughly'); const fine = v => Math.round(v * 64) / 64; m = [...way(r[0]).map(v => fine(v * g * a)), 16384 * a + p[2] + half, ...way(r[1]).map(v => fine(v * g * b)), 16384 * b + p[3] + half, 0, 0, 0, 1]; kinds.push([1, 0]); }
        else { m = [a, 0, p[2] + half, 0, 0, b, p[3] + half, 0, 0, 0, 1, 0]; kinds.push([4, 0]); }
        paths.push(this.cell('p' + m, () => m));
      }
      eye = inverse ? this.near(d, K, s.sort || s.dst !== 0) : this.far(d, big, s, top);
    }
    const solidly = v => (inverse && s.cut ? { 4: 1, 5: 0 }[v] ?? v : v), blend = inverse ? [solidly(s.src), solidly(s.dst), 0] : s.how === 'mix' || s.cut === 'noise' ? [4, 5, 0] : s.how === 'add' ? [4, 1, 0] : [1, 0, 0], least = { half: 128, trace: 16, noise: 1, level: Math.max(1, s.level) }[s.cut];
    const depth = inverse ? [[0, 4, 2, 6, 1, 5, 3, 7][s.cmp], +!!s.write] : [s.test ? 3 : 7, +!!s.write], solid = inverse && s.cut && blend[0] === 1 ? 255 : -1;
    // Artwork that repeats but is used once stops at its edge, or the far side would show there.
    const reach = (t, n, j) => { const kind = WRAP[j ? t.wy : t.wx]; if (!kind || d.rect || s.sphere || kind === 2) return kind; const b = mesh.reach, p = places[n] ?? [1, 1, 0, 0], k = d.scale[j] * p[j], v = [b[j] * k + p[2 + j], b[2 + j] * k + p[2 + j]]; return Math.min(...v) >= -0.01 && Math.max(...v) <= (j ? t.h : t.w) + 0.01 ? 0 : kind; };
    const key = [code.steps, art.slice(0, top).map((t, n) => t && [reach(t, n, 0), reach(t, n, 1), +!!s.smooth, +!!s.smooth, 0, 0]), kinds, light, least === undefined || (inverse && !s.level) ? null : [6, least, 7, 0, 0], blend, solid, depth, d.rect ? 0 : s.cull, fog, box];
    const o = { steps: key[0], art: key[1], paths: key[2], light: key[3], cut: key[4], blend: key[5], write: [1, 1], alpha: key[6], depth: key[7], cull: key[8], fog: key[9], box: key[10] }; if (s.sort) o.sort = 1;
    return { style: this.look(o), mesh, art: art.slice(0, top), colors, eye, mats, lamps, paths, hide };
  }
  // 1/distance as depth, the way a Dreamcast counts. Nothing nearer than the eye's own limit is drawn, and K is the same for a whole picture.
  // See-through layers that share a surface may come from models that moved apart by a hair, so they get a little slack.
  near(d, K, slack) { const n = d.view[4], k = 'near ' + [n, K, slack, d.P, d.view]; return this.eye(k, () => { const P = [...d.P]; P[2] = P[6] = P[10] = 0; P[14] = -n; return { P, view: [d.view[0], -d.view[1], d.view[2], d.view[3], K / n * (slack ? 1 + 1e-5 : 1), 1] }; }); }
  // The console does not cut at the near plane, so depth leaves room in front of it, and a little behind the far one.
  far(d, big, s, top) {
    const pin = s.flatz ?? null, decal = s.zmode === 3, ghost = top && (s.cut || s.how === 'mix' || s.how === 'add') ? big / 2 : 0, k = [d.P, d.view, big, pin, decal, ghost].join('/'); // ghost: the console reads artwork half a pixel over, which shows where the artwork has the edge
    return this.eye(k, () => { const P = [...d.P]; for (let r = 0; r < 16; r += 4) P[r + 2] = ((pin === null ? P[r + 2] : P[r + 3] * (pin * 2 - 1)) + P[r + 3] * (NEAREST - ROOM)) / ROOM; const [sx, sy, cx, cy] = d.view; return { P, view: [sx * big, -sy * big, cx * big + ghost, cy * big + ghost, 1, decal ? 1 - 1.2e-5 : 1] }; });
  }
  shine(L) {
    const c = v => rgba((v << 8 | 255) >>> 0).slice(0, 3), by = new Map(); for (const l of L.list) if (l && l.rgb) { const k = l.d.join(), o = by.get(k); if (o) c(l.rgb).forEach((v, i) => { o.c[i] += v; }); else by.set(k, { d: l.d, c: c(l.rgb) }); }
    // Lamps in one place become one. What goes past full brightness needs another there.
    for (const [k, l] of [...by]) for (let n = 0; l.c.some(v => v > 255); n++) { by.set(k + '/' + n, { d: l.d, c: l.c.map(v => Math.min(255, v)) }); l.c = l.c.map(v => Math.max(0, v - 255)); }
    return { ambient: c(L.ambient), list: [...by.values()].slice(0, 8).map(l => { const n = Math.hypot(...l.d) || 1, m = [...l.c, 255, 1, 0, 0, 1, 0, 0, ...l.d.map(v => v / n * 1e7), 0, 0, 1]; return this.cell('l' + m, () => m); }) };
  }
  // Corners in SCENE3's layout. Faces of one color get corners of their own. Shapes that bend keep their number.
  model(m, turned, flat, lit) {
    let kinds = this.models.get(m); if (!kinds) this.models.set(m, kinds = {}); const k = +turned + 2 * +flat + 4 * +lit, old = kinds[k]; if (old && old.rev === m.rev) return old;
    const from = flat ? m.tris : null, n = from ? from.length : m.n, at = i => (from ? from[i] : i), tint = i => (from ? from[i - i % 3] : i), q = old ?? { id: 'm' + m.id + '/' + k, n, has: NODES * 0, exp: 0, uvexp: [0], tris: from ? Uint32Array.from({ length: n }, (_, i) => i) : m.tris, normal: null, node: null, colors: [null, null], coords: [] };
    const o = old ? { ...old, colors: [null, null], bounds: null } : q; o.rev = m.rev; o.pos = new Int32Array(n * 3); const uv = new Int32Array(n * 2); let plain = true, many = false;
    for (let i = 0; i < n; i++) { const a = at(i) * 7; for (let c = 0; c < 3; c++) o.pos[i * 3 + c] = m.v[a + c]; uv[i * 2] = m.v[a + 3]; uv[i * 2 + 1] = m.v[a + 4]; if (m.v[a + 6]) many = true; if (m.v[tint(i) * 7 + 5] !== -1) plain = false; }
    o.coords = [uv]; o.reach = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < n * 2; i++) { o.reach[i & 1] = Math.min(o.reach[i & 1], uv[i]); o.reach[2 + (i & 1)] = Math.max(o.reach[2 + (i & 1)], uv[i]); } if (turned) { o.normal = new Int8Array(n * 3); for (let i = 0; i < n; i++) { const c = m.v[tint(i) * 7 + 5]; o.normal[i * 3] = c >> 24; o.normal[i * 3 + 1] = c << 8 >> 24; o.normal[i * 3 + 2] = c << 16 >> 24; } }
    const paint = (v, step, off) => { const b = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { const c = v[tint(i) * step + off]; b[i * 4] = lit ? 255 : c >>> 24; b[i * 4 + 1] = lit ? 255 : c >>> 16; b[i * 4 + 2] = lit ? 255 : c >>> 8; b[i * 4 + 3] = c; } return b; };
    if (!plain || m.rev !== undefined) o.colors[0] = paint(m.v, 7, 5); if (m.spec) o.colors[1] = paint(m.spec, 1, 0); if (many) o.node = Uint8Array.from({ length: n }, (_, i) => m.v[at(i) * 7 + 6]);
    if (!old) { o.has = (turned ? NORMAL : 0) | (o.colors[0] ? COLOR : 0) | (o.colors[1] ? COLOR * 2 : 0) | (many ? NODES : 0) | COORDS; return kinds[k] = o; }
    o.has = old.has; return kinds[k] = o;
  }
  // Many single dots, such as stars, as one model whose corners move. Each dot is followed, so steady drifting costs little.
  stars(list, big, sky) {
    const S = this.dots[sky] ??= [], want = list.map(d => ({ x: d.rect[0] * big, y: d.rect[1] * big, c: (d.prim | 255) >>> 0 })), free = new Set(want), R = 14 * big;
    for (const s of S) { s.hit = null; if (!s.live) continue; let best = R * R; for (const w of free) { if (w.c !== s.c) continue; const e = (w.x - s.x - s.vx) ** 2 + (w.y - s.y - s.vy) ** 2; if (e < best) { best = e; s.hit = w; } } if (s.hit) free.delete(s.hit); }
    for (const s of S) { if (s.hit) { s.vx = s.hit.x - s.x; s.vy = s.hit.y - s.y; s.x = s.hit.x; s.y = s.hit.y; } else { s.live = false; s.vx = s.vy = 0; } }
    for (const w of free) { let s = S.find(q => !q.live); if (!s) { const n = S.length || 32; for (let i = 0; i < n; i++) S.push({ live: false, x: 0, y: 0, vx: 0, vy: 0, c: 0 }); s = S[S.length - n]; } Object.assign(s, w, { live: true, vx: 0, vy: 0 }); }
    const n = S.length * 4, pos = new Int32Array(n * 3), col = new Uint8Array(n * 4), tris = new Uint32Array(S.length * 6);
    S.forEach((s, i) => { const b = s.live ? big : 0; for (let c = 0; c < 4; c++) { const k = i * 4 + c; pos[k * 3] = s.x + (c & 1 ? b : 0); pos[k * 3 + 1] = s.y + (c & 2 ? b : 0); rgba(s.c).forEach((v, j) => { col[k * 4 + j] = v; }); } tris.set([0, 1, 2, 2, 1, 3].map(v => v + i * 4), i * 6); });
    const mesh = { id: 'dots' + sky + '/' + S.length, rev: this.turn = (this.turn ?? 0) + 1, n, has: COLOR, exp: 0, pos, normal: null, colors: [col, null], node: null, coords: [], uvexp: [], tris }, box = list[0].scissor.map((v, i) => clamp(Math.floor(v * big + 0.5), 0, i & 1 ? H : W));
    return { style: this.look({ steps: compile([['zero', 'zero', 'zero', 'shade', 'zero', 'zero', 'zero', 'one']], []).steps, art: [], paths: [], light: [null, null], cut: null, blend: [1, 0, 0], write: [1, 1], alpha: -1, depth: [7, 0], cull: 0, fog: null, box }), mesh, art: [], colors: [], eye: this.flat(0), mats: [DOTS], lamps: [], paths: [], hide: [] };
  }
}
// In units of half the depth range: how far in front of the near plane things may come, and the whole room with a little behind the far one.
const NEAREST = 31, ROOM = 34;
const word = ([r, g, b, a]) => (r << 24 | g << 16 | b << 8 | a) >>> 0, DOTS = [2 / W, 0, 0, 0, 0, 2 / H, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1];
const SQUARE = { id: 'square', n: 4, has: 0, exp: 0, pos: Int32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), normal: null, colors: [null, null], node: null, coords: [], uvexp: [], tris: Uint32Array.from([0, 1, 2, 2, 1, 3]) };
