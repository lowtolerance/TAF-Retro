// SPDX-License-Identifier: GPL-2.0-or-later
// Turns the records from rbi_tap.cpp into plain scenes for encoder.mjs. Everything about the GameCube ends here.
import { NORMAL, COLOR, NODES, COORDS } from './scene.mjs';
const DRAWN = 0xffffffff, bits = (v, at, n) => (v >>> at) & ((1 << n) - 1), swap = v => [v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255], float = new DataView(new ArrayBuffer(4)), real = v => { float.setUint32(0, v); return float.getFloat32(0); };
// Keeps a number's first bits, so that what hardly changed packs well.
const trim = (v, n) => { if (!v || !Number.isFinite(v)) return 0; const k = 2 ** (n - 1 - Math.floor(Math.log2(Math.abs(v)))); return Math.round(v * k) / k; };
export class Reader {
  constructor() { this.pictures = new Map(); this.meshes = new Map(); this.looks = new Map(); this.styles = new Map(); this.eyes = new Map(); this.skipped = new Map(); }
  note(k) { this.skipped.set(k, (this.skipped.get(k) ?? 0) + 1); }
  // One record. Returns a scene when a picture is complete.
  record(k, b) {
    if (k === 'F') return this.picture(b);
    if (k === 'S' || k === 'V') return null;
    const u = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2), i = new Int32Array(u.buffer, u.byteOffset, u.length);
    if (k === 'X') this.pictures.set(u[0], { id: u[0], w: u[1], h: u[2], px: new Uint8Array(b.subarray(12)) });
    else if (k === 'B') this.looks.set(u[0], u.slice(1)); else if (k === 'G') this.meshes.delete(u[0]);
    else if (k === 'M') {
      const [id, has, n, t] = u, m = { id, has, n, rev: 0, exp: i[4], uvexp: [...i.subarray(5, 13)], colors: [null, null], coords: [], node: null, normal: null }; let at = 13;
      m.pos = i.slice(at, at += n * 3); if (has & NORMAL) m.normal = normals(u, at, n), at += n; for (let j = 0; j < 2; j++) if (has & (COLOR << j)) m.colors[j] = bytes(u, at, n), at += n; if (has & NODES) m.node = Uint8Array.from(u.subarray(at, at += n));
      for (let j = 0; j < 8; j++) if (has & (COORDS << j)) m.coords[j] = i.slice(at, at += n * 2); m.tris = u.slice(at, at + t * 3); this.meshes.set(id, m);
    } else if (k === 'U') {
      const m = this.meshes.get(u[0]), what = u[1], n = u[2]; let at = 3; if (!m) return null; m.coords = m.coords.slice(); m.colors = m.colors.slice();
      if (what & 1) { m.pos = i.slice(at, at += n * 3); m.bounds = null; } if (what & 2) m.normal = normals(u, at, n), at += n; for (let j = 0; j < 2; j++) if (what & (4 << j)) m.colors[j] = bytes(u, at, n), at += n; for (let j = 0; j < 8; j++) if (what & (16 << j)) m.coords[j] = i.slice(at, at += n * 2); m.rev++;
    }
    return null;
  }
  // The part of a drawing call that seldom changes, as SCENE3.md describes it. Kept by setting, lamps in use and scissor.
  style(w, id, lamps, box) {
    const k = id + '/' + lamps + '/' + box; let s = this.styles.get(k); if (s) return s;
    const many = bits(w[0], 10, 4) + 1, coords = w[1] & 15, chans = w[2] & 3, steps = [], konst = new Set(), paths = [], swapping = n => bits(w[26 + n * 2], 0, 4) | bits(w[27 + n * 2], 0, 4) << 4, note = new Set(), art = Array(8).fill(null);
    for (let n = 0; n < many; n++) {
      const c = w[58 + n * 2], a = w[59 + n * 2], o = w[18 + (n >> 1)] >>> (n & 1 ? 12 : 0), e = w[26 + (n >> 1)] >>> (n & 1 ? 14 : 4), on = bits(o, 6, 1); let path = bits(o, 3, 3), map = on ? bits(o, 0, 3) : -1; if (path >= coords) path = 0;
      const C = [bits(c, 12, 4), bits(c, 8, 4), bits(c, 4, 4), bits(c, 0, 4)], A = [bits(a, 13, 3), bits(a, 10, 3), bits(a, 7, 3), bits(a, 4, 3)], textured = C.some(v => v === 8 || v === 9) || A.includes(4), fixed = C.includes(14) || A.includes(6); let ras = bits(o, 7, 3); if (ras !== 7 && ras > 1) { if (C.some(v => v === 10 || v === 11) || A.includes(5)) note.add('bump alpha'); ras = 7; }
      if (!textured || !coords) map = -1; if (textured && !on) map = -2; // -2 reads as white
      if (map >= 0) { let q = paths.indexOf(path); if (q < 0) q = paths.push(path) - 1; path = q; const m = w[50 + map]; art[map] ??= [[0, 1, 2, 1][bits(m, 0, 2)], [0, 1, 2, 1][bits(m, 2, 2)], bits(m, 4, 1), bits(m, 7, 1), bits(m, 5, 2), (bits(m, 9, 8) << 24 >> 24) / 32]; } else path = 0;
      const kc = bits(e, 0, 5), ka = bits(e, 5, 5); if (C.includes(14)) for (const v of uses(kc, false)) konst.add(v); if (A.includes(6)) for (const v of uses(ka, true)) konst.add(v);
      steps.push([...C, ...A, bits(c, 16, 2), bits(c, 18, 1), bits(c, 19, 1), bits(c, 20, 2), bits(c, 22, 2), bits(a, 16, 2), bits(a, 18, 1), bits(a, 19, 1), bits(a, 20, 2), bits(a, 22, 2), fixed ? kc : 0, fixed ? ka : 0, map, path, ras, swapping(bits(a, 0, 2)), swapping(bits(a, 2, 2))]);
      const d = w[90 + n]; if (bits(d, 7, 2) || bits(d, 9, 2)) note.add('bent coordinates');
    }
    // Registers a step reads before any step has set them.
    const first = new Set(), set = new Set(); for (const q of steps) { q.slice(0, 4).forEach(v => { if (v < 8 && !set.has(v)) for (const x of v & 1 ? [3] : [0, 1, 2]) first.add((v >> 1) * 4 + x); }); q.slice(4, 8).forEach(v => { if (v < 4 && !set.has(v * 2 + 1)) first.add(v * 4 + 3); }); set.add(q[12] * 2); set.add(q[17] * 2 + 1); }
    const index = []; for (let n = 0; n < 8; n++) if (lamps >>> n & 1) index[n] = index.filter(v => v !== undefined).length;
    const channel = v => { const mask = bits(v, 1, 1) ? bits(v, 2, 4) | bits(v, 11, 4) << 4 : 0; let m = 0; for (let n = 0; n < 8; n++) if (mask >>> n & 1) m |= 1 << index[n]; return [bits(v, 0, 1), bits(v, 1, 1), bits(v, 6, 1), bits(v, 7, 2), bits(v, 9, 2), m]; };
    const light = [0, 1].map(n => (n < chans && steps.some(q => q[22] === n) || [...Array(coords).keys()].some(p => bits(w[34 + p], 4, 3) === 2 + n) && n < chans ? [channel(w[14 + n]), channel(w[16 + n])] : null)), tint = new Set(); light.forEach((l, n) => l?.forEach((c, x) => { const at = x ? [3] : [0, 1, 2]; if (c[1] && !c[2]) at.forEach(v => tint.add(32 + n * 8 + v)); if (!c[0]) at.forEach(v => tint.add(36 + n * 8 + v)); }));
    const kinds = paths.map(p => { const t = w[34 + p], kind = bits(t, 4, 3), from = bits(t, 7, 5); if (kind === 1) note.add('embossing'); if (kind === 0 && (from === 2 || from === 3 || from === 4)) note.add('coordinates from tangents'); return [kind === 2 ? 2 : kind === 3 ? 3 : from === 1 ? 1 : from >= 5 ? from - 1 : 0, kind === 0 && (bits(t, 1, 1) || w[13] & 1) ? 1 : 0]; });
    const blend = w[4], f = w[13], alpha = bits(w[6], 0, 3) === 1, z = w[3]; if (bits(blend, 1, 1) && !bits(blend, 0, 1) && bits(blend, 12, 4) !== 3) note.add('logic blending'); if (bits(w[107], 2, 2)) note.add('depth from artwork'); if (bits(w[0], 19, 1)) note.add('frozen depth');
    const solid = v => (alpha || v < 6 ? v : 7 - v); // without room for alpha, what is there counts as solid
    const text = JSON.stringify({ steps, art: art.slice(0, art.findLastIndex(v => v) + 1), paths: kinds, light, cut: bits(w[7], 16, 3) === 7 && bits(w[7], 19, 3) === 7 && bits(w[7], 22, 2) < 2 ? null : [bits(w[7], 16, 3), bits(w[7], 0, 8), bits(w[7], 19, 3), bits(w[7], 8, 8), bits(w[7], 22, 2)], blend: bits(blend, 11, 1) ? [1, 1, 1] : bits(blend, 0, 1) ? [solid(bits(blend, 8, 3)), solid(bits(blend, 5, 3)), 0] : [1, 0, 0], write: [bits(blend, 3, 1), alpha ? bits(blend, 4, 1) : 0], alpha: alpha && bits(w[5], 8, 1) ? bits(w[5], 0, 8) : -1, depth: bits(z, 0, 1) ? [bits(z, 1, 3), bits(z, 4, 1)] : [7, 0], cull: bits(w[0], 14, 2),
      // z is held between 0 and 1, so the shift and the 24 bits are folded in here.
      fog: bits(f, 21, 3) >= 2 ? [bits(f, 21, 3), bits(f, 20, 1), ...(bits(f, 20, 1) ? [real(w[8]), 0] : [real(w[8]) * 2 ** w[10], w[9] * 2 ** w[10] / 2 ** 24]), real(w[11]), bits(w[12], 16, 8), bits(w[12], 8, 8), bits(w[12], 0, 8)] : null, box });
    if (this.styles.size > 20000) this.styles.clear(); this.styles.set(k, s = { text, paths, note, maps: art.slice(0, art.findLastIndex(v => v) + 1).map(v => !!v), keep: Array.from({ length: 48 }, (_, v) => v < 16 ? first.has(v) : v < 32 ? konst.has(v - 16) : tint.has(v)) }); return s;
  }
  picture(b) {
    const u = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2), i = new Int32Array(u.buffer, u.byteOffset, u.length), f = new Float32Array(u.buffer, u.byteOffset, u.length), [tick, back, left, top, right, bottom, passes, lines, count, pressed] = u, draws = [], W = right - left, H = bottom - top, X = 640 / W, Y = this.crop ? 1 : 480 / H; // crop: the first 480 lines as they are, for comparing
     if (passes) this.note('picture drawn into artwork'); if (lines) this.note('lines and points');
    for (let n = 0, next = 10; n < count; n++) {
      let at = next + 1; next = at + (u[next] >> 2); const mesh = this.meshes.get(u[at++]), look = u[at++], w = this.looks.get(look), mats = Array.from({ length: u[at++] }, () => { const m = f.subarray(at, at += 12); return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, m[3], m[7], m[11], 1]; });
      const tex = u.subarray(at, at += 8), colors = i.subarray(at, at += 32), tint = u.subarray(at, at += 4), p = f.subarray(at, at += 6), flat = u[at++], v = f.subarray(at, at += 6), s = i.subarray(at, at += 6), lamps = u[at++]; if (!mesh || mats.some(m => m.some(x => !Number.isFinite(x)))) continue; if (tex.includes(DRAWN)) { this.note('artwork the game drew'); continue; }
      const L = []; for (let k = 0; k < 8; k++) if (lamps >>> k & 1) { const q = [...u.subarray(at, at += 4)]; L.push(q.concat([...f.subarray(at, at += 12)].map(x => trim(x, 16)))); }
      const which = u[at++], M = []; for (let k = 0; k < 8; k++) if (which >>> k & 1) { M[k] = { a: f.subarray(at, at + 12), b: f.subarray(at + 12, at + 24), s: f[at + 24], t: f[at + 25] }; at += 26; }
      // Screen places. The chip adds 342 to them, samples a twelfth of a pixel off center, and the scissor's own shift moves the whole picture.
      const dx = s[4] + left, dy = s[5] + top, clip = (q, most) => Math.min(Math.max(q, 0), most), box = [clip((s[0] - dx) * X, 640), clip((s[1] - dy) * Y, 480), clip((s[2] - dx) * X, 640), clip((s[3] - dy) * Y, 480)].map(Math.round); if (box[2] <= box[0] || box[3] <= box[1]) continue;
      const view = [v[0] * X, v[1] * Y, (v[3] - dx - 1 / 12) * X, (v[4] - dy - 1 / 12) * Y, v[2] / 2 ** 24, v[5] / 2 ** 24], P = flat ? [p[0], 0, 0, 0, 0, p[2], 0, 0, 0, 0, p[4], 0, p[1], p[3], p[5], 1] : [p[0], 0, 0, 0, 0, p[2], 0, 0, p[1], p[3], p[4], -1, 0, 0, p[5], 0], ek = P.join() + '/' + view.join(); let eye = this.eyes.get(ek); if (!eye) { if (this.eyes.size > 5000) this.eyes.clear(); this.eyes.set(ek, eye = { P, view, k: ek }); }
      const y = this.style(w, look, lamps, box); for (const k of y.note) this.note(k); const paths = y.paths.map(k => path(M[k], w, k)), all = [...colors, ...[tint[0], tint[1], tint[2], tint[3]].flatMap(swap)].map((c, k) => (y.keep[k] ? c : 0)); while (all.length && !all.at(-1)) all.pop();
      const A = y.maps.map((a, k) => (a ? this.pictures.get(tex[k]) ?? null : null)); draws.push({ mesh, style: y.text, art: A, colors: all, eye, mats, lamps: L, paths });
    }
    return { tick, pressed, back: (back << 8 | back >>> 24) >>> 0, draws };
  }
}
// One matrix from the two the chip applies in turn, with the size of the artwork folded in.
function path(q, w, k) {
  if (!q) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]; const t = w[34 + k]; if (bits(t, 4, 3) > 1) return [q.s, 0, 0, 0, 0, q.t, 0, 0, 0, 0, 0, 1]; const three = bits(t, 1, 1), a = [...q.a]; if (!three) { a[8] = a[9] = a[10] = 0; a[11] = 1; } let o = a;
  if (w[13] & 1) { if (w[42 + k] & 0x100) { const n = Math.cbrt(Math.abs(a[0] * (a[5] * a[10] - a[6] * a[9]) - a[1] * (a[4] * a[10] - a[6] * a[8]) + a[2] * (a[4] * a[9] - a[5] * a[8]))) || 1; for (let i = 0; i < 12; i++) a[i] /= n; } const b = q.b; o = Array.from({ length: 12 }, (_, i) => { const r = i & 12, c = i & 3; return b[r] * a[c] + b[r + 1] * a[4 + c] + b[r + 2] * a[8 + c] + (c === 3 ? b[r + 3] : 0); }); }
  return o.map((v, i) => trim(v * (i < 4 ? q.s : i < 8 ? q.t : 1), 20));
}
function uses(k, alpha) { if (k < 8) return []; const at = k & 3; if (k < 16) return k >= 12 && !alpha ? [0, 1, 2].map(c => at * 4 + c) : []; return [at * 4 + ((k >> 2) - 4)]; }
function bytes(u, at, n) { return new Uint8Array(u.buffer.slice(u.byteOffset + at * 4, u.byteOffset + (at + n) * 4)); }
function normals(u, at, n) { const q = new Int8Array(u.buffer, u.byteOffset + at * 4, n * 4), o = new Int8Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) o[i * 3 + c] = q[i * 4 + c]; return o; }
