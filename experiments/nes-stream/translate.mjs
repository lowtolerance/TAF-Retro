// SPDX-License-Identifier: GPL-2.0-or-later
// Server side only: turn what the NES chips did into general engine terms, then check the result against the real picture.
import { SoundChip } from './sound-chip.mjs';

export const setup = (colors, tick = 16) => ({
  size: [256, 240], page: [32, 30], pages: 4, block: 2, depth: 2, banks: 512, palette: 32, sprites: 64, colors,
  sound: {
    clock: 19687500 / 11, rate: 48000, tick,
    waves: [[1, 0, 0, 0, 0, 0, 0, 0], [1, 1, 0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1, 0, 0], Array.from({ length: 32 }, (_, i) => 3 * (i & 16 ? i & 15 : 15 - (i & 15))), [1]],
    voices: [{ bus: 0, pos: 0 }, { bus: 0, pos: 0 }, { bus: 1, wave: 4 }, { bus: 1, noise: true, reg: 0x4000, bit: 13 }, { bus: 1, wave: 5 }],
    buses: [Array.from({ length: 31 }, (_, n) => (n ? (1024 * 95.52) / (8128 / n + 100) : 0)), Array.from({ length: 203 }, (_, n) => (n ? (1024 * 163.67) / (24329 / n + 100) : 0))],
    filters: [94 / 48000, 24 / 48000], gain: -36,
  },
});

export class Listener extends SoundChip {
  was = Array.from({ length: 5 }, () => [0, 0, 0]); events = []; tick = 16;
  constructor() { super(150); this.given = true; this.was[2][2] = 4; this.was[3][2] = 13; this.was[4][2] = 5; }
  note() {
    const t = Math.round(this.now / this.tick), { p, env } = this, set = (v, now) => now.forEach((x, f) => { if (x !== this.was[v][f]) { this.events.push([t, v, f, x]); this.was[v][f] = x; } });
    for (let x = 0; x < 2; x++) {
      const f = this.f[x], s = p[x * 4 + 1], E = env[x], on = f >= 8 && f <= 0x7ff && this.len[x] && (s & 8 || !(((f >> (s & 7)) + f) & 0x800));
      const vol = on ? (E.m & 1 ? E.s : E.v) : 0;
      // A silent voice keeps its last pitch and shape, so nothing is sent for changes nobody can hear.
      set(x, this.strict ? [on ? (f + 1) * 2 : 0, vol, p[x * 4] >> 6] : vol ? [(f + 1) * 2, vol, p[x * 4] >> 6] : [this.was[x][0], 0, this.was[x][2]]);
      if (this.reset?.[x]) { this.events.push([t, x, 3, 7]); this.reset[x] = false; }
    }
    const per = (p[10] | ((p[11] & 7) << 8)) + 1;
    const sings = this.len[2] && this.tc && per > 4;
    set(2, [sings ? per : 0, sings ? 1 : this.was[2][1], 4]);
    const E = env[2], vol = this.len[3] ? (E.m & 1 ? E.s : E.v) * 2 : 0;
    set(3, this.strict ? [this.len[3] ? NOISE[p[14] & 15] : 0, vol, p[14] & 128 ? 8 : 13] : vol ? [NOISE[p[14] & 15], vol, p[14] & 128 ? 8 : 13] : [this.was[3][0], 0, this.was[3][2]]);
    set(4, [0, this.dac, 5]);
  }
  write(r, v) { super.write(r, v); if (r < 8 && (r & 3) === 3) (this.reset ??= [false, false])[r >> 2] = true; }
  to(t) { this.note(); super.to(t); }
  rest() { super.rest(); if (this.dac !== this.was[4][1]) this.note(); }
}
const NOISE = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068];

export class NesTranslator {
  chr = new Uint8Array(8192); nt = new Uint8Array(2048); pal = new Uint8Array(32); oam = new Uint8Array(256); map = [0, 0, 1, 1];
  known = new Map(); slots = 0; sound = new Listener();
  stats = { patched: 0, split: 0, frames: 0 };
  // link: bytes a frame the connection can carry. Spare room is used to send artwork early.
  constructor({ Engine, Encoder, quantize, colors, link = 100, tick = 16 }) {
    this.setup = setup(colors, tick); this.sound.tick = tick; this.view = new Engine(this.setup); this.encoder = new Encoder(); this.quantize = quantize; this.link = link;
  }

  frame(ev, sound, want) {
    const { view } = this, segments = this.#read(ev), uploads = [];
    const s = this.sound;
    s.events = []; s.strict = this.strict;
    s.frame(sound.ev, sound.total);
    let total = sound.total;
    if (this.followClock) { // For comparison only: lose the same fractions of a cycle the emulator's sound code loses.
      const TS = Math.floor(Math.floor((19687500 * 65536) / 11) / (48000 * 16)), carry = this.carry ?? 0, end = Math.floor(((sound.total + (this.o ?? 0)) * 65536) / TS);
      this.exact = (this.exact ?? 0) + ((end - carry) * TS) / 65536; total = Math.round(this.exact) - (this.sent ?? 0); this.sent = Math.round(this.exact);
      this.carry = end & 15; this.o = Math.floor((TS * this.carry) / 65536);
    }
    const heard = { total, events: s.events.map(([t, ...e]) => [Math.min(t, Math.floor(total / s.tick)), ...e]) };
    const before = this.#copy();
    // First try the simple way: every change made before the picture starts.
    const last = segments.at(-1);
    let ops = this.#ops(segments.map(x => ({ ...x, mem: last.mem }))), need = ops.map(o => o.need);
    let groups = [[...uploads, ...this.#sync(last.mem, need, last.pal, uploads)]], list = this.quantize(ops.map(o => o.op), 1, 256, 240);
    view.draw(groups, list);
    let bad = this.#wrong(want);
    if (bad.count && segments.length > 1) {
      // Then in the order the game did it, partway down the screen.
      const alt = this.#copy(), wasBad = bad, was = [groups, list], up2 = groups[0].filter(e => e.k === 'tiles');
      this.#restore(before);
      const g2 = [], l2 = [];
      segments.forEach((x, i) => {
        const o = this.#ops([x]);
        if (!o.length) return;
        const g = this.#sync(x.mem, o.map(v => v.need), x.pal, []);
        if (!g2.length) g2.push([...up2, ...g]);
        else if (g.length) { g2.push(g); l2.push(['mark']); }
        g.forEach(e => view.edit(e));
        l2.push(...o.map(v => v.op));
      });
      this.#restore(before);
      const q2 = this.quantize(l2, 1, 256, 240);
      view.draw(g2, q2);
      bad = this.#wrong(want);
      if (bad.count < wasBad.count) { [groups, list] = [g2, q2]; this.stats.split++; }
      else { this.#restore(alt); [groups, list] = was; bad = wasBad; }
    }
    this.stats.frames++;
    if (bad.count) this.stats.patched++;
    this.stats.pixels = (this.stats.pixels ?? 0) + bad.count;
    let packet = { groups, list, patches: bad.runs, sound: heard };
    const size = this.encoder.frame(packet, false).length;
    if (size < this.link) {
      const extra = this.#early(last.mem, (this.link - size) * 1.2);
      if (extra.length) { extra.forEach(e => view.edit(e)); packet = { ...packet, groups: [...groups, extra] }; if (groups.length === packet.groups.length - 1) packet.list = [...list, [0]]; }
    }
    return this.encoder.frame(packet);
  }

  // Split the frame wherever video memory changed. Each piece has its lines and the memory they saw.
  #read(ev) {
    const out = [];
    let dirty = true, cur, line;
    for (const [k, b] of ev) {
      if (k === 77) { [this.nt, this.pal, this.oam, this.chr][b[0]].set(b.subarray(4, 4 + b[3]), b[1] | (b[2] << 8)); dirty = true; }
      else if (k === 78) { this.map = [...b]; dirty = true; }
      else if (k === 66 && !b[1]) {
        if (dirty) { out.push((cur = { mem: { chr: this.chr.slice(), nt: this.nt.slice(), oam: this.oam.slice(), map: this.map, base: this.pal.slice() }, lines: [] })); dirty = false; }
        cur.lines.push((line = { l: b[0], v: b[3] | (b[4] << 8), x: b[5], c: b[6], m: b[7], s: this.sc ?? 0 }));
      } else if (k === 83) { this.sc = b[1]; if (line) line.next = b[1]; }
    }
    if (!out.length) out.push({ mem: { chr: this.chr.slice(), nt: this.nt.slice(), oam: this.oam.slice(), map: this.map, base: this.pal.slice() }, lines: [], blank: true });
    for (const s of out) s.pal = Array.from({ length: 32 }, (_, i) => shade(s.mem.base[i & 3 ? i : 0], s.lines[0]?.m ?? 0));
    return out;
  }

  #ops(segments) {
    const tiles = [], sprites = [];
    for (const { mem, lines, blank } of segments) {
      if (blank) { tiles.push({ op: ['fill', 0, 240, 128] }); continue; }
      const pages = mem.map.reduce((n, p, i) => n | (p << (i * 4)), 0);
      for (const { l, v, x, c, m, s } of lines) {
        const p = tiles.at(-1), q = sprites.at(-1);
        if (m & 8) {
          const sx = ((v >> 10) & 1) * 256 + (v & 31) * 8 + x, sy = (((v >> 11) & 1) * 240 + ((v >> 5) & 31) * 8 + ((v >> 12) & 7)) % 480, bank = c & 16 ? 256 : 0, clip = m & 2 ? 0 : 8;
          if (p?.op[0] === 'tiles' && p.mem === mem && p.op[4] === l && p.op[1] === bank && p.op[5] === sx && p.op[7] === clip && p.op[8] === pages && (p.op[6] + l - p.op[3]) % 480 === sy) p.op[4]++;
          else { const o = { op: ['tiles', bank, 0, l, l + 1, sx, sy, clip, pages], mem }; o.need = o; tiles.push(o); }
        } else {
          const color = shade(mem.base[0], m);
          if (p?.op[0] === 'fill' && p.op[2] === l && p.op[3] === color) p.op[2]++; else tiles.push({ op: ['fill', l, l + 1, color] });
        }
        if (m & 16 && l) {
          const tall = s & 32 ? 2 : 1, bank = tall === 1 && s & 8 ? 256 : 0, clip = m & 4 ? 0 : 8;
          if (q && q.mem === mem && q.op[4] === l && q.op[1] === bank && q.op[5] === tall && q.op[7] === clip) q.op[4]++;
          else { const o = { op: ['sprites', bank, 16, l, l + 1, tall, 8, clip], mem }; o.need = o; sprites.push(o); }
        }
      }
    }
    return [...tiles, ...sprites];
  }

  #slot(chr, n, uploads) {
    const raw = chr.subarray(n * 16, n * 16 + 16), key = Buffer.from(raw).toString('latin1');
    let at = this.known.get(key);
    if (at !== undefined) return at;
    if (this.slots < 8192) at = this.slots++;
    else { const live = new Set(this.view.bank); for (const [k, v] of this.known) if (!live.has(v)) { this.known.delete(k); at = v; break; } }
    this.known.set(key, at);
    const px = new Uint8Array(64);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) px[y * 8 + x] = ((raw[y] >> (7 - x)) & 1) | (((raw[y + 8] >> (7 - x)) & 1) << 1);
    const e = { k: 'tiles', at, data: [px] }, p = uploads.at(-1);
    this.view.edit(e);
    if (p && p.at + p.data.length === at) p.data.push(px); else uploads.push(e);
    return at;
  }

  // Only what this picture shows has to be right.
  #sync(mem, needs, pal, uploads) {
    const { view } = this, cells = new Set(), tiles = new Set(), out = [];
    let tall = 0, bank = 0;
    for (const n of needs) if (n?.op[0] === 'tiles') {
      const [, bk, , y0, y1, x, y, , pages] = n.op;
      for (let r = y >> 3, e = (y + y1 - y0 - 1) >> 3; r <= e; r++) for (let c = x >> 3; c <= (x + 255) >> 3; c++) {
        const row = r % 60, col = c & 63, at = ((pages >> (((row / 30) | 0) * 8 + (col >> 5) * 4)) & 15) * 960 + (row % 30) * 32 + (col & 31);
        cells.add(at); tiles.add(bk + mem.nt[((at / 960) | 0) * 1024 + (at % 960)]);
      }
    } else if (n?.op[0] === 'sprites') { tall = n.op[5]; bank = n.op[1]; }
    // Sprites that cannot be seen are parked below the screen and otherwise left alone.
    const sp = [];
    if (tall) for (let i = 0; i < 64; i++) {
      const [y, t, a, x] = mem.oam.subarray(i * 4, i * 4 + 4), old = view.sprites[i], shown = y < 239;
      const tile = tall === 2 ? ((t & 1) << 8) + (t & 254) : t, now = shown ? [x, y + 1, tile, (a & 3) | (a & 64 ? 16 : 0) | (a & 128 ? 32 : 0) | (a & 32 ? 64 : 0)] : [old[0], old[1] < 240 ? 240 : old[1], old[2], old[3]];
      if (shown) for (let j = 0; j < tall; j++) tiles.add(bank + tile + j);
      const d = now.map((v, j) => v - old[j]);
      if (d.some(Boolean)) sp.push([i, d]);
    }
    const banks = [];
    for (const n of [...tiles].sort((a, b) => a - b)) {
      const at = this.#slot(mem.chr, n, uploads), p = banks.at(-1);
      if (view.bank[n] === at) continue;
      if (p && p.at + p.n === n && p.slot + p.n === at) p.n++; else banks.push({ k: 'bank', at: n, slot: at, n: 1 });
    }
    if (uploads.length) out.push(...uploads.splice(0));
    out.push(...banks, ...this.#cells(mem, cells));
    if (needs.some(Boolean)) out.push(...runs(pal, view.palette).map(([at, data]) => ({ k: 'palette', at, data })));
    if (sp.length) out.push({ k: 'sprites', data: sp });
    return out;
  }

  #cells(mem, wanted, most = Infinity) {
    const { view } = this, cells = [new Map(), new Map()], attrs = [new Map(), new Map()];
    for (const at of wanted) {
      const page = (at / 960) | 0, y = ((at % 960) / 32) | 0, x = at & 31, t = mem.nt[page * 1024 + (at % 960)], a = (mem.nt[page * 1024 + 960 + (y >> 2) * 8 + (x >> 2)] >> ((x & 2) + (y & 2) * 2)) & 3;
      if (view.cells[at] !== t && most-- > 0) cells[page].set(y * 32 + x, t);
      const b = (y >> 1) * 16 + (x >> 1);
      if (view.attrs[page * 240 + b] !== a && !attrs[page].has(b) && most-- > 0) attrs[page].set(b, a);
    }
    return [0, 1].flatMap(p => [...boxes(cells[p], 32, 30).map(e => ({ k: 'cells', page: p, ...e })), ...boxes(attrs[p], 16, 15).map(e => ({ k: 'attrs', page: p, ...e }))]);
  }

  // Use spare room for things the picture does not need yet.
  #early(mem, room) {
    const { view } = this, out = this.#cells(mem, Array.from({ length: 1920 }, (_, i) => i), room | 0);
    room -= out.reduce((n, e) => n + 5 + e.data.length, 0);
    const uploads = [], banks = [];
    for (let n = 0; n < 512 && room > 8; n++) {
      const had = this.slots, at = this.#slot(mem.chr, n, uploads), p = banks.at(-1);
      if (this.slots !== had) room -= 14;
      if (view.bank[n] === at) continue;
      if (p && p.at + p.n === n && p.slot + p.n === at) p.n++; else { banks.push({ k: 'bank', at: n, slot: at, n: 1 }); room -= 4; }
    }
    return [...uploads, ...banks, ...out];
  }

  #wrong(want) {
    const { b } = this.view.g, { colors } = this.view, runs = [];
    let count = 0;
    for (let i = 0; i < 61440; i++) if (b[i] !== colors[want[i]]) {
      count++;
      const p = runs.at(-1);
      if (p && i - (p[0] + p[1].length) < 3) { while (p[0] + p[1].length <= i) p[1].push(want[p[0] + p[1].length]); } else runs.push([i, [want[i]]]);
    }
    return { count, runs };
  }
  #copy() { const v = this.view; return [v.cells.slice(), v.attrs.slice(), v.bank.slice(), v.palette.slice(), v.sprites.map(s => [...s])]; }
  #restore([a, b, c, d, e]) { const v = this.view; v.cells.set(a); v.attrs.set(b); v.bank.set(c); v.palette.set(d); v.sprites = e.map(s => [...s]); }
}

// The color the TV shows, in the same form the emulator writes it: gray mode and the three tint switches applied.
const shade = (c, m) => { const e = m >> 5; return (c & (m & 0x18 && m & 1 ? 0x30 : 0xff) & (e === 7 || !e ? 0x3f : 0xff)) | (e === 7 ? 0xc0 : e ? 0x40 : 0x80); };
function runs(now, old) {
  const out = [];
  now.forEach((v, i) => { if (v === old[i]) return; const p = out.at(-1); if (p && i - (p[0] + p[1].length) < 2) { while (p[0] + p[1].length <= i) p[1].push(now[p[0] + p[1].length]); } else out.push([i, [v]]); });
  return out;
}
// Cover changed squares with rectangles, longest side first, since games draw in rows, columns and blocks.
function boxes(m, W, H) {
  const out = [];
  while (m.size) {
    const at = Math.min(...m.keys()), x = at % W, y = (at / W) | 0, has = (i, j) => i < W && j < H && m.has(j * W + i);
    let w = 1, h = 1;
    while (has(x + w, y)) w++;
    while (has(x, y + h)) h++;
    const row = j => { for (let i = 0; i < w; i++) if (!has(x + i, j)) return false; return true; }, col = i => { for (let j = 0; j < h; j++) if (!has(i, y + j)) return false; return true; };
    if (h > w) { w = 1; while (col(x + w)) w++; } else { h = 1; while (row(y + h)) h++; }
    const data = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { data.push(m.get((y + j) * W + x + i)); m.delete((y + j) * W + x + i); }
    out.push({ x, y, w, h, data });
  }
  return out;
}
