// SPDX-License-Identifier: MIT
// Copyright (c) 2026 lowtolerance
// The client's half of the scene format: unpacks packets and keeps the scene. Pair it with view.js. No console knowledge here.
export class In {
  constructor(b) { this.b = b; this.i = 0; }
  u() { let v = 0, m = 1, c; do { c = this.b[this.i++]; if (c === undefined) throw Error('Short packet'); v += (c & 127) * m; m *= 128; } while (c & 128); return v; }
  s() { const v = this.u(); return v & 1 ? -(v + 1) / 2 : v / 2; }
  f() { const d = new DataView(this.b.buffer, this.b.byteOffset + this.i, 4); this.i += 4; return d.getFloat32(0, true); }
  bytes(n) { if (this.i + n > this.b.length) throw Error('Short packet'); return this.b.subarray(this.i, this.i += n); }
  text() { return new TextDecoder().decode(this.bytes(this.u())); }
}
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
// Row vectors. Only plain arithmetic, so both ends get the same numbers.
export function times(a, b) { const o = new Float32Array(16); for (let r = 0; r < 16; r += 4) for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + a[r + 3] * b[12 + c]; return o; }
export const TURN = 32768, GENERAL = 16384;
export const step = k => 2 ** (k - 8); // how finely a movement is counted
// Six numbers are a turn and a shift. Twelve are any change at all.
export function motion(m) {
  const t = step(m.k), v = m.v;
  if (v.length === 6) { const x = v[0] / TURN, y = v[1] / TURN, z = v[2] / TURN, n = 1 + x * x + y * y + z * z; return new Float32Array([(1 + x * x - y * y - z * z) / n, 2 * (x * y + z) / n, 2 * (x * z - y) / n, 0, 2 * (x * y - z) / n, (1 - x * x + y * y - z * z) / n, 2 * (y * z + x) / n, 0, 2 * (x * z + y) / n, 2 * (y * z - x) / n, (1 - x * x - y * y + z * z) / n, 0, v[3] * t, v[4] * t, v[5] * t, 1]); }
  const g = i => v[i] / GENERAL; return new Float32Array([1 + g(0), g(1), g(2), 0, g(3), 1 + g(4), g(5), 0, g(6), g(7), 1 + g(8), 0, v[9] * t, v[10] * t, v[11] * t, 1]);
}
// A new matrix: nine numbers that share one scale, then a position with another.
export function place([a, b], v) { const p = 2 ** a, q = 2 ** b; return new Float32Array([v[0] * p, v[1] * p, v[2] * p, 0, v[3] * p, v[4] * p, v[5] * p, 0, v[6] * p, v[7] * p, v[8] * p, 0, v[9] * q, v[10] * q, v[11] * q, 1]); }
// Small squares that drift together, such as stars. Each packet moves the whole cloud.
export function drift(c, [a, b, x, y]) { const p = a / 65536, q = b / 65536, dx = x / 64, dy = y / 64; for (let i = 0; i < c.length; i += 3) { const u = c[i] - 160, v = c[i + 1] - 120; c[i] = Math.fround(160 + u + u * p - v * q + dx); c[i + 1] = Math.fround(120 + v + u * q + v * p + dy); } }
// Number nodes no draw uses are free again.
export function sweep(draws, nodes) { const live = new Set(); for (const d of draws) if (d.nodes) for (const n of d.nodes) live.add(n); for (let i = 0; i < nodes.length; i++) if (!live.has(i)) nodes[i] = null; }
export const FIELDS = ['prim', 'env', 'primf', 'place0', 'place1', 'lamp', 'eye', 'box', 'nodes', 'hide'];
// Version 2 is for games whose pictures carry no models of their own. See ../dreamcast-scene/SCENE2.md.
export function picture(r) {
  const w = r.u(), h = r.u(), wrap = r.u(), kind = r.u(), px = new Uint8Array(w * h * 4), W = ['edge', 'repeat', 'mirror'];
  if (kind < 2) { const n = r.u() + 1, pal = r.bytes(n * 4); if (kind === 0) { const row = (w + 1) >> 1, b = r.bytes(row * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = b[y * row + (x >> 1)]; px.set(pal.subarray((x & 1 ? v & 15 : v >> 4) * 4, (x & 1 ? v & 15 : v >> 4) * 4 + 4), (y * w + x) * 4); } } else { const b = r.bytes(w * h); for (let i = 0; i < w * h; i++) px.set(pal.subarray(b[i] * 4, b[i] * 4 + 4), i * 4); } }
  else if (kind === 3) { const n = r.u() + 1, book = r.bytes(n * 16), b = r.bytes((w * h) >> 2); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = b[(y >> 1) * (w >> 1) + (x >> 1)], k = (y & 1) * 2 + (x & 1); for (let c = 0; c < 4; c++) px[(y * w + x) * 4 + c] = book[(c * 4 + k) * n + q]; } }
  else { const b = r.bytes(w * h * 4); for (let c = 0; c < 4; c++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4 + c, L = x ? px[i - 4] : 0, U = y ? px[i - w * 4] : 0; px[i] = b[c * w * h + y * w + x] + (x && y ? (L + U) >> 1 : L + U); } }
  return { w, h, wx: W[wrap % 3], wy: W[(wrap / 3) | 0], px };
}
export class Scene {
  constructor(version = 1) { this.version = version; this.held = new Map(); this.fog = null; this.pack = new Inflate(); this.styles = []; this.eyes = []; this.lamps = []; this.nodes = []; this.draws = []; this.clouds = []; this.textures = 0; this.meshes = 0; }
  // on.texture(id, picture) and on.mesh(id, mesh) hear about new things, on.drop(kind, id) about things to forget.
  next(packet, on) {
    const r = new In(this.pack.next(packet)), flags = r.u();
    // Things the server will not draw again: textures, meshes, styles, eyes.
    if (flags & 2) for (let k = 0; k < 4; k++) for (let n = r.u(), id = 0; n--;) { id += r.u(); if (k === 0) on.drop?.('texture', id); else if (k === 1) { on.drop?.('mesh', id); this.held.delete(id); } else delete (k === 2 ? this.styles : this.eyes)[id]; }
    for (let n = r.u(); n--;) on.texture(this.textures++, picture(r));
    for (let n = r.u(); n--;) { const many = r.u(), v = new Int32Array(many * 7); for (let c = 0; c < 5; c++) for (let i = 0, last = 0; i < many; i++) v[i * 7 + c] = last += r.s(); for (let c = 24; c >= 0; c -= 8) for (let i = 0; i < many; i++) v[i * 7 + 5] |= r.b[r.i++] << c; if (r.u()) for (let i = 0; i < many; i++) v[i * 7 + 6] = r.b[r.i++]; let spec = null; if (this.version > 1 && r.u()) { spec = new Uint32Array(many); for (let c = 24; c >= 0; c -= 8) for (let i = 0; i < many; i++) spec[i] |= r.b[r.i++] << c; } const tris = []; for (let t = r.u() * 3, last = 0; t--;) tris.push(last += r.s()); if (this.version > 1) this.held.set(this.meshes, { v, spec, tris, before: null }); on.mesh(this.meshes++, { v, tris, spec }); }
    // New places or colors for corners the client already has. Places are guessed from the last step.
    if (flags & 4) for (let n = r.u(); n--;) {
      const id = r.u(), what = r.u(), m = this.held.get(id), many = m.v.length / 7;
      if (what & 1) { const old = m.before ?? m.v.slice(), now = m.v; m.before = now.slice(); for (let c = 0; c < 3; c++) for (let i = c; i < now.length; i += 7) now[i] = 2 * now[i] - old[i] + r.s(); }
      const tint = (a, step, at) => { for (let c = 24; c >= 0; c -= 8) for (let i = 0; i < many; i++) { const k = i * step + at, q = ((a[k] >>> c) + r.b[r.i++]) & 255; a[k] = (a[k] & ~(255 << c)) | (q << c); } };
      if (what & 2) tint(m.v, 7, 5); if (what & 4) tint(m.spec ??= new Uint32Array(many), 1, 0);
      on.edit?.(id, m);
    }
    if (flags & 8) { const word = () => [...r.bytes(4)]; this.fog = { table: word(), vertex: word(), density: r.f(), at: r.bytes(256).slice() }; }
    for (let n = r.u(); n--;) this.styles.push(JSON.parse(r.text()));
    for (let n = r.u(); n--;) this.eyes.push({ P: Float32Array.from({ length: 16 }, () => r.f()), view: Array.from({ length: 6 }, () => r.f()) });
    for (let n = r.u(); n--;) { const at = r.u(), d = () => [r.s(), r.s(), r.s()], c = () => [r.u() / 255, r.u() / 255, r.u() / 255], L = { ambient: c(), list: [] }; for (let k = r.u(); k--;) L.list.push({ d: d(), c: c() }); L.look = r.u() ? [[r.f(), r.f(), r.f()], [r.f(), r.f(), r.f()]] : [[1, 0, 0], [0, 1, 0]]; this.lamps[at] = L; }
    // The drawing list, as changes to the last one.
    const old = this.draws, draws = this.draws = []; let at = 0;
    for (;;) {
      const op = r.u(), n = op >> 2; if (op === 3) break;
      if ((op & 3) === 0) { for (let i = 0; i < n; i++) draws.push(old[at++]); }
      else if ((op & 3) === 1) at += n;
      else if ((op & 3) === 2) for (let i = 0; i < n; i++) { const d = { style: r.u(), mesh: r.s(), tex: [r.s(), r.s()] }; this.change(r, d); draws.push(d); }
    }
    for (let i = -1, n = r.u(); n--;) { i += r.u() + 1; draws[i] = { ...draws[i] }; this.change(r, draws[i]); }
    // Movements.
    for (let n = r.u(); n--;) { const at = r.u(), k = [r.s(), r.s()]; this.nodes[at] = place(k, Array.from({ length: 12 }, () => r.s())); }
    const moves = Array.from({ length: r.u() }, () => { const k = r.u(), v = Array.from({ length: k & 1 ? 12 : 6 }, () => r.s()); return motion({ k: k >> 1, v }); });
    if (moves.length) { const b = r.bytes(this.nodes.length); for (let i = 0; i < b.length; i++) if (b[i] && this.nodes[i]) this.nodes[i] = times(this.nodes[i], moves[b[i] - 1]); }
    this.cloud(r); sweep(draws, this.nodes);
    return { gamma: flags & 1, draws: draws.map(d => this.expand(d)) };
  }
  change(r, d) {
    const m = r.u(), word = () => ((r.b[r.i++] << 24) | (r.b[r.i++] << 16) | (r.b[r.i++] << 8) | r.b[r.i++]) >>> 0;
    if (m & 1) d.prim = word(); if (m & 2) d.env = word(); if (m & 4) d.primf = r.u() / 256; if (m & 8) d.place0 = Array.from({ length: 4 }, () => r.s() / 128); if (m & 16) d.place1 = Array.from({ length: 4 }, () => r.s() / 128);
    if (m & 32) d.lamp = r.u(); if (m & 64) d.eye = r.u(); if (m & 128) { const b = d.box ?? Array(10).fill(0); d.box = b.map(v => v + r.s()); } if (m & 256) d.nodes = Array.from({ length: r.u() }, () => r.u()); if (m & 512) d.hide = Array.from({ length: r.u() * 2 }, () => r.u());
  }
  cloud(r) {
    const n = r.u(); if (!n) return; const c = this.clouds[n - 1] ?? [], b = [r.s(), r.s(), r.s(), r.s()]; drift(c, b); const keep = []; let at = 0;
    for (let k = r.u(); k--;) { const q = r.u(); for (let i = 0; i < q * 3; i++) keep.push(c[at++]); const cut = r.u(); at += cut * 3; for (let a = r.u(); a--;) keep.push(r.u() / 4, r.u() / 4, r.u()); }
    this.clouds[n - 1] = keep;
  }
  expand(d) {
    const y = this.styles[d.style]; if (y.clear) return y; if (y.cloud) return { ...y, cloud: this.clouds[y.cloud - 1] };
    const o = { ...y, s: { ...y.s, tex: d.tex.map(t => (t < 0 ? null : t)) }, prim: d.prim ?? 0xffffffff, env: d.env ?? 0xffffffff, primf: d.primf ?? 0, place: [d.place0, d.place1] };
    if (d.mesh < 0) return { ...o, rect: d.box.slice(0, 4).map(v => v / 4), uv: [d.box[4] / 32, d.box[5] / 32, ...d.box.slice(6).map(v => v / 1024)] };
    return { ...o, mesh: d.mesh, P: this.eyes[d.eye].P, view: this.eyes[d.eye].view, mats: d.nodes.map(n => this.nodes[n]), lights: d.lamp != null ? this.lamps[d.lamp] : null };
  }
}
// With sound on, each packet starts with the Opus pieces that go with it. The scene after them may be missing, which leaves the picture alone.
export function join(pieces, packet = new Uint8Array(0)) {
  const head = [], u = v => { while (v > 127) { head.push((v & 127) | 128); v >>>= 7; } head.push(v); }; u(pieces.length); for (const p of pieces) { u(p.length); for (const b of p) head.push(b); }
  const o = new Uint8Array(Math.max(2, head.length + packet.length)); o.set(head); o.set(packet, head.length); return o;
}
export function split(b) { const r = new In(b), pieces = Array.from({ length: r.u() }, () => r.bytes(r.u())); return { pieces, packet: b.length - r.i > 1 ? b.subarray(r.i) : null }; }
