// SPDX-License-Identifier: GPL-2.0-or-later
// PlayStation to the general engine: drawing commands become shapes, projected points become camera moves, voices become notes.
// This half runs on the server only. The client never learns which console it is showing.
import { Follower, Library, Notes, Resampler, Stream, pack } from '../general-stream/pack.mjs';
const rgb = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255], s11 = v => (v << 21) >> 21;
export class Commands {
  constructor() { this.page = 0; this.win = [255, 0, 255, 0]; this.p = [6, 0, 0, 1023, 511, 0, 0, 0, 0]; this.sent = ''; }
  /** words to shapes, added to out */
  run(w, out) {
    let i = 0; const put = (l, rest, xy) => { const k = this.p.join(); if (k !== this.sent && l[0] && l[0] !== 5) { this.sent = k; out.push({ l: [...this.p], rest: [], xy: [] }); } out.push({ l, rest, xy }); };
    const look = (k, c, clut, tex, dither, smooth) => { const g = this.page, deep = tex ? [4, 8, 16, 16][(g >> 7) & 3] : 0; return [k, c & 2 ? ((g >> 5) & 3) + 1 : 0, dither && (g >> 9) & 1 ? 1 : 0, deep, tex ? c & 1 : 0, tex ? (g & 15) * 64 : 0, tex ? ((g >> 4) & 1) * 256 : 0, deep && deep < 16 ? (clut & 63) * 16 : 0, deep && deep < 16 ? (clut >> 6) & 511 : 0, ...(tex ? this.win : [0, 0, 0, 0]), smooth ? 1 : 0]; };
    while (i < w.length) {
      const v = w[i], c = v >>> 24;
      if (c === 2) { put([0], [((v >> 3) & 31) | (((v >> 11) & 31) << 5) | (((v >> 19) & 31) << 10)], [w[i + 1] & 0x3f0, (w[i + 1] >> 16) & 511, ((w[i + 2] & 1023) + 15) & ~15, (w[i + 2] >> 16) & 511]); i += 3; }
      else if (c >= 0x20 && c < 0x40) {
        const n = c & 8 ? 4 : 3, C = [], T = [], P = [], tex = c & 4, smooth = c & 16; let clut = 0; C.push(...rgb(v)); i++;
        for (let k = 0; k < n; k++) { if (k && smooth) C.push(...rgb(w[i++])); P.push(s11(w[i]), s11(w[i++] >> 16)); if (tex) { const q = w[i++]; T.push(q & 255, (q >> 8) & 255); if (k === 0) clut = q >>> 16; if (k === 1) this.page = (this.page & ~0x9ff) | ((q >>> 16) & 0x9ff); } }
        // An untinted texture does not use its color.
        if (tex && c & 1) C.fill(128); const s = smooth && !(tex && c & 1); put(look(n, c, clut, tex, s || (tex && !(c & 1)), s), [...(s ? C : C.slice(0, 3)), ...T], P);
      } else if (c >= 0x40 && c < 0x60) {
        let a = rgb(v), p = [s11(w[i + 1]), s11(w[i + 1] >> 16)]; i += 2; const s = c & 16;
        do { let b = a; if (s) b = rgb(w[i++]); const q = [s11(w[i]), s11(w[i++] >> 16)]; put(look(2, c, 0, 0, 1, s), s ? [...a, ...b] : a, [...p, ...q]); p = q; a = b; } while (c & 8 && i < w.length && (w[i] & 0xf000f000) >>> 0 !== 0x50005000); if (c & 8) i++;
      } else if (c >= 0x60 && c < 0x80) {
        const P = [s11(w[i + 1]), s11(w[i + 1] >> 16)], T = [], tex = c & 4; i += 2; let clut = 0; if (tex) { const q = w[i++]; T.push(q & 255, (q >> 8) & 255); clut = q >>> 16; }
        const z = (c >> 3) & 3; if (z) P.push(...Array(2).fill([0, 1, 8, 16][z])); else { P.push(w[i] & 1023, (w[i] >> 16) & 511); i++; }
        put(look(1, c, clut, tex, 0, 0), [...(tex && c & 1 ? [128, 128, 128] : rgb(v)), ...T], P);
      } else {
        const p = this.p;
        if (c === 0xe1) this.page = v & 0x3fff; else if (c === 0xe2) { const a = v & 31, b = (v >> 5) & 31; this.win = [~(a * 8) & 255, ((v >> 10) & a) * 8, ~(b * 8) & 255, ((v >> 15) & b) * 8]; }
        else if (c === 0xe3) { p[1] = v & 1023; p[2] = (v >> 10) & 511; } else if (c === 0xe4) { p[3] = v & 1023; p[4] = (v >> 10) & 511; } else if (c === 0xe5) { p[5] = s11(v); p[6] = s11(v >> 11); } else if (c === 0xe6) { p[7] = v & 1; p[8] = (v >> 1) & 1; } i++;
      }
    }
  }
  copy([a, b, c], out) { const k = this.p.join(); if (k !== this.sent) { this.sent = k; out.push({ l: [...this.p], rest: [], xy: [] }); } out.push({ l: [5], rest: [], xy: [a & 1023, (a >> 16) & 511, b & 1023, (b >> 16) & 511, ((c - 1) & 1023) + 1, (((c >> 16) - 1) & 511) + 1] }); }
}

const FILTER = [[0, 0], [60, 0], [115, -52], [98, -55], [122, -60]];
/** The console's 16-byte blocks to samples. */
export function decode(d) {
  const out = new Int16Array((d.length >> 4) * 28); let a = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { const shift = d[i] & 15, [f, g] = FILTER[d[i] >> 4] ?? [0, 0]; for (let k = 0; k < 28; k++) { const q = (d[i + 2 + (k >> 1)] >> (k & 1 ? 4 : 0)) & 15, v = Math.max(-32768, Math.min(32767, (((q << 28) >> 16) >> (shift > 12 ? 9 : shift)) + ((a * f + b * g) >> 6))); out[n++] = v; b = a; a = v; } }
  return out;
}
// Reverb registers to the player's hall. Places count samples at half the rate.
function hall(r) {
  const s = i => (r[i] << 16) >> 16, m = i => r[i] * 4, on = r[35] && r[34] > 0x200, size = 0x40000 - r[34] * 4;
  return { k: 'hall', size: on ? size : 0, out: [s(32), s(33)], into: [s(30), s(31)], damp: s(2), wall: s(7), comb: [3, 4, 5, 6].map(s), pass: [s(8), s(9)], gap: [m(0), m(1)],
    near: [m(10), m(11)], nearFrom: [m(16), m(17)], cross: [m(18), m(19)], crossFrom: [m(25), m(24)], combs: [12, 13, 14, 15, 20, 21, 22, 23].map(m), passes: [26, 27, 28, 29].map(m) };
}
/** What the sound chip's voices do, as notes for the general player. */
export class Sound {
  notes = new Notes(); library; level = new Array(24).fill(0);
  // Disc music leaves as a compressed stream of one side at 48,000 samples a second.
  constructor(room, encode) { this.stream = new Stream(encode); this.fit = new Resampler(44100, 48000); this.library = new Library(room, encode?.clip); this.follow = this.level.map((_, v) => new Follower((t, f, x) => this.notes.send(t, v, f, x, f === 2))); }
  static setup = { rate: 44100, samples: 24, gain: 1 };
  static disc = { sides: 1, gain: 1, wait: 1200, rate: 48000 };
  frame(ev, total, room) {
    if (room !== undefined) this.library.room = room;
    const steps = this.level.map(() => []), edits = [];
    for (const [k, v, a, b, t] of ev) {
      if (k === 'start') { const n = this.recording(a, b); this.library.want(n - 1); this.notes.send(t, v, 0, n, true); }
      else if (k === 'hall') { const h = hall(v); this.hallAt = h.size ? 0x80000 - h.size * 2 : 0x80000; edits.push(h); } else if (k === 'sounds') this.early(v, a); else if (k === 'disc') { const one = []; for (let i = 0; i < v.length; i += 2) one.push((v[i] + v[i + 1]) / 2); edits.push(...this.stream.take(this.fit.run(one).map(Math.round))); } else if (k === 'voice') { const at = b; this.notes.send(at, v, 1, a.step >> 4); this.notes.send(at, v, 4, Math.round(a.L / 128)); this.notes.send(at, v, 5, Math.round(a.R / 128)); this.notes.send(at, v, 6, (a.flags & 1) << 1 | ((a.flags >> 1) & 1)); steps[v].push([at, a.level / 32768]); }
    }
    for (let v = 0; v < 24; v++) { const s = steps[v]; let i = 0, g = this.level[v]; const curve = new Float32Array(total); for (let t = 0; t < total; t++) { while (i < s.length && s[i][0] <= t) g = s[i++][1]; const n = s[i]; curve[t] = n && i ? g + ((n[1] - g) * (t - s[i - 1][0])) / (n[0] - s[i - 1][0]) : g; } this.level[v] = g; this.follow[v].frame(t => curve[t], total); }
    return { edits: [...edits, ...this.library.take()], notes: this.notes.take(total) };
  }
  memory = new Uint8Array(0x80000);
  // Recordings are loaded long before they are played. Find where each ends by its flags, and send it when there is room to spare.
  early(at, data) {
    const m = this.memory; m.set(data, at); if (at + data.length > this.hallAt) return;
    let from = at; while (from > 0x1000 && !(m[from - 15] & 1) && at - from < 0x10000 && m.subarray(from - 16, from).some(v => v)) from -= 16;
    for (let i = from; i < at + data.length; i += 16) {
      if (!(m[i + 1] & 1)) continue;
      let loop = -1, start = from; while (start < i && !m.subarray(start, start + 16).some(v => v)) start += 16; from = i + 16;
      for (const s of new Set([from - 16 - (i - start), start])) if (i - s >= 64 && i - s < 0x10000) { loop = -1; if (m[i + 1] & 2) for (let k = s; k <= i; k += 16) if (m[k + 1] & 4) loop = k - s; if (!(m[i + 1] & 2) || loop >= 0) this.recording(m.slice(s, i + 16), loop); }
    }
  }
  hallAt = 0x80000;
  recording(d, loop) {
    return this.library.id(Buffer.from(d).toString('latin1') + loop, () => { const pcm = decode(d), at = loop < 0 ? -1 : (loop / 16) * 28; let all = pcm;
      // The player's blocks hold 16 samples, so a loop is repeated until it ends on a block.
      if (at >= 0) { const L = pcm.length - at; let n = 1; while ((L * n) % 16) n++; const lead = (16 - (at % 16)) % 16; all = new Int16Array(at + lead + L * n); for (let i = 0; i < all.length; i++) all[i] = pcm[i < pcm.length ? i : at + ((i - at) % L)]; return { data: pack(all).data, loop: at + lead }; }
      return this.library.encode && all.length > 2000 ? { pcm: all } : { data: pack(all).data, loop: -1 }; });
  }
}

const S = 256;
export const setup = (w = 320, h = 240) => ({
  size: [w, h], surfaces: [[1024, 512]], player: Sound.setup, stream: Sound.disc,
  // Memory holds red, green and blue in five bits each. The top bit only marks a pixel, so it does not change the color.
  colors: Array.from({ length: 65536 }, (_, i) => [0, 5, 10].reduce((c, s) => (c << 8) | ((((i >> s) & 31) * 255) / 31 + 0.5), 0)),
});
// Games that light every corner by itself change the lamps each time. Sending those costs more than the colors, so only shared lamps count.
const SHARED = 24;
/** Follows the console's video memory. All of it is compared with the emulator after each frame, because anything drawn can be a texture later. */
export class PsxTranslator {
  commands = new Commands(); hits = [new Map(), new Map(), new Map()]; lights = [new Map(), new Map(), new Map()]; clock = 0;
  stats = { frames: 0, repaired: 0, pixels: 0, shapes: 0, seen3d: 0, corners: 0, sound: 0 };
  constructor({ Engine, Encoder, quantize, repaint, Out, width, height, room, encode }) {
    this.Out = Out;
    this.setup = setup(width, height); this.view = new Engine(this.setup); this.view.raw = true; this.encoder = new Encoder({}); this.quantize = quantize; this.repaint = repaint; this.sound = new Sound(room, encode);
  }
  // Several 3D points can land on one pixel. A game works out the corners of a shape one after another, so take the ones made closest together.
  // The same goes for its colors.
  together(s, ages) {
    const { near } = s, close = (list, t) => list.reduce((a, b) => (Math.abs(b.at(-1) - t) < Math.abs(a.at(-1) - t) ? b : a));
    if (near.every(a => a.length) && near.some(a => a.length > 1)) {
      let best = Infinity, pick; for (const a of near[0]) { const c = near.map((l, i) => (i ? close(l, a[2] + i) : a)), d = c.reduce((n, b, i) => n + Math.abs(b[2] - a[2] - i), 0); if (d < best) { best = d; pick = c; } }
      s.near = near.map((a, i) => [pick[i], ...a]);
    }
    if (!this.lights.some(m => m.size)) return;
    const found = Array.from({ length: s.l[13] ? near.length : 1 }, (_, c) => { const v = s.rest[c * 3] | (s.rest[c * 3 + 1] << 8) | (s.rest[c * 3 + 2] << 16); return ages.map(n => this.lights[n]).find(h => h.has(v))?.get(v) ?? []; });
    if (!found[0].length || !s.near[0].length) { s.lit = found; return; }
    const first = close(found[0], s.near.at(-1)[0]?.[2] ?? s.near[0][0][2] + near.length - 1); s.lit = found.map((a, c) => (a.length > 1 ? [close(a, first[3] + c), ...a] : a));
  }
  frame({ ev, time, screen, vram }) {
    const { view, hits, lights, stats } = this, [s] = view.surfaces, { coder } = view.shapes(0), edits = [], add = e => { view.edit(e); edits.push(e); };
    let list = [];
    const shared = new Map(); for (const [k, v] of ev) if (k === 'light') shared.set(v, (shared.get(v) ?? 0) + 1);
    const flush = () => {
      if (!list.length) return;
      // Shapes are often drawn a frame after their points were worked out. Go by the frame that explains the most corners.
      const each = f => { for (const { l: [k], xy } of list) if (k > 0 && k < 5) for (let c = 0; c < (k === 1 ? 1 : k); c++) f((xy[c * 2] & 65535) * 65536 + (xy[c * 2 + 1] & 65535)); }, score = [0, 0, 0]; each(i => hits.forEach((h, n) => (score[n] += h.has(i) ? 1 : 0)));
      const ages = [0, 1, 2].sort((a, b) => score[b] - score[a] || a - b), order = ages.map(n => hits[n]), at = i => order.find(h => h.has(i))?.get(i) ?? [];
      for (const s of list) { const k = s.l[0]; if (k > 0 && k < 5) { s.near = Array.from({ length: k === 1 ? 1 : k }, (_, c) => { const i = (s.xy[c * 2] & 65535) * 65536 + (s.xy[c * 2 + 1] & 65535); return at(i); }); stats.corners += s.near.length; stats.seen3d += s.near.filter(n => n.length).length;
        this.together(s, ages); } }
      const o = new this.Out(), drawn = coder.write(o, list); stats.shapes += list.length; add({ k: 'shapes', at: 0, bytes: o.b, list: drawn }); list = [];
    };
    const match = want => { const e = this.repaint(view.surfaces, 0, want); if (e) add(e); return e; };
    for (const [k, ...a] of ev) {
      if (k === 'draw') this.commands.run(a[0], list);
      else if (k === 'copy') this.commands.copy(a[0], list);
      else if (k === 'light') { if (shared.get(a[0]) < SHARED) continue; const h = lights[0], t = h.get(a[3]), e = [a[0], a[1], a[2], this.clock++]; if (!t) h.set(a[3], [e]); else if (t.length < 400) t.push(e); }
      else if (k === 'point') { const h = hits[0], i = (a[2] & 65535) * 65536 + (a[2] >>> 16), t = h.get(i), e = [a[0], a[1], this.clock++]; if (!t) h.set(i, [e]); else if (t.length < 40) t.push(e); }
      else if (k === 'upload') { flush(); const [x, y, w, h, d] = a, want = s.b.slice(); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) want[((y + j) & 511) * 1024 + ((x + i) & 1023)] = d[j * w + i]; match(want); }
    }
    flush(); this.hits = [new Map(), hits[0], hits[1]]; this.lights = [new Map(), lights[0], lights[1]]; stats.frames++;
    const before = s.b.slice(), late = match(vram); if (late) { stats.repaired++; for (let i = 0; i < before.length; i++) if (before[i] !== vram[i]) stats.pixels++; }
    const heard = this.sound.frame(ev, time, this.spare), [W, H] = this.setup.size, { x, y, w, h, status } = screen, off = status & (1 << 23) || !w || !h;
    const show = off ? ['fill', 0, H, 0] : ['sheet', 0, -1, 0, H, x * S, y * S, Math.round((w * S) / W), 0, 0, Math.round((h * S) / H), 1, -1, 0, 0, 0];
    const packet = this.encoder.frame({ groups: [[...edits, ...heard.edits]], list: this.quantize([show], 1, W, H), notes: heard.notes });
    // Recordings that nobody has asked for yet use only what is free on a modem, once everything before them has gone out.
    this.queue = Math.max(0, (this.queue ?? 0) - 100) + packet.length + 3;
    this.spare = this.queue > 115 ? 0 : Math.max(0, Math.min(90, 95 - packet.length + heard.edits.reduce((n, e) => n + (e.k === 'sample' || e.k === 'clip' ? e.data.length : 0), 0))); return packet;
  }
}
