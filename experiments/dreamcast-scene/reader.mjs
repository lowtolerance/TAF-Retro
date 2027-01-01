// SPDX-License-Identifier: GPL-2.0-or-later
// Turns the records from emit.hpp into plain scenes for ../n64-scene/encoder.mjs, version 2. Everything PowerVR ends here.
const WRAP = (clamp, flip) => (clamp ? 'edge' : flip ? 'mirror' : 'repeat');
const EYE = [512 / 320, 0, 0, 0, 0, -512 / 240, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0]; // recover.hpp measures in 512ths of a picture at distance 1
export class Reader {
  constructor() { this.pictures = new Map(); this.meshes = new Map(); this.art = new Map(); this.skipped = new Set(); this.views = new Map(); }
  // One record. Returns a scene when a picture is complete.
  record(k, b) {
    const u = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2), i32 = new Int32Array(b.buffer, b.byteOffset, b.length >> 2), f = new Float32Array(b.buffer, b.byteOffset, b.length >> 2);
    if (k === 'X') this.pictures.set(u[0], { w: u[1], h: u[2], px: new Uint8Array(b.subarray(12)) });
    else if (k === 'G') this.meshes.delete(u[0]);
    else if (k === 'M') {
      const [id, two, n, t] = u, v = new Int32Array(n * 7); let at = 6; const su = f[4], sv = f[5];
      for (let i = 0; i < n; i++, at += 3) for (let c = 0; c < 3; c++) v[i * 7 + c] = i32[at + c]; for (let i = 0; i < n; i++, at += 2) { v[i * 7 + 3] = i32[at]; v[i * 7 + 4] = i32[at + 1]; }
      for (let i = 0; i < n; i++) v[i * 7 + 5] = swap(u[at++]); let spec = null; if (two) { spec = new Uint32Array(n); for (let i = 0; i < n; i++) spec[i] = swap(u[at++]); }
      this.meshes.set(id, { id, n, v, spec, tris: u.slice(at, at + t * 3), su, sv, rev: 0 });
    } else if (k === 'U') {
      const [id, what, n] = u, m = this.meshes.get(id); let at = 3; if (!m) return null; const v = m.v.slice();
      if (what & 1) { for (let i = 0; i < n; i++, at += 3) for (let c = 0; c < 3; c++) v[i * 7 + c] = i32[at + c]; m.bounds = null; } if (what & 2) for (let i = 0; i < n; i++) v[i * 7 + 5] = swap(u[at++]); if (what & 4) { m.spec = new Uint32Array(n); for (let i = 0; i < n; i++) m.spec[i] = swap(u[at++]); } m.v = v; m.rev++;
    } else if (k === 'D') return this.picture(u, f, b);
    return null;
  }
  // The fifth number is how near things may come. Rounded, so that it seldom changes.
  view(near) { const k = Math.floor(Math.log2(Math.max(near, 1e-9)) * 8); let v = this.views.get(k); if (!v) this.views.set(k, v = [320, 240, 320, 240, 2 ** (k / 8), 0]); return v; }
  texture(p) {
    const P = this.pictures.get(p.tex); if (!P) return null; const wx = WRAP(p.tsp >>> 16 & 1, p.tsp >>> 18 & 1), wy = WRAP(p.tsp >>> 15 & 1, p.tsp >>> 17 & 1), k = p.tex + wx + wy; let t = this.art.get(k); if (!t) this.art.set(k, t = { ...P, id: k, wx, wy }); return t;
  }
  // How a material mixes its picture with the corner colors, as up to two steps of (a - b) * c + d.
  style(p, sorted, frame) {
    const tsp = p.tsp, tex = p.pcw >>> 3 & 1, how = tsp >>> 6 & 3, alpha = tsp >>> 20 & 1, ta = tsp >>> 19 & 1 ? 'one' : 'tex0.a', T = tsp >>> 19 & 1 ? 'one' : 'tex0', A = alpha ? 'shade' : 'one', second = tex && (p.pcw >>> 2 & 1), cut = p.list === 1;
    const steps = [!tex ? ['zero', 'zero', 'zero', 'shade', 'zero', 'zero', 'zero', A] : how === 0 ? ['zero', 'zero', 'zero', 'tex0', 'zero', 'zero', 'zero', T] : how === 1 ? ['tex0', 'zero', 'shade', 'zero', 'zero', 'zero', 'zero', T] : how === 2 ? (ta === 'one' ? ['zero', 'zero', 'zero', 'tex0', 'zero', 'zero', 'zero', A] : ['tex0', 'shade', 'tex0.a', 'shade', 'zero', 'zero', 'zero', A]) : ['tex0', 'zero', 'shade', 'zero', T, 'zero', A, 'zero']];
    if (second) steps.push(['zero', 'zero', 'zero', 'last', 'zero', 'zero', 'zero', 'last']);
    const fog = [alpha => 'table', () => (second ? 'vertex' : null), () => null, () => null][tsp >>> 22 & 3](), solid = p.list === 0 && p.pass === 0;
    return { stages: steps, tex: tex ? [0] : [], fog, cut: cut ? 'level' : null, level: cut ? frame.alphaRef & 255 : 0, src: solid ? 1 : tsp >>> 29, dst: solid ? 0 : tsp >>> 26 & 7, cmp: sorted || cut ? 6 : p.isp >>> 29, write: !(sorted || p.isp >>> 26 & 1), smooth: (tsp >>> 13 & 3) > 0, flat: !(p.pcw >>> 1 & 1), cull: Math.max(p.side, [0, 0, 1, 2][p.isp >>> 27 & 3]), sort: sorted, second: !!second };
  }
  picture(u, f, b) {
    const [tick, rtt, width, height, passes, autosort, fogRam, fogVert, fogDensity, alphaRef] = u, frame = { alphaRef, width, height }; let at = 25; const near = f[at++];
    const poly = () => { const [list, pass, first, count, isp, tsp, tcw, pcw, clip, tex] = u.subarray(at, at += 10); return { list, pass, isp, tsp, tcw, pcw, clip, tex }; };
    const back = poly(), color = swap(u[at + 3]); at += 28; const table = u.subarray(at, at += 128), count = u[at++], draws = [], view = new DataView(b.buffer, b.byteOffset); let fogged = false;
    const flatness = { stages: [['zero', 'zero', 'zero', 'flat', 'zero', 'zero', 'zero', 'flat']], tex: [], fog: null, cut: null, level: 0, src: 1, dst: 0, cmp: 7, write: false, smooth: false, flat: false, cull: 0, sort: false, second: false };
    draws.push({ rect: [0, 0, width, height], uv: null, s: flatness, place: [], art: [], prim: (color | 255) >>> 0, env: 0xffffffff, primf: 0, fog: 0, blend: 0, scissor: [0, 0, width, height] });
    for (let n = 0; n < count; n++) {
      const id = u[at++], p = poly(); p.side = u[at++]; const step = view.getFloat64(at * 4, true); at += 2; const A = Array.from({ length: 12 }, (_, i) => view.getFloat64((at + i * 2) * 4, true)); at += 24; const close = f[at++], eye = this.view(close > near * 0.99 ? near * 0.98 : close * 0.5); const hide = []; let end = 0; for (let k = u[at++]; k--;) { const from = u[at++], many = u[at++]; hide.push(from - end, many); end = from + many; }
      const mesh = this.meshes.get(id), t = p.pcw >>> 3 & 1 ? this.texture(p) : null; if (p.pcw >>> 3 & 1 && !t) { this.skipped.add('texture'); continue; } if ((p.tcw >>> 27 & 7) === 4 && p.pcw >>> 3 & 1) { this.skipped.add('bump map'); continue; } if (p.tsp >>> 24 & 3) this.skipped.add('second picture buffer');
      const s = this.style(p, p.list === 2 && (autosort >>> p.pass & 1) === 1, frame); fogged ||= !!s.fog; const c = p.clip, box = c >>> 28 === 2 ? [(c & 63) * 32, (c >>> 12 & 31) * 32, ((c >>> 6 & 63) + 1) * 32, ((c >>> 17 & 31) + 1) * 32] : [0, 0, width, height];
      draws.push({ mesh, s, mats: [[A[0] * step, A[1] * step, A[2] * step, 0, A[3] * step, A[4] * step, A[5] * step, 0, A[6] * step, A[7] * step, A[8] * step, 0, A[9], A[10], A[11], 1]], P: EYE, view: eye, place: [[1, 1, 0, 0]], art: [t], scale: [1 / mesh.su, 1 / mesh.sv], fogz: null, prim: 0xffffffff, env: 0xffffffff, primf: 0, fog: 0, blend: 0, scissor: box, hide });
    }
    const d = fogDensity >>> 8 & 255, fog = fogged ? { table: [fogRam >>> 16 & 255, fogRam >>> 8 & 255, fogRam & 255, 255], vertex: [fogVert >>> 16 & 255, fogVert >>> 8 & 255, fogVert & 255, 255], density: d / 128 * 2 ** ((fogDensity << 24) >> 24), at: Uint8Array.from({ length: 256 }, (_, i) => (table[i & 127] >>> (i < 128 ? 0 : 8)) & 255) } : null;
    return { tick, width, height, near, gamma: 0, draws, fog };
  }
}
const swap = v => ((v & 255) << 24 | (v >>> 8 & 255) << 16 | (v >>> 16 & 255) << 8 | v >>> 24) >>> 0; // red first in memory to red highest
