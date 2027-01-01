// SPDX-License-Identifier: GPL-2.0-or-later
// Turns N64 display lists into a plain scene: meshes in their own space, matrices, textures, and a description of how to shade and blend.
// Runs on the server only. Nothing it returns mentions the console, its memory or its commands.
const s16 = v => (v << 16) >> 16, hi = w => w >> 16, lo = w => (w << 16) >> 16;
export const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// Row vectors times matrix, rows stored one after another.
export function mul(a, b) { const o = new Array(16); for (let r = 0; r < 16; r += 4) for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + a[r + 3] * b[12 + c]; return o; }
const V1 = { mtx: 1, mem: 3, vtx: 4, dl: 6, rect2: 0xb3, half1: 0xb4, quad: 0xb5, tri2: 0xb1, modify: 0xb2, branch: 0xb0, geoClear: 0xb6, geoSet: 0xb7, end: 0xb8, low: 0xb9, high: 0xba, texture: 0xbb, word: 0xbc, pop: 0xbd, cull: 0xbe, tri1: 0xbf, load: 0xaf };
const V2 = { vtx: 1, modify: 2, cull: 3, branch: 4, tri1: 5, tri2: 6, quad: 7, texture: 0xd7, pop: 0xd8, geo: 0xd9, mtx: 0xda, word: 0xdb, mem: 0xdc, load: 0xdd, dl: 0xde, end: 0xdf, half1: 0xe1, low: 0xe2, high: 0xe3, rect2: 0xf1 };
// Where each term of (a - b) * c + d comes from, under names of our own.
const A = ['last', 'tex0', 'tex1', 'flat', 'shade', 'env', 'one', 'noise'], B = ['last', 'tex0', 'tex1', 'flat', 'shade', 'env', 'zero', 'zero'],
  C = ['last', 'tex0', 'tex1', 'flat', 'shade', 'env', 'zero', 'last.a', 'tex0.a', 'tex1.a', 'flat.a', 'shade.a', 'env.a', 'lod', 'mixf', 'zero'],
  D = ['last', 'tex0', 'tex1', 'flat', 'shade', 'env', 'one', 'zero'], AC = ['lod', 'tex0', 'tex1', 'flat', 'shade', 'env', 'mixf', 'zero'];
const pick = (t, i) => t[i] ?? 'zero';

export class Reader {
  constructor() { this.textures = new Map(); this.meshes = new Map(); this.decoded = new Map(); this.tmem = new Uint8Array(4096); this.stamp = 0; this.stamps = new Uint32Array(512); this.stats = {}; }
  // kind 1 or 2 is the family of the graphics program.
  read(words, root, kind) {
    const two = kind === 2, op = two ? V2 : V1, self = this, { stats } = this;
    const count = k => { stats[k] = (stats[k] ?? 0) + 1; };
    const byte = a => (words[a >> 2] >>> (24 - 8 * (a & 3))) & 255;
    const seg = new Uint32Array(16), at = a => (seg[(a >>> 24) & 15] + (a & 0xffffff)) & 0x7fffff;
    const cache = new Array(64), stack = [], mats = [], draws = [], targets = new Set();
    let pc = root & 0x7ffff8, model = identity(), proj = identity(), mode = 0, lights = [], lamps = 1, look = [[1, 0, 0], [0, 1, 0]], view = [160, 120, 160, 120, 0.5, 0.5], texture = { on: false, tile: 0, s: 1, t: 1 }, fogm = 0, fogo = 255;
    let oh = 0, ol = 0, comb = [0, 0], prim = 0xffffffff, primf = 0, env = 0xffffffff, fog = 0, blend = 0, fill = 0, scissor = [0, 0, 320, 240], pz = 0, timg = { at: 0, w: 1, siz: 0, fmt: 0 }, cimg = { at: 0, w: 320, siz: 2 }, zimg = 0, half = [0, 0], forced = null;
    const tiles = Array.from({ length: 8 }, () => ({ fmt: 0, siz: 0, line: 0, tmem: 0, pal: 0, cs: 0, ms: 0, ss: 0, ct: 0, mt: 0, st: 0, us: 0, ut: 0, ls: 0, lt: 0 }));
    let batch = null, state = null;
    const dirty = () => { state = null; flush(); };
    const flush = () => { if (!batch) return; const b = batch; batch = null; if (b.tris.length) draws.push(self.finish(b)); };
    const shared = new Map(), share = m => { const k = m.join(); let v = shared.get(k); if (!v) shared.set(k, v = m); return v; };
    let M = share(model), P = share(proj);
    const touch = (a, n) => { self.stamp++; for (let i = a >> 3; i <= (a + n - 1) >> 3; i++) self.stamps[i & 511] = self.stamp; };
    const matrix = p => { const m = new Array(16); for (let i = 0; i < 8; i++) { const a = words[(p >> 2) + i], b = words[(p >> 2) + 8 + i]; m[i * 2] = hi(a) + (b >>> 16) / 65536; m[i * 2 + 1] = lo(a) + (b & 65535) / 65536; } return m; };
    // Everything about drawing that is the same for a run of triangles.
    const current = rect => {
      if (!rect && state) return state;
      const cycle = (oh >>> 20) & 3, [x, y] = comb, two = cycle === 1, stages = [];
      if (cycle < 2) {
        // The one-step form of the hardware uses the second set of terms.
        const first = [pick(A, (x >>> 20) & 15), pick(B, (y >>> 28) & 15), pick(C, (x >>> 15) & 31), pick(D, (y >>> 15) & 7), AC2((x >>> 12) & 7), AC2((y >>> 12) & 7), ACc((x >>> 9) & 7), AC2((y >>> 9) & 7)],
          second = [pick(A, (x >>> 5) & 15), pick(B, (y >>> 24) & 15), pick(C, x & 31), pick(D, (y >>> 6) & 7), AC2((y >>> 21) & 7), AC2((y >>> 3) & 7), ACc((y >>> 18) & 7), AC2(y & 7)];
        if (two) stages.push(first, second.map(v => v.replace(/^tex([01])/, (_, n) => 'tex' + (1 - n)))); else stages.push(second);
      } else if (cycle === 2) stages.push(['zero', 'zero', 'zero', 'tex0', 'zero', 'zero', 'zero', 'tex0']);
      else stages.push(['zero', 'zero', 'zero', 'flat', 'zero', 'zero', 'zero', 'one']);
      const uses = n => stages.some(s => s.some(v => v.startsWith('tex' + n)));
      const base = rect ? rect.tile : texture.tile, tex = [0, 1].map(n => (uses(n) && (rect || texture.on) ? self.texture(tiles[(base + n) & 7], (oh >>> 14) & 3, byte) : null));
      const b1 = [(ol >>> 30) & 3, (ol >>> 26) & 3, (ol >>> 22) & 3, (ol >>> 18) & 3], b2 = [(ol >>> 28) & 3, (ol >>> 24) & 3, (ol >>> 20) & 3, (ol >>> 16) & 3], last = two ? b2 : b1;
      // Color comes from: 0 the pixel, 1 the picture, 2 a fixed color, 3 the fog color.
      const fogged = two && b1[0] === 3 && b1[2] === 0 ? (b1[1] === 2 ? 'shade' : b1[1] === 1 ? 'fixed' : null) : !two && cycle === 0 && b1[0] === 3 ? (b1[1] === 2 ? 'shade' : 'fixed') : null;
      const force = ol & 0x4000, over = last[2] === 1 && cycle < 2;
      let how = 'solid';
      if (over && force && last[1] === 0) how = last[3] === 1 || last[3] === 0 ? (last[3] === 0 ? 'mix' : 'mem') : last[3] === 2 ? 'add' : 'solid';
      if (over && force && last[1] === 3 && last[3] === 2) how = 'solid';
      if (how === 'mem') how = 'mix';
      const cut = cycle === 3 ? null : cycle === 2 ? ((ol & 1) && tex[0] && tiles[base & 7].fmt !== 4 ? 'half' : null) : (ol & 3) === 1 ? 'level' : (ol & 3) === 3 ? 'noise' : (ol & 0x3000) === 0x3000 || (ol & 0x1000 && !force) ? ((ol & 0x48) === 0x48 && !force ? 'half' : 'trace') : null;
      const depth = rect ? ((ol & 4) && pz !== null ? pz : null) : null, zsel = ol & 4;
      const s = {
        stages, tex: tex.map(t => t && t.id), fog: fogged, how, cut, level: cut === 'level' ? blend & 255 : 0,
        test: !!(ol & 16) && (rect ? !!zsel : !!(mode & 1) || !!zsel), write: !!(ol & 32) && (rect ? !!zsel : !!(mode & 1) || !!zsel), flatz: zsel ? pz : null, zmode: (ol >>> 10) & 3,
        cull: rect ? 0 : two2() ? (mode >>> 9) & 3 : (mode >>> 12) & 3, smooth: cycle !== 2 && ((oh >>> 12) & 3) !== 0, flat: !rect && !(mode & (self.two ? 0x200000 : 0x200)), lit: !rect && !!(mode & 0x20000), sphere: !rect && mode & 0x40000 ? (mode & 0x80000 ? 2 : 1) : 0, fogz: !rect && !!(mode & 0x10000), shade: !rect && !!(mode & 4),
        persp: !!(oh & 0x80000),
      };
      const res = { s, prim: cycle === 3 ? fill565(fill, cimg) : prim, env, primf, fog, blend, scissor, tiles: tex.map((t, n) => t && { t, tile: { ...tiles[(base + n) & 7] } }), target: cimg.at, tw: cimg.w };
      if (!rect) state = res;
      return res;
    };
    const two2 = () => two, AC2 = i => { const v = AC[i]; return v === 'mixf' ? 'one' : v === 'lod' ? 'last' : v; }, ACc = i => AC[i];
    this.two = two;
    const emit = (i, j, k) => {
      const v = [cache[i], cache[j], cache[k]]; count('tri');
      if (!v[0] || !v[1] || !v[2]) { count('bad'); return; }
      if (cimg.at === zimg) return;
      if (batch && (batch.P !== P || batch.view !== view)) flush();
      const cur = current();
      if (!batch) batch = { cur, P, view, verts: [], map: new Map(), mats: [], tris: [], texture, fogm, fogo, lights: cur.s.lit ? { list: lights.slice(0, lamps), ambient: lights[lamps]?.rgb ?? 0, look } : null };
      for (const q of v) {
        let n = batch.map.get(q);
        if (n === undefined) { let m = batch.mats.indexOf(q.M); if (m < 0) m = batch.mats.push(q.M) - 1; n = batch.verts.push([q.x, q.y, q.z, q.s, q.t, q.c, m]) - 1; batch.map.set(q, n); }
        batch.tris.push(n);
      }
      if (batch.mats.length > 14) flush();
    };
    const tri = w => emit((w >>> 17) & 127, (w >>> 9) & 127, (w >>> 1) & 127);
    const rectangle = (a, b, tx) => {
      flush();
      let x1 = (a >>> 12) & 4095, y1 = a & 4095, x0 = (b >>> 12) & 4095, y0 = b & 4095; const cycle = (oh >>> 20) & 3;
      x0 /= 4; y0 /= 4; x1 /= 4; y1 /= 4;
      if (cycle >= 2) { x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.floor(x1) + 1; y1 = Math.floor(y1) + 1; }
      if (cimg.at === zimg) { draws.push({ clear: 'depth' }); return; }
      if (x1 <= x0 || y1 <= y0) return;
      const cur = current({ tile: tx?.tile ?? 0 });
      let uv = null;
      if (tx) { const k = cycle === 2 ? 0.25 : 1, w = x1 - x0, h = y1 - y0, du = tx.du * k, dv = tx.dv; uv = tx.flip ? [tx.s, tx.t, dv * 0 + 0, du, dv, 0] : [tx.s, tx.t, du, 0, 0, dv]; if (tx.flip) uv = [tx.s, tx.t, 0, tx.dv, tx.du, 0]; void w; void h; }
      count(tx ? 'rect' : 'box');
      draws.push(self.finish({ rect: [x0, y0, x1, y1], uv, cur }));
    };
    let steps = 0;
    while (steps++ < 200000) {
      if (pc < 0 || pc + 8 > 0x800000) { count('lost'); break; }
      const a = words[pc >> 2], b = words[(pc >> 2) + 1], cmd = a >>> 24; pc += 8;
      if (cmd === op.end) { if (!stack.length) break; pc = stack.pop(); }
      else if (cmd === op.dl) { if (!((a >>> 16) & 255)) stack.push(pc); pc = at(b) & ~7; }
      else if (cmd === op.mtx) {
        const m = matrix(at(b) & ~7), f = two ? (a & 255) ^ 1 : (a >>> 16) & 255;
        const isP = two ? f & 4 : f & 1, load = f & 2, push = two ? f & 1 : f & 4;
        if (isP) { proj = load ? m : mul(m, proj); P = share(proj); } else { if (push) mats.push(M); model = load ? m : mul(m, M); M = share(model); }
        forced = null;
      } else if (cmd === op.pop) { let n = two ? b >>> 6 : 1; while (n-- > 0 && mats.length) M = mats.pop(); model = M; }
      else if (cmd === op.vtx) {
        const n = two ? (a >>> 12) & 255 : (a >>> 10) & 63, v0 = two ? ((a >>> 1) & 127) - n : (a >>> 17) & 127, p = at(b) >> 2; count('load');
        for (let i = 0; i < n; i++) { const q = p + i * 4; cache[v0 + i] = { x: hi(words[q]), y: lo(words[q]), z: hi(words[q + 1]), s: hi(words[q + 2]), t: lo(words[q + 2]), c: words[q + 3], M }; }
      } else if (cmd === op.modify) { const i = ((a >>> 1) & 0x7fff), w = (a >>> 16) & 255, q = cache[i]; if (q) { if (w === 0x10) cache[i] = { ...q, c: b }; else if (w === 0x14) cache[i] = { ...q, s: hi(b), t: lo(b) }; else count('moved'); } }
      else if (cmd === op.tri1) tri(two ? a : b);
      else if (cmd === op.tri2 || (two && cmd === op.quad)) { tri(a); tri(b); }
      else if (!two && cmd === op.quad) { const i = b >>> 25, j = (b >>> 17) & 127, k = (b >>> 9) & 127, l = (b >>> 1) & 127; emit(i, j, k); emit(i, k, l); }
      else if (cmd === op.cull) {
        const i0 = two ? (a >>> 1) & 0x7fff : (a >>> 1) & 0x7fff, i1 = (b >>> 1) & 0x7fff; let all = 63;
        for (let i = i0; i <= i1 && all; i++) { const q = cache[i]; if (!q) { all = 0; break; } const m = mul(q.M, P), w = q.x * m[3] + q.y * m[7] + q.z * m[11] + m[15], x = q.x * m[0] + q.y * m[4] + q.z * m[8] + m[12], y = q.x * m[1] + q.y * m[5] + q.z * m[9] + m[13]; all &= (x < -w) | ((x > w) << 1) | ((y < -w) << 2) | ((y > w) << 3) | ((w < 0.01) << 4); }
        if (all) { if (!stack.length) break; pc = stack.pop(); }
      } else if (cmd === op.branch) { const q = cache[(a >>> 1) & 0x7ff]; if (q) { const m = mul(q.M, P), w = q.x * m[3] + q.y * m[7] + q.z * m[11] + m[15], z = q.x * m[2] + q.y * m[6] + q.z * m[10] + m[14]; if (w > 0 && (z / w * 0.5 + 0.5) * 0x3ff0000 * 1 <= (b >>> 0)) pc = at(half[0]) & ~7; } }
      else if (cmd === op.texture) { dirty(); texture = { on: !!(a & (two ? 254 : 255)), tile: (a >>> 8) & 7, s: (b >>> 16) / 65536, t: (b & 65535) / 65536 }; }
      else if (cmd === op.word) {
        const type = two ? (a >>> 16) & 255 : a & 255, off = two ? a & 65535 : (a >>> 8) & 65535;
        if (type === 6) seg[(off >> 2) & 15] = b & 0xffffff;
        else if (type === 2) { flush(); lamps = two ? Math.floor(b / 24) : ((b - 0x80000000) / 32 - 1) | 0; }
        else if (type === 8) { flush(); fogm = hi(b); fogo = lo(b); }
        else if (type === 10) { flush(); const i = Math.floor(off / (two ? 24 : 32)); lights = lights.slice(); lights[i] = { ...(lights[i] ?? { d: [0, 0, 1] }), rgb: b >>> 8 }; }
        else if (type === 0) count('forced');
      } else if (cmd === op.mem) {
        const p = at(b) >> 2, type = two ? a & 255 : (a >>> 16) & 255;
        if (type === (two ? 8 : 0x80)) { flush(); view = [hi(words[p]) / 4, lo(words[p]) / 4, hi(words[p + 2]) / 4, lo(words[p + 2]) / 4, hi(words[p + 1]) / 1023, hi(words[p + 3]) / 1023]; }
        else if (type === (two ? 14 : 0x9e)) { count('forced'); if (!two) pc += 24; }
        else {
          const off = two ? ((a >>> 8) & 255) * 8 : 0, i = two ? (type === 10 ? off / 24 - 2 : -9) : (type - 0x86) / 2, d = words[p + 2], dir = [d >> 24, (d << 8) >> 24, (d << 16) >> 24];
          flush();
          if (i >= 0 && i < 8 && Number.isInteger(i)) { lights = lights.slice(); lights[i] = { rgb: words[p] >>> 8, d: dir }; }
          else if (two ? i === -2 || i === -1 : type === 0x84 || type === 0x82) { const n = two ? i + 2 : type === 0x84 ? 0 : 1; look = look.slice(); look[n] = dir.map(v => v / 127); }
        }
      } else if (!two && cmd === op.geoClear) { dirty(); mode = (mode & ~b) >>> 0; } else if (!two && cmd === op.geoSet) { dirty(); mode = (mode | b) >>> 0; }
      else if (two && cmd === op.geo) { dirty(); mode = ((mode & (a & 0xffffff)) | b) >>> 0; }
      else if (cmd === op.low || cmd === op.high) {
        dirty(); const len = two ? (a & 255) + 1 : a & 255, sh = two ? 32 - ((a >>> 8) & 255) - len : (a >>> 8) & 255, mask = (len >= 32 ? 0xffffffff : ((2 ** len) - 1) * 2 ** sh) >>> 0;
        if (cmd === op.low) ol = ((ol & ~mask) | (b & mask)) >>> 0; else oh = ((oh & ~mask) | (b & mask)) >>> 0;
      } else if (cmd === op.half1) half[0] = b; else if (cmd === op.rect2) half[1] = b;
      else if (cmd === op.load) { count('program'); }
      else switch (cmd) {
        case 0xe4: case 0xe5: {
          const c = words[(pc >> 2) + 1], d = words[(pc >> 2) + 3]; pc += 16;
          rectangle(a, b, { tile: (b >>> 24) & 7, s: hi(c) / 32, t: lo(c) / 32, du: hi(d) / 1024, dv: lo(d) / 1024, flip: cmd === 0xe5 }); break;
        }
        case 0xf6: rectangle(a, b, null); break;
        case 0xed: dirty(); scissor = [((a >>> 12) & 4095) / 4, (a & 4095) / 4, ((b >>> 12) & 4095) / 4, (b & 4095) / 4]; break;
        case 0xee: dirty(); pz = (b >>> 16) / 32767; break;
        case 0xef: dirty(); oh = a & 0xffffff; ol = b; break;
        case 0xfc: dirty(); comb = [a & 0xffffff, b]; break;
        case 0xfa: dirty(); prim = b; primf = (a & 255) / 256; break;
        case 0xfb: dirty(); env = b; break; case 0xf8: dirty(); fog = b; break; case 0xf9: dirty(); blend = b; break; case 0xf7: dirty(); fill = b; break;
        case 0xfd: timg = { at: at(b), fmt: (a >>> 21) & 7, siz: (a >>> 19) & 3, w: (a & 4095) + 1 }; break;
        case 0xfe: dirty(); zimg = at(b); break;
        case 0xff: dirty(); cimg = { at: at(b), w: (a & 4095) + 1, siz: (a >>> 19) & 3 }; targets.add(cimg.at); break;
        case 0xf5: { dirty(); const t = tiles[(b >>> 24) & 7]; Object.assign(t, { fmt: (a >>> 21) & 7, siz: (a >>> 19) & 3, line: (a >>> 9) & 511, tmem: a & 511, pal: (b >>> 20) & 15, ct: (b >>> 18) & 3, mt: (b >>> 14) & 15, st: (b >>> 10) & 15, cs: (b >>> 8) & 3, ms: (b >>> 4) & 15, ss: b & 15 }); break; }
        case 0xf2: { dirty(); const t = tiles[(b >>> 24) & 7]; t.us = (a >>> 12) & 4095; t.ut = a & 4095; t.ls = (b >>> 12) & 4095; t.lt = b & 4095; break; }
        case 0xf3: {
          dirty(); const t = tiles[(b >>> 24) & 7], us = (a >>> 12) & 4095, ut = a & 4095, n = ((b >>> 12) & 4095) - us + 1, dxt = b & 4095, bytes = timg.siz === 0 ? (n + 1) >> 1 : n << (timg.siz - 1);
          const src = timg.at + (((ut * timg.w + us) << timg.siz) >> 1), dst = t.tmem * 8, lines = (bytes + 7) >> 3; let d = 0;
          t.us = us; t.ut = ut; t.ls = (b >>> 12) & 4095; t.lt = dxt;
          if (t.siz === 3) { for (let i = 0; i < n; i++) { const sw = d & 2048 ? 2 : 0, q = ((t.tmem * 4 + i) ^ sw) & 1023; for (let j = 0; j < 2; j++) { self.tmem[q * 2 + j] = byte(src + i * 4 + j); self.tmem[2048 + q * 2 + j] = byte(src + i * 4 + 2 + j); } if (i & 1) d += dxt; } touch(0, 4096); break; }
          for (let i = 0; i < lines; i++) { const sw = d & 2048 ? 4 : 0; for (let j = 0; j < 8; j++) self.tmem[(dst + i * 8 + (j ^ sw)) & 4095] = byte(src + i * 8 + j); d += dxt; }
          touch(dst, bytes); break;
        }
        case 0xf4: {
          dirty(); const t = tiles[(b >>> 24) & 7], us = ((a >>> 12) & 4095) >> 2, ut = (a & 4095) >> 2, ls = ((b >>> 12) & 4095) >> 2, lt = (b & 4095) >> 2;
          t.us = (a >>> 12) & 4095; t.ut = a & 4095; t.ls = (b >>> 12) & 4095; t.lt = b & 4095;
          for (let y = ut; y <= lt; y++) {
            const row = t.tmem * 8 + (y - ut) * t.line * 8, odd = (y - ut) & 1;
            if (t.siz === 3) { for (let x = us; x <= ls; x++) { const q = ((row >> 1) + (x - us)) ^ (odd ? 2 : 0), p = timg.at + (y * timg.w + x) * 4; for (let j = 0; j < 2; j++) { self.tmem[((q & 1023) * 2 + j)] = byte(p + j); self.tmem[2048 + (q & 1023) * 2 + j] = byte(p + 2 + j); } } continue; }
            const from = timg.at + (((y * timg.w + us) << timg.siz) >> 1), n = (((ls - us + 1) << timg.siz) + 1) >> 1;
            for (let j = 0; j < n; j++) self.tmem[((row + j) ^ (odd ? 4 : 0)) & 4095] = byte(from + j);
          }
          touch(0, 4096); break;
        }
        case 0xf0: {
          dirty(); const t = tiles[(b >>> 24) & 7], us = ((a >>> 12) & 4095) >> 2, n = (((b >>> 12) & 4095) >> 2) - us + 1;
          for (let i = 0; i < n; i++) { const p = timg.at + (us + i) * 2, q = (t.tmem * 8 + i * 8) & 4095; for (let j = 0; j < 8; j += 2) { self.tmem[q + j] = byte(p); self.tmem[q + j + 1] = byte(p + 1); } }
          touch(t.tmem * 8, n * 8); break;
        }
        case 0: case 0xe6: case 0xe7: case 0xe8: case 0xe9: case 0xea: case 0xeb: case 0xec: break;
        default: count('unknown ' + cmd.toString(16));
      }
    }
    flush();
    return { draws: draws.filter(Boolean), targets: [...targets], target: cimg.at, width: cimg.w };
  }

  // Artwork as 32-bit color, found again by what it looks like.
  texture(t, lut, byte) {
    const size = (m, c, lo, hi) => { const n = ((hi - lo) >> 2) + 1, p = m ? 1 << m : 0; return !p ? [Math.max(1, n), 'edge'] : c & 2 ? (n <= p && !(c & 1 && n > p) ? [Math.max(1, n), 'edge'] : [Math.min(n, 1024), 'edge']) : [p, c & 1 ? 'mirror' : 'repeat']; };
    const [w, wx] = size(t.ms, t.cs, t.us, t.ls), [h, wy] = size(t.mt, t.ct, t.ut, t.lt);
    if (w > 1024 || h > 1024 || w * h > 262144) { this.stats.huge = (this.stats.huge ?? 0) + 1; return null; }
    let st = 0; const from = t.tmem, rows = Math.min(h, t.mt ? 1 << t.mt : h); for (let i = 0; i < Math.max(1, rows * t.line); i++) st = Math.max(st, this.stamps[(from + i) & 511]); if (t.siz === 3) for (let i = 0; i < 512; i++) st = Math.max(st, this.stamps[i]);
    let pal = 0; if (t.fmt === 2 || lut) for (let i = 256; i < 512; i++) pal = Math.max(pal, this.stamps[i]);
    const quick = [t.fmt, t.siz, t.line, t.tmem, t.pal, t.cs, t.ms, t.ct, t.mt, w, h, lut, st, pal].join(), old = this.decoded.get(quick);
    if (old) return old;
    const m = this.tmem, px = new Uint8Array(w * h * 4), fold = (v, k, c) => { if (!k) return v; const p = 1 << k; return c & 1 && v & p ? p - 1 - (v & (p - 1)) : v & (p - 1); };
    const rgba16 = (v, o) => { const r = (v >> 11) & 31, g = (v >> 6) & 31, b = (v >> 1) & 31; px[o] = (r << 3) | (r >> 2); px[o + 1] = (g << 3) | (g >> 2); px[o + 2] = (b << 3) | (b >> 2); px[o + 3] = v & 1 ? 255 : 0; };
    const ia16 = (v, o) => { px[o] = px[o + 1] = px[o + 2] = v >> 8; px[o + 3] = v & 255; };
    for (let y = 0; y < h; y++) {
      const ty = fold(y, t.mt, t.ct), row = (t.tmem + ty * t.line) * 8, sw = ty & 1 ? 4 : 0;
      for (let x = 0; x < w; x++) {
        const tx = fold(x, t.ms, t.cs), o = (y * w + x) * 4;
        if (t.siz === 3) { const q = (((row >> 1) + tx) ^ (sw >> 1)) & 1023; px[o] = m[q * 2]; px[o + 1] = m[q * 2 + 1]; px[o + 2] = m[2048 + q * 2]; px[o + 3] = m[2048 + q * 2 + 1]; continue; }
        if (t.siz === 2) { const q = ((row + tx * 2) ^ sw) & 4095, v = (m[q] << 8) | m[q + 1]; if (t.fmt === 3) ia16(v, o); else rgba16(v, o); continue; }
        const b = m[((row + (t.siz ? tx : tx >> 1)) ^ sw) & 4095], v = t.siz ? b : tx & 1 ? b & 15 : b >> 4;
        if (t.fmt === 2 || (lut && t.fmt !== 3 && t.fmt !== 4)) { const q = 2048 + ((t.siz ? v : (t.pal << 4) | v) << 3), c = (m[q] << 8) | m[q + 1]; if (lut === 3) ia16(c, o); else rgba16(c, o); }
        else if (t.fmt === 3) { if (t.siz) { const i = v >> 4; px[o] = px[o + 1] = px[o + 2] = i * 17; px[o + 3] = (v & 15) * 17; } else { const i = v >> 1; px[o] = px[o + 1] = px[o + 2] = (i << 5) | (i << 2) | (i >> 1); px[o + 3] = v & 1 ? 255 : 0; } }
        else { const i = t.siz ? v : v * 17; px[o] = px[o + 1] = px[o + 2] = px[o + 3] = i; }
      }
    }
    const key = w + 'x' + h + wx + wy + Buffer.from(px.buffer).toString('latin1'); let found = this.textures.get(key);
    if (!found) this.textures.set(key, found = { id: this.textures.size, w, h, wx, wy, px });
    if (this.decoded.size > 4000) this.decoded.clear();
    this.decoded.set(quick, found); return found;
  }

  finish(b) {
    const { cur } = b, { s } = cur;
    const place = cur.tiles.map(q => { if (!q) return null; const { t, tile } = q, sh = n => (n > 10 ? 2 ** (16 - n) : 1 / 2 ** n); return [sh(tile.ss), sh(tile.st), -tile.us / 4, -tile.ut / 4]; });
    const out = { s, prim: cur.prim, primf: cur.primf, env: cur.env, fog: cur.fog, blend: cur.blend, scissor: cur.scissor, place, art: cur.tiles.map(q => q && q.t), target: cur.target };
    if (b.rect) return { ...out, rect: b.rect, uv: b.uv };
    const v = new Int32Array(b.verts.length * 7); b.verts.forEach((q, i) => v.set(q, i * 7));
    const key = Buffer.from(v.buffer).toString('latin1') + '|' + b.tris.join(); let mesh = this.meshes.get(key);
    if (!mesh) this.meshes.set(key, mesh = { id: this.meshes.size, v, tris: b.tris, n: b.verts.length });
    return { ...out, mesh, mats: b.mats, P: b.P, view: b.view, scale: b.texture.on ? [b.texture.s / 32, b.texture.t / 32] : [0, 0], fogz: s.fogz ? [b.fogm, b.fogo] : null, lights: b.lights };
  }
}
function fill565(f, c) { if (c.siz === 3) return f; const v = f >>> 16, r = (v >> 11) & 31, g = (v >> 6) & 31, b = (v >> 1) & 31; return ((((r << 3) | (r >> 2)) << 24) | (((g << 3) | (g >> 2)) << 16) | (((b << 3) | (b >> 2)) << 8) | 255) >>> 0; }
