// SPDX-License-Identifier: GPL-2.0-or-later
// Saturn to the general engine: drawing commands become stretched pictures, planes become stacked maps, voices become notes.
// This half runs on the server only. The client never learns which console it is showing.
import { Camera, pack } from './camera.mjs';
const ONE = 65536, SIDE = 512, MOST = 16384;
// Planes by the engine's order, first wins a tie: the frame buffer, both halves of the turning plane, then the four flat ones.
const ORDER = [5, 4, 6, 3, 2, 1, 0], MESH = 1, MARK = 2, SOLID = 4, FRAME = 8, OUTSIDE = 16, GLOSS = 32, TOP = 64;
// How the sixteen pixel layouts split into level, share and color, and which color is a shadow: [level at, mask, share at, mask, color, dark, has a dim bit].
const LAYOUT = [[14, 3, 11, 7, 2047, 2046, 0], [13, 7, 11, 3, 2047, 2046, 0], [14, 1, 11, 7, 2047, 2046, 1], [13, 3, 11, 3, 2047, 2046, 1], [13, 3, 10, 7, 1023, 1022, 1], [12, 7, 11, 1, 2047, 2046, 1], [12, 7, 10, 3, 1023, 1022, 1], [12, 7, 9, 7, 511, 510, 1],
  [7, 1, 0, 0, 127, 126, 0], [7, 1, 6, 1, 63, 62, 0], [6, 3, 0, 0, 63, 62, 0], [0, 0, 6, 3, 63, 62, 0], [7, 1, 0, 0, 65535, 254, 0], [7, 1, 6, 1, 65535, 254, 0], [6, 3, 0, 0, 65535, 254, 0], [0, 0, 6, 3, 65535, 254, 0]];
const rgb = v => [v & 31, (v >> 5) & 31, (v >> 10) & 31];

/** One drawing command as a shape for the engine. slot is where its picture is kept. */
export function shape(q, slot) {
  const [ax, ay, bx, by, cx, cy, dx, dy] = q.xy, m = q.mode, op = m & 7, textured = q.art >= 0, smooth = m & 4 ? 1 : 0;
  const upright = !q.kind && ay === by && cy === dy && ax === dx && bx === cx && bx >= ax && dy >= ay;
  const flags = (m & 256 ? MESH : 0) | (m & 32768 ? MARK : 0) | (m & 64 ? SOLID : 0) | (m & 1024 ? FRAME : 0) | ((m & 1536) === 1536 ? OUTSIDE : 0) | (op === 4 && q.plain ? GLOSS : 0) | (!textured && q.color & 32768 ? TOP : 0);
  return { l: [q.kind === 1 ? 9 : q.kind === 2 ? 10 : upright ? 8 : 7, op, flags, textured ? 1 : 0, q.stop, q.flip, 0, 0, 0, 0, 0, 0, 0, smooth], rest: [...(textured ? [slot, q.color] : rgb(q.color)), ...(smooth ? q.shade.flatMap(rgb) : [])], xy: q.kind === 2 ? q.xy.slice(0, 4) : upright ? [ax, ay, bx - ax, dy - ay] : [...q.xy] };
}

/** Keeps the client's store of pictures. A full store gives up the one unused for longest. */
class Gallery {
  at = new Map(); used = []; clock = 0;
  constructor(room = 4096) { this.room = room; }
  slot(id, make) {
    this.clock++; let s = this.at.get(id);
    if (s === undefined) { if (this.used.length < this.room) s = this.used.length; else { s = this.used.reduce((a, u, i) => (u.when < this.used[a].when ? i : a), 0); this.at.delete(this.used[s].id); } this.at.set(id, s); this.used[s] = { id, when: 0 }; make(s); }
    this.used[s].when = this.clock; return s;
  }
}
/** Keeps the client's store of 8x8 squares, finding mirrored copies of ones it has. */
class Squares {
  known = new Map(); uses = new Uint32Array(MOST); keys = []; fresh = []; idle = new Set(); next = 0;
  key(px) { return Buffer.from(px.buffer, px.byteOffset, px.byteLength).toString('latin1'); }
  id(px) {
    for (let f = 0; f < 4; f++) { const t = f ? px.map((_, i) => px[(f & 2 ? 7 - (i >> 3) : i >> 3) * 8 + (f & 1 ? 7 - (i & 7) : i & 7)]) : px, n = this.known.get(this.key(t)); if (n !== undefined) return n | (f << 14); }
    let n = this.next; if (n < MOST) this.next++; else { n = this.idle.values().next().value; if (n === undefined) throw Error('Too many different squares'); this.idle.delete(n); this.known.delete(this.keys[n]); }
    this.keys[n] = this.key(px); this.known.set(this.keys[n], n); this.fresh.push([n, px]); return n;
  }
  swap(was, now) { this.uses[now & 16383]++; this.idle.delete(now & 16383); if (was >= 0 && !--this.uses[was & 16383]) this.idle.add(was & 16383); }
}

const line = (v, y) => 32 + y * 8;
export class SaturnTranslator {
  stats = { frames: 0, repaired: 0, pixels: 0, patched: 0, patches: 0, shapes: 0, turned: 0, odd: 0, corners: 0, seen3d: 0 };
  constructor({ Engine, Encoder, quantize, repaint, Out, width, height, bytes, sound }) {
    this.setup = { size: [width, height], surfaces: bytes ? [[1024, 256], [1024, 256]] : [[512, 256], [512, 256]], stack: { layers: ORDER.length }, together: true, camera: 'plain', colors: [0], ...sound?.setup };
    Object.assign(this, { Out, quantize, repaint, bytes, sound }); this.view = new Engine(this.setup); this.view.raw = true; this.encoder = new Encoder({});
    this.gallery = new Gallery(); this.squares = new Squares(); this.cells = ORDER.map(() => new Int32Array(SIDE * SIDE).fill(-1)); this.palette = new Uint32Array(2048); this.place = ORDER.reduce((m, p, i) => ((m[p] = i), m), []);
    this.camera = new Camera(); this.hits = [new Map(), new Map(), new Map()]; this.center = [width >> 1, height >> 1];
  }
  frame(f) {
    const { view, stats } = this, edits = [], add = e => { view.edit(e); edits.push(e); }; stats.frames++;
    this.#draw(f, add); this.#stack(f, edits);
    const packet = { groups: [edits], list: this.quantize([['stack']], 1, ...this.setup.size) }; if (this.sound) { const h = this.sound.frame(f); edits.push(...h.edits); packet.notes = h.notes; }
    return this.encoder.frame(packet);
  }
  #draw(f, add) {
    const { view, stats } = this, swaps = f.ev.filter(e => e[0] === 'swap').length; let front = this.front ?? f.front ^ (swaps & 1), list = [], clip = this.clip;
    this.#points(f);
    const flush = () => { if (!list.length) return; this.#place(list); const o = new this.Out(), at = 1 - front, drawn = view.shapes(at).coder.write(o, list); stats.shapes += list.length; add({ k: 'shapes', at, bytes: o.b, list: drawn }); list = []; };
    for (const [k, ...a] of f.ev) {
      if (k === 'swap') { flush(); front = 1 - front; this.clip = clip = ''; }
      else if (k === 'point') continue;
      else if (k === 'mode') { flush(); const [m] = a; this.rows = m.tall; }
      else if (k === 'erase') { const [x, y, x2, y2, v] = a; if (x2 > x && y2 > y) list.push({ l: [0], rest: [v], xy: [x, y, x2 - x, y2 - y] }); }
      else { const [q] = a, c = q.clip.join(); if (c !== clip) { this.clip = clip = c; list.push({ l: [11, ...q.clip], rest: [], xy: [] }); } const slot = q.art < 0 ? 0 : this.gallery.slot(q.art, at => add({ k: 'art', at, ...f.art[q.art] })); list.push(shape(q, slot)); }
    }
    flush(); if (front !== f.front) stats.turned++; this.front = f.front;
    // Anything drawn can stay for many frames, so both halves of the frame buffer have to be right. The program can also write there by itself.
    for (let n = 0; n < 2; n++) {
      const m = f.memory[n], want = this.bytes ? Uint16Array.from(new Uint8Array(m.buffer)) : m, { b } = view.surfaces[n]; let wrong = 0; for (let i = 0; i < b.length; i++) if (b[i] !== want[i]) wrong++;
      if (wrong) { stats.repaired++; stats.pixels += wrong; add(this.repaint(view.surfaces, n, want)); }
    }
  }
  // The points of this frame, by where they land on the screen. Shapes are often drawn a frame or two after their points were worked out.
  #points(f) {
    const all = f.ev.filter(e => e[0] === 'point' && e[6] > 15 && e[6] < 2048 && e[4] > 65536), zooms = new Map(); for (const e of all) zooms.set(e[6], (zooms.get(e[6]) ?? 0) + 1);
    const hits = new Map(); if (all.length) {
      const [zoom] = [...zooms].sort((a, b) => b[1] - a[1])[0], seen = all.filter(e => e[6] === zoom).sort((a, b) => a[1] - b[1]), found = this.camera.frame(seen.map(e => [e[2] / ONE, e[3] / ONE, e[4] / ONE])), packed = new Map();
      found.forEach(({ view, point }, i) => { const [, , x, y, , q] = seen[i], X = Math.floor((x * q) / 2 ** 32) + this.center[0], Y = Math.floor((y * q) / 2 ** 32) + this.center[1]; let v = packed.get(view); if (!v) packed.set(view, (v = pack(view, this.camera.grain, this.center, zoom))); const k = X * 65536 + Y, had = hits.get(k), e = [v, point, this.clock++]; if (!had) hits.set(k, [e]); else if (had.length < 24) had.push(e); });
    }
    this.hits = [hits, this.hits[0], this.hits[1]];
  }
  clock = 0;
  /** Name the 3D points each shape's corners came from. */
  #place(list) {
    const { hits, stats } = this, key = (s, c) => s.xy[c * 2] * 65536 + s.xy[c * 2 + 1], four = list.filter(s => s.l[0] === 7); if (!four.length) return;
    const score = [0, 0, 0]; for (const s of four) for (let c = 0; c < 4; c++) hits.forEach((h, n) => (score[n] += h.has(key(s, c)) ? 1 : 0)); const best = [0, 1, 2].sort((a, b) => score[b] - score[a] || a - b), order = [hits[best[0]]];
    for (const s of four) {
      s.near = [0, 1, 2, 3].map(c => order.find(h => h.has(key(s, c)))?.get(key(s, c)) ?? []); stats.corners += 4; stats.seen3d += s.near.filter(a => a.length).length;
      // Several points can land on one pixel. Take the ones worked out closest together.
      const first = s.near.find(a => a.length === 1) ?? s.near.find(a => a.length); if (!first) continue; const t = first[0][2]; s.near = s.near.map(a => (a.length > 1 ? [...a].sort((p, q) => Math.abs(p[2] - t) - Math.abs(q[2] - t)) : a));
    }
  }
  #stack(f, edits) {
    const { view, stats } = this, { width: W, height: H } = f, every = f.laced ? 2 : 1, first = f.laced ? f.field ?? 0 : 0, want = { mode: f.blend, self: f.control & 16 ? 0 : 1, first, every, rows: {}, squares: [], cells: [], palette: [], layers: [] }, lines = f.laced ? H >> 1 : H;
    for (const [p, x, y, px] of f.squares) { const n = this.place[p], at = (y & 511) * SIDE + (x & 511), v = this.squares.id(px), was = this.cells[n][at]; if (v === was) continue; this.squares.swap(was, v); this.cells[n][at] = v; want.cells.push([n, at, v]); }
    want.scales = f.scales; want.squares = this.squares.fresh; this.squares.fresh = [];
    f.palette.forEach((c, i) => { if (c !== this.palette[i]) { this.palette[i] = c; want.palette.push([i, c]); } });
    let used = 0;
    ORDER.forEach((p, n) => { const v = f.planes[p]; if (!v || v[0] < 0 || (v[0] !== 3 && v[1] === 0 && v[0] !== 2 && !v.some)) return; const y = v[0] === 0 ? this.#scroll(f, v, lines, every, first) : v[0] === 1 ? this.#turn(v, lines) : v[0] === 2 ? this.#still(v) : this.#surface(f, v, lines, every, first); y.map = n; if (p === 6) y.after = 1; used |= y.line;
      if (v[0] !== 2) { const w = this.#runs(f.windows[p], W, lines, v[0] === 1 ? 1 : every, v[0] === 1 ? 0 : first, y.rows.off); if (w) { y.masked = 1; Object.assign(y.rows, w); } } want.layers[n] = y; });
    const calm = this.#runs(f.windows[7], W, H, 1, 0); if (calm) { want.calmed = 1; for (const [a, b] of [['from0', 'calm0'], ['to0', 'calm1'], ['from1', 'calm2'], ['to1', 'calm3']]) want.rows[b] = calm[a]; }
    for (const [k, s] of [['red', 16], ['green', 8], ['blue', 0]]) want.rows[k] = Int32Array.from({ length: H }, (_, l) => (f.lines[l] >>> s) & 255);
    for (const n of [1, 2, 3]) if (used === n || (used && n === 1)) want.rows['line' + n] = Int32Array.from(f.lines.subarray(n * 512, n * 512 + H));
    const o = new this.Out(); view.stack.write(o, want); view.stack.repairs = []; view.stack.draw(view.g.b);
    const bad = view.stack.repair(o, view.g.b, f.picture); if (bad) { stats.patched++; stats.patches += bad; } edits.push({ k: 'stack', bytes: o.b });
  }
  /** Runs of a mask as tables, or null when it lets everything through. Lines that are off do not count. */
  #runs(win, W, lines, every, first, off) {
    if (!win) return null; const t = { from0: new Int32Array(this.setup.size[1]), to0: new Int32Array(this.setup.size[1]).fill(W), from1: new Int32Array(this.setup.size[1]), to1: new Int32Array(this.setup.size[1]) }; let any = false;
    for (let L = 0; L < lines; L++) { if (off?.[L]) continue; const r = win[first + L * every] ?? []; if (r.length === 2 && r[0] === 0 && r[1] >= (this.wide ?? W)) continue; any = true; if (r.length > 4) this.stats.odd++; [t.from0[L], t.to0[L], t.from1[L], t.to1[L]] = [r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, r[3] ?? 0]; }
    return any ? t : null;
  }
  #common(v) { return { kind: 1, level: v[1], share: v[2], line: v[3], dims: v[4], coarse: v[5], calms: 1, kx: ONE, ky: ONE, dq: ONE, a: ONE, e: ONE, dx: ONE, maskX: v[19], maskY: v[20], rows: {} }; }
  #tone(y, v, lines, at) { const t = L => v[line(v, at(L)) + 7] & 0x3fffffff; y.tone = t(0); const r = new Int32Array(this.setup.size[1]); let any = false; for (let L = 0; L < lines; L++) if ((r[L] = t(L) - y.tone)) any = true; if (any) y.rows.tone = r; }
  #scroll(f, v, lines, every, first) {
    const y = this.#common(v), h = this.setup.size[1], at = L => first + L * every, get = (L, k) => v[line(v, at(L)) + k], off = new Int32Array(h), kx = new Int32Array(h), x = new Int32Array(h), row = new Int32Array(h); let on = 0; while (on < lines - 1 && !get(on, 0)) on++;
    const step = get(on, 2), left = get(on, 1), q = f.zoomY ?? ONE, m = v[20] + 1, M = (v[19] + 1) * 256; y.unit = 8; y.kx = step * 256; y.x = (((left % M) + M) % M) * 256; y.dq = ONE * every; let any = [0, 0, 0, 0];
    // The step from line to line is usually one. A stretched plane says otherwise.
    const top = get(on, 3); { let k = lines - 1; while (k > on && !get(k, 0)) k--; const far = (((get(k, 3) - top) % m) + m) % m; if (k > on && far !== (((k - on) * every) % m + m) % m) { const d = Math.round((far / (k - on)) * 256) * 256; if (d > 0 && d < ONE * 8 && this.#fits(get, on, k, d, top, m)) y.dq = d; } void q; }
    y.y = ((((top * ONE - on * y.dq) % (m * ONE)) + m * ONE) % (m * ONE));
    for (let L = 0; L < lines; L++) { if (!get(L, 0)) { off[L] = 1; any[0] = 1; continue; } if ((kx[L] = (get(L, 2) - step) * 256)) any[1] = 1; { let d = (get(L, 1) - left) % M; if (d > M / 2) d -= M; else if (d < -M / 2) d += M; if ((x[L] = d)) any[2] = 1; } const want = get(L, 3), have = Math.floor((y.y + L * y.dq) / ONE) % m; if (have !== want) { let d = want - have; if (d > m / 2) d -= m; else if (d < -m / 2) d += m; row[L] = d * 256; any[3] = 1; } }
    if (any[0]) y.rows.off = off; if (any[1]) y.rows.kx = kx; if (any[2]) y.rows.x = x; if (any[3]) y.rows.y = row; if (y.coarse > 15) y.coarse = 0; this.#tone(y, v, lines, at); return y;
  }
  #fits(get, a, b, d, top, m) { let miss = 0; for (let L = a; L <= b; L++) if (get(L, 0) && ((top + Math.floor(((L - a) * d) / ONE)) % m + m) % m !== get(L, 3)) miss++; return miss < (b - a) / 4; }
  #turn(v, lines) {
    const y = this.#common(v); ['edge', 'p', 'q', 'dp', 'dq', 'a', 'b', 'c', 'd', 'e', 'f', 'dx', 'dy'].forEach((k, i) => (y[k] = v[6 + i])); ['kx', 'ky', 'x', 'y', 'scaled', 'scaleAt', 'scaleX', 'scaleY'].forEach((k, i) => (y[k] = v[21 + i]));
    y.coarse = 0; y.calms = 0; y.unit = 0; y.half = this.setup.size[0] > 512 ? 1 : 0; this.#tone(y, v, lines, L => L); return y;
  }
  #still(v) { const y = this.#common(v); Object.assign(y, { maskX: 1023, maskY: 1023, coarse: 0, calms: 0 }); if (v[19]) this.stats.odd++; return y; }
  #surface(f, v, lines, every, first) {
    const c = v[1], cc = v[2], type = c & 15, [levelAt, levelMask, shareAt, shareMask, color, dark, dimBit] = LAYOUT[type], wide = v[5], hi = f.width >= 640, mixes = cc & 64, when = (c >> 12) & 3, n = (c >> 8) & 7, test = l => (when === 0 ? l <= n : when === 1 ? l === n : when === 2 ? l >= n : false);
    const level = Array.from({ length: 8 }, (_, i) => v[8 + i] & 255), share = Array.from({ length: 8 }, (_, i) => (v[8 + i] >> 8) & 255), y = { kind: 2, line: v[3], surface: this.front, stride: Math.abs(wide) !== 1024 ? (hi ? 1 : 2) : hi ? 2 : 4, direct: c & 32 ? 1 : 0, hollow: type < 2 || (type < 8 && !(c & 16)) ? 0 : 1, levelAt, levelMask, shareAt, shareMask, color, dark, dimBit, base: v[7], rows: {} };
    y.how = !mixes ? 0 : cc & 512 ? 1 : cc & 256 ? 2 : 0; y.marked = mixes && when === 3 ? 1 : 0; y.glass = mixes ? level.reduce((m, l, i) => m | (test(l) ? 1 << i : 0), 0) : 0; y.directShare = mixes && (when === 3 || test(level[0])) ? share[0] | (cc & 768 ? 128 : 0) : 63;
    level.forEach((l, i) => (y['level' + i] = l)); share.forEach((l, i) => (y['share' + i] = l)); if (v[6] || c & 16) this.stats.odd++; this.#tone(y, v, lines, L => first + L * every); return y;
  }
}
