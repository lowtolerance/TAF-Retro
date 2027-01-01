// SPDX-License-Identifier: GPL-2.0-or-later
// Turns a tap log into packets, one per picture. Everything the Amiga knows lives here, not in the client.
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { Client, raster, OP, F, BAND, B, WIDTH, LEFT, LINES, EDGE } from './draw.js';
class Writer { constructor() { this.b = []; } u(v) { while (v > 127) { this.b.push(v % 128 | 128); v = Math.floor(v / 128); } this.b.push(v); } s(v) { this.u(v < 0 ? -v * 2 - 1 : v * 2); } raw(d) { for (const v of d) this.b.push(v); } get length() { return this.b.length; } }
const LAST = [OP.A, OP.B, OP.C, OP.D];
export class Encoder {
  constructor(size = 1 << 20) {
    this.size = size; this.mask = size - 1 & ~1; this.truth = new Uint8Array(size); this.copy = new Uint8Array(size); this.client = new Client(size); this.window = Buffer.alloc(0); this.steps = new Int32Array(2000); this.ats = []; this.last = []; this.reading = [];
    this.old = new Int32Array(OP.count); this.sent = [[], []]; this.changes = []; this.items = []; this.art = new Map(); this.stamp = new Int32Array(size >> 1).fill(-1); this.epoch = 0; this.place = 0; this.step = 0; this.pal = new Uint16Array(32); this.mode = -1; this.depth = -1;
    this.dma = 0; this.samples = new Map(); this.voice = [0, 1, 2, 3].map(() => ({ at: 0, words: 1, period: 0, volume: 0, on: false, late: false, when: 0, data: Buffer.alloc(0) })); this.undo = []; this.total = { ops: 0, data: 0, bands: 0, changes: 0, items: 0, fixes: 0, sound: 0 }; this.count = { raster: 0, skipped: 0, dropped: 0, source: 0, shown: 0, show: 0, fixed: 0, frames: 0, samples: 0 }; this.begin();
  }
  begin() { this.o = new Writer(); this.d = new Writer(); this.a = new Writer(); this.heard = 0; this.lines = []; this.now = []; this.runs = []; this.open = new Map(); this.shown = 0; this.ats = []; this.epoch++; }
  // Send bytes. They must not disturb rows that were already read for lines the client hasn't drawn yet.
  put(at, bytes, why) { for (let i = 0; i < bytes.length; i++) if (this.copy[at + i] !== bytes[i] && this.stamp[at + i >> 1] === this.epoch) { this.settle(); break; } this.o.u(bytes.length * 4); this.o.s(at - this.place); this.d.raw(bytes); this.copy.set(bytes, at); this.place = at + bytes.length; this.count[why] += bytes.length; }
  settle() { const y = this.lines.length ? this.lines[this.lines.length - 1].y + 1 : 0; if (y > this.shown) { this.o.u(y * 4 + 2); this.shown = y; this.count.show++; } this.epoch++; for (const [at, n] of this.reading) this.mark(at, n); }
  mark(at, n) { for (let k = 0; k < n; k++) this.stamp[at + k * 2 >> 1] = this.epoch; }
  memory(b) { this.truth.set(b.subarray(4), b.readUInt32LE(0)); }
  blit(b) {
    const u = (i) => b.readUInt16LE(6 + i * 2), s = (i) => b.readInt16LE(6 + i * 2), p = (i) => b.readUInt32LE(32 + i * 4), c0 = u(0), c1 = u(1), o = new Int32Array(this.old), l = c1 & 1, t = c0 & 255;
    const A = c0 & 2048, Bq = c0 & 1024, C = c0 & 512, D = c0 & 256; if (!l && !D || l && !C) return;
    const needA = (t >> 4) !== (t & 15), needB = (t >> 2 & 51) !== (t & 51), needC = (t >> 1 & 85) !== (t & 85);
    o[OP.table] = t; o[OP.flags] = l ? F.line | (A ? F.A : 0) | (Bq ? F.B : 0) | F.C | (c1 & 16 ? F.steep : 0) | (c1 & 8 ? F.up : 0) | (c1 & 4 ? F.also : 0) | (c1 & 2 ? F.single : 0) | (c1 & 64 ? F.under : 0) : (A && needA ? F.A : 0) | (Bq && needB ? F.B : 0) | (C && needC ? F.C : 0) | F.D | (c1 & 2 ? F.back : 0) | (c1 & 8 || c1 & 16 ? F.fill : 0) | (c1 & 24 && c1 & 16 ? F.edges : 0) | (c1 & 24 && c1 & 4 ? F.carry : 0);
    const wide = b.readUInt16LE(6 + 14), high = b.readUInt16LE(6 + 16); o[OP.wide] = wide; o[OP.high] = high;
    if (needA || l) { o[OP.shiftA] = c0 >> 12; o[OP.maskA] = u(2); if (!l) o[OP.maskZ] = u(3); if (A) { o[OP.stepA] = s(9); o[OP.A] = p(0); } if (!A || l) o[OP.a] = u(4); if (l) o[OP.A] = p(0); }
    if (needB || l) { if (Bq) { o[OP.shiftB] = c1 >> 12; o[OP.B] = p(1); } else { o[OP.b] = l ? u(5) : b.readUInt16LE(48); if (l) o[OP.shiftB] = c1 >> 12; } if (Bq || l) o[OP.stepB] = s(10); }
    if (needC || l) { if (C) { o[OP.stepC] = s(11); o[OP.C] = p(2); } else o[OP.c] = u(6); }
    if (!l) o[OP.stepD] = s(12); o[OP.D] = p(3);
    if (this.trace) this.trace(o, c0, c1);
    const words = new Map(), T = this.truth, K = this.copy; raster(T, this.size, o, (q, d) => { if (!words.has(q)) words.set(q, T[q] << 8 | T[q + 1]); T[q] = d >> 8; T[q + 1] = d; });
    const trial = () => { const old = []; raster(K, this.size, o, (q, d) => { old.push(q, K[q] << 8 | K[q + 1]); K[q] = d >> 8; K[q + 1] = d; }); return old; }, back = (h) => { for (let i = h.length - 2; i >= 0; i -= 2) { K[h[i]] = h[i + 1] >> 8; K[h[i] + 1] = h[i + 1]; } };
    const good = () => { for (const q of words.keys()) if (K[q] !== T[q] || K[q + 1] !== T[q + 1]) return false; return true; };
    let same = true; for (const q of words.keys()) if (K[q] !== T[q] || K[q + 1] !== T[q + 1]) { same = false; break; } if (same) { this.count.skipped++; return; }
    let h = trial();
    if (!good()) {
      // Some source isn't on the client yet. Run it again from the start to see which words.
      back(h); for (const [q, d] of words) { T[q] = d >> 8; T[q + 1] = d; } const bad = new Map(), done = new Set(); raster(T, this.size, o, (q, d) => { done.add(q); T[q] = d >> 8; T[q + 1] = d; }, (q) => { if (!done.has(q) && (K[q] !== T[q] || K[q + 1] !== T[q + 1])) bad.set(q, T[q] << 8 | T[q + 1]); });
      if (bad.size > 4 * words.size + 16) { this.count.dropped++; return; }
      this.sendWords([...bad.keys()].sort((a, b) => a - b), (q) => { const d = bad.get(q & ~1); return d === undefined ? K[q] : q & 1 ? d & 255 : d >> 8; }, 'source'); h = trial();
    }
    // The client may still owe lines that show what this is about to change.
    let clash = false; for (let i = 0; i < h.length; i += 2) if (this.stamp[h[i] >> 1] === this.epoch && (K[h[i]] !== h[i + 1] >> 8 || K[h[i] + 1] !== (h[i + 1] & 255))) { clash = true; break; } if (clash) this.settle();
    let m = 0; for (let i = 0; i < OP.count; i++) if (o[i] !== this.old[i]) m += 2 ** i; this.o.u(m * 4 + 1); for (let i = 0; i < OP.count; i++) if (o[i] !== this.old[i]) this.o.s(o[i] - this.old[i]); this.old = o; this.count.raster++;
  }
  sendWords(list, value, why) { for (let i = 0; i < list.length;) { let j = i; while (j + 1 < list.length && list[j + 1] - list[j] <= 4) j++; const at = list[i], n = list[j] + 2 - at, bytes = new Uint8Array(n); for (let k = 0; k < n; k++) bytes[k] = value(at + k); this.put(at, bytes, why); i = j + 1; } }
  // How many more rows the last picture read below this one, evenly spaced.
  tall(y, i) { let n = 1; const d = this.steps[(y + 1) * 6 + i]; while (d && this.last[y + n] > i && this.steps[(y + n) * 6 + i] === d) n++; return n; }
  // Send words of a row about to be drawn, and with them the rows below that changed in the same columns.
  strips(list, at, row, step, most) {
    const T = this.truth, K = this.copy;
    for (let i = 0; i < list.length;) {
      let j = i; while (j + 1 < list.length && list[j + 1] - list[j] <= 4) j++; const q = list[i], n = list[j] + 2 - q, bytes = Array.from(row.subarray(q - at, q - at + n)); let rows = 1; i = j + 1;
      if (step) for (let miss = 0, k = 1; k < most && miss < 2; k++) { const p = q + k * step; if (p < 0 || p + n > this.size) break; let d = false; for (let x = 0; x < n; x++) if (T[p + x] !== K[p + x]) { d = true; break; } if (d) { for (let m = rows; m <= k; m++) for (let x = 0; x < n; x++) bytes.push(T[q + m * step + x]); rows = k + 1; miss = 0; } else miss++; }
      if (rows === 1) { this.put(q, Uint8Array.from(bytes), 'shown'); continue; }
      for (let x = 0; x < bytes.length; x++) { const p = q + Math.floor(x / n) * step + x % n; if (K[p] !== bytes[x] && this.stamp[p >> 1] === this.epoch) { this.settle(); break; } }
      this.o.u(n * 4 + 3); this.o.s(q - this.place); this.o.u(rows); this.o.s(step - this.step); this.step = step; this.d.raw(bytes); for (let m = 0; m < rows; m++) for (let x = 0; x < n; x++) K[q + m * step + x] = bytes[m * n + x]; this.place = q; this.count.shown += bytes.length;
    }
  }
  row(b) {
    const u = (p) => b.readUInt16LE(p), y = u(2), i16 = (p) => b.readInt16LE(p); let p = 20; const controls = [], colors = []; for (let n = u(p), i = (p += 2, 0); i < n; i++, p += 6) controls.push([u(p), u(p + 2), u(p + 4)]); for (let n = u(p), i = (p += 2, 0); i < n; i++, p += 6) colors.push([u(p), u(p + 2), u(p + 4)]);
    const clip = u(p), loads = u(p + 2); p += 4; const sprites = []; for (let i = 0; i < loads; i++, p += 8) sprites.push([u(p), u(p + 2), u(p + 4), u(p + 6)]);
    const planes = []; for (let i = 0; i < 6; i++) { const at = b.readUInt32LE(p), n = u(p + 4), broken = u(p + 6); planes.push([at, n, broken, b.subarray(p + 8, p + 8 + n * 2)]); p += 8 + n * 2; }
    if (y >= LINES) return; // The last line is drawn after the picture was taken, and is never visible.
    // Registers.
    const say = (x, g, v) => { if (x <= LEFT) x = 0; this.now.push(x * 2 >= EDGE ? [y + 1, 0, g, v] : [y, x, g, v]); };
    const con0 = (x, v) => say(x, 32, (v >> 11 & 1) | (v >> 10 & 1) << 1), con2 = (x, v) => say(x, 33, (v & 7) | (v >> 3 & 7) << 3 | (v & 64)); let c0 = u(4);
    con0(0, u(4)); con2(0, u(8)); if (this.now0) { for (let i = 0; i < 32; i++) say(0, i, this.now0[i]); this.now0 = null; }
    const edits = []; for (const [x, g, v] of controls) { if (g === 128) edits.push([x, 32, v]); else if (g === 130) edits.push([x, 33, v]); } for (const [x, g, v] of colors) if (g > 191) edits.push([x, g >> 8 & 31, v]); edits.sort((a, b) => a[0] - b[0]); for (const [x, g, v] of edits) g === 32 ? con0(x >> 1, v) : g === 33 ? con2(x >> 1, v) : say(x >> 1, g, v & 0xfff);
    // Layers.
    const odd = i16(12), even = i16(14), first = odd < 0 ? even : even < 0 ? odd : Math.min(odd, even), from = u(16), to = u(18), band = new Int32Array(BAND); let count = 0; for (const [x, g, v] of controls) if (g === 128 && x <= first) c0 = v;
    if (first >= 0 && from < to) { count = Math.min(c0 >> 12 & 7, 6); const fast = c0 >> 15; if (count > (fast ? 4 : 6)) count = 0; const words = Math.min(planes[0][1], u(p) || 99, u(p + 2) || 99); for (let i = 0; i < count; i++) if (!planes[i][1]) { count = i; break; }
      band[B.odd] = odd < 0 ? even : odd; band[B.even] = even < 0 ? odd : even; band[B.from] = from; band[B.to] = to; band[B.words] = words; band[B.kind] = count | (fast ? 1 : 2) << 3;
      for (let i = 0; i < count; i++) { const [at, n, , v] = planes[i], x0 = band[B.odd + (i & 1)], w = fast ? 32 : 64; band[B.at + i] = at; const bad = [];
        for (let k = 0; k < Math.min(n, words); k++) { const q = at + k * 2, x = x0 + k * w; if (x + w <= from || x >= to) continue; if (this.copy[q] !== v[k * 2] || this.copy[q + 1] !== v[k * 2 + 1]) bad.push(q); } if (bad.length) this.strips(bad, at, v, this.steps[(y + 1) * 6 + i] || (this.ats[i] ? at - this.ats[i] : 0), this.tall(y, i)); if (this.ats[i]) this.steps[y * 6 + i] = at - this.ats[i]; this.ats[i] = at;
        this.reading.push([at, words]); this.mark(at, words); } }
    // Movable pictures.
    // A register can be loaded more than once on a line.
    const any = sprites.length > 0, next = new Map(); for (const [kind, x, a, v] of sprites) { if (x >= EDGE) continue; const k = kind * 4096 + x; let r = this.open.get(k); if (!r) { r = { kind, x, y, data: [] }; this.runs.push(r); } r.data.push(a >> 8, a & 255, v >> 8, v & 255); next.set(k, r); } this.open = next;
    if (any) band[B.clip] = clip; this.lines.push({ y, band }); this.reading = [];
  }
  palette(b) { this.now0 = []; for (let i = 0; i < 32; i++) this.now0.push(b.readUInt16LE(i * 2)); }
  bandsOf() {
    const list = []; let y = 0, last = null;
    for (const { y: at, band: q } of this.lines) {
      if (at > y) { const e = new Int32Array(BAND); e[0] = at - y; list.push(e); last = null; y = at; }
      let join = !!last; if (join) for (let k = 1; k < 8; k++) if (k !== B.clip && q[k] !== last[k]) join = false;
      if (join && q[B.clip] && last[B.clip] && q[B.clip] !== last[B.clip]) join = false;
      if (join) { const n = q[B.kind] & 7; if (last[0] === 1) { last[B.step1] = q[B.at] - last[B.at]; if (n > 1) last[B.step2] = q[B.at + 1] - last[B.at + 1]; } for (let p = 0; p < n; p++) if (q[B.at + p] !== last[B.at + p] + last[0] * last[B.step1 + (p & 1)]) join = false; }
      if (join) { last[0]++; last[B.clip] ||= q[B.clip]; } else { if (last && last[0] === 1) last[B.step1] = last[B.step2] = 0; last = new Int32Array(q); last[0] = 1; list.push(last); } y++;
    }
    return list;
  }
  bands() {
    const list = this.bandsOf(), same = (a) => a.length === list.length && a.every((q, i) => q.every((v, k) => v === list[i][k])), w = new Writer();
    if (same(this.sent[0])) { w.u(2); } else { let best = null; for (const like of [0, 1]) { const t = new Writer(), old = this.sent[like]; t.u(list.length * 4 + like); list.forEach((q, i) => { const r = old[i] || list[i - 1] || new Int32Array(BAND); let m = 0; for (let k = 0; k < BAND; k++) if (q[k] !== r[k]) m |= 1 << k; t.u(m); for (let k = 0; k < BAND; k++) if (q[k] !== r[k]) t.s(q[k] - r[k]); }); if (!best || t.length < best.length) best = t; } w.raw(best.b); }
    this.sent = [list, this.sent[0]]; this.last = []; for (const { y, band } of this.lines) this.last[y] = band[B.kind] & 7; return w;
  }
  listChanges() {
    // Leave out writes that change nothing, and writes replaced before anything was drawn.
    const c = this.now.map((q, i) => [q, i]).sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1] || a[1] - b[1]).map((q) => q[0]), kept = []; for (let i = 0; i < c.length;) { let j = i; const g = new Map(); while (j < c.length && c[j][0] === c[i][0] && c[j][1] === c[i][1]) { g.set(c[j][2], c[j]); j++; } for (const q of [...g.values()].sort((a, b) => a[2] - b[2])) { const old = q[2] < 32 ? this.pal[q[2]] : q[2] === 32 ? this.mode : this.depth; if (old === q[3]) continue; if (q[2] < 32) this.pal[q[2]] = q[3]; else if (q[2] === 32) this.mode = q[3]; else this.depth = q[3]; kept.push(q); } i = j; }
    const w = new Writer(), o = this.changes, like = o.length === kept.length && kept.every((q, i) => q[0] === o[i][0] && q[1] === o[i][1] && q[2] === o[i][2]);
    if (like) { const d = []; kept.forEach((q, i) => { if (q[3] !== o[i][3]) d.push(i); }); if (!d.length) w.u(0); else { w.u(1); w.u(d.length); let at = -1; for (const i of d) { w.u(i - at - 1); w.u(kept[i][3] ^ o[i][3]); at = i; } } }
    else { w.u(2); w.u(kept.length); let y = 0, x = 0, g = 0; for (const q of kept) { const down = q[0] !== y, side = q[1] !== (down ? 0 : x); w.u((q[0] - y) * 4 * (down ? 1 : 0) + (down ? 1 : 0) + (side ? 2 : 0)); if (side) w.u(q[1]); w.s(q[2] - g); [y, x, g] = q; } for (const q of kept) w.u(q[3]); }
    this.changes = kept; return w;
  }
  listItems() {
    const list = [], w = new Writer(), fresh = new Map(); for (const r of this.runs) { const k = String.fromCharCode(...r.data); let id = this.art.get(k); if (id === undefined) { id = this.art.size; this.art.set(k, id); fresh.set(list.length, r.data); } list.push([r.kind, r.y, r.x, id]); }
    const o = this.items; if (o.length === list.length && list.every((q, i) => q.every((v, k) => v === o[i][k]))) { w.u(0); return w; }
    w.u(list.length + 1); list.forEach((q, i) => { const r = o[i] || [0, 0, 0, 0]; let m = 0; for (let k = 0; k < 4; k++) if (q[k] !== r[k] && !(k === 3 && fresh.has(i))) m |= 1 << k; if (fresh.has(i)) m |= 16; w.u(m); for (let k = 0; k < 4; k++) if (m >> k & 1) w.s(q[k] - r[k]); if (m & 16) { w.u(fresh.get(i).length); w.raw(fresh.get(i)); } });
    this.items = list; return w;
  }
  // Sound: what the four voices are told to play. Samples are sent once, when first played.
  sound(b) {
    const at = b.readUInt16LE(2), g = b.readUInt16LE(6), v = b.readUInt16LE(8);
    if (g === 32) { const old = this.dma; if (v & 32768) this.dma |= v & 32767; else this.dma &= ~v; const on = (d) => d & 512 ? d & 15 : 0, now = on(this.dma), was = on(old); for (let i = 0; i < 4; i++) { const q = this.voice[i]; if (now >> i & 1 && !(was >> i & 1)) { this.tell(at, i, 0); q.late = false; q.on = true; this.says(i, this.region(q)); } else if (!(now >> i & 1) && was >> i & 1) { q.on = false; this.tell(at, i, 1); } } return; }
    const i = g >> 3, q = this.voice[i], k = g & 7; if (k === 0) q.at = (v << 16 | q.at & 65535) & this.mask; else if (k === 1) q.at = (q.at & ~65535 | v) & this.mask; else if (k === 2) q.words = v || 65536;
    if (k < 3) { q.late = true; q.when = at; } else if (k === 3 && q.period !== v) { q.period = v; this.tell(at, i, 2); this.a.u(v); } else if (k === 4 && q.volume !== Math.min(v & 127, 64)) { q.volume = Math.min(v & 127, 64); this.tell(at, i, 3); this.a.u(q.volume); }
  }
  tell(at, i, k) { this.a.u((at - this.heard) * 32 + k * 4 + i); this.heard = at; }
  region(q) { const n = Math.min(q.words * 2, this.size - q.at); return Buffer.from(this.truth.subarray(q.at, q.at + n)); }
  says(i, d) { const q = this.voice[i], k = d.length + ':' + createHash('sha1').update(d).digest('base64'); let id = this.samples.get(k); q.data = d; if (id === undefined) { this.samples.set(k, id = this.samples.size); this.a.u(0); this.a.u(d.length); let p = 0; for (const c of d) { this.a.b.push(c - p & 255); p = c; } this.count.samples += d.length; } else this.a.u(this.samples.size - id); }
  endSound() { for (let i = 0; i < 4; i++) { const q = this.voice[i]; if (!q.on) { q.late = false; continue; } const n = Math.min(q.words * 2, this.size - q.at); if (q.late || Buffer.compare(q.data, this.truth.subarray(q.at, q.at + n))) { const d = this.region(q); if (!Buffer.compare(q.data, d)) { q.late = false; continue; } this.tell(Math.max(this.heard, q.late ? q.when : 312), i, 4); this.says(i, d); } q.late = false; } return this.a; }
  // The picture the emulator drew, to check against and to mend what differs.
  truthOf(v) { const s = new Uint16Array(v.buffer.slice(v.byteOffset + 4, v.byteOffset + v.length)), t = this.client.picture.slice(); for (const { y } of this.lines) t.set(s.subarray(y * 912 + LEFT, y * 912 + LEFT + WIDTH), y * WIDTH); return t; }
  frame(v) {
    const s = [this.o, this.d, this.bands(), this.listChanges(), this.listItems(), new Writer(), this.endSound()];
    const pack = () => { const h = new Writer(); for (const q of s) h.u(q.length); for (const q of s) h.raw(q.b); return Uint8Array.from(h.b); };
    this.client.packet(pack()); const real = this.truthOf(v); const p = this.client.picture, f = s[5]; let at = 0, bad = 0; this.worst = null;
    for (let i = 0; i < p.length; i++) { if (p[i] === real[i]) continue; this.worst ||= [Math.floor(i / WIDTH), i % WIDTH]; let j = i, good = 0; const r = []; while (j < p.length && good < 8) { good = p[j] === real[j] ? good + 1 : 0; const q = r[r.length - 1]; if (q && q[1] === real[j]) q[0]++; else r.push([1, real[j]]); j++; } while (good > 0) { const q = r[r.length - 1], k = Math.min(q[0], good); q[0] -= k; good -= k; j -= k; if (!q[0]) r.pop(); } f.u(i - at); f.u(r.length); for (const [n, c] of r) { f.u(n); f.u(c); } bad += j - i; at = j; i = j - 1; }
    if (bad) { this.client.picture.set(real); } this.count.fixed += bad; this.bad = bad; this.count.frames++;
    const plain = pack(), zip = deflateRawSync(plain, { level: 9, memLevel: 9, dictionary: this.window }); Object.keys(this.total).forEach((k, i) => this.total[k] += s[i].length); this.sizes = s.map((q) => q.length); this.window = Buffer.concat([this.window, plain]).subarray(-32768); this.begin(); return zip;
  }
}
