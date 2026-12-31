// SPDX-License-Identifier: GPL-2.0-or-later
// Read the file written by the tapped DOSBox. One item per screen refresh, with the sound since the last one.
import { closeSync, openSync, readSync } from 'node:fs';
export function* readDos(file, rate = 48000) {
  const f = openSync(file, 'r');
  let buf = Buffer.alloc(0), at = 0, pos = 0;
  const need = n => { if (buf.length - at >= n) return true; const more = Buffer.alloc(Math.max(n, 1 << 22)), got = readSync(f, more, 0, more.length, pos); pos += got; buf = Buffer.concat([buf.subarray(at), more.subarray(0, got)]); at = 0; return buf.length >= n; };
  const take = n => { if (!need(n)) return null; const b = buf.subarray(at, at + n); at += n; return b; };
  let fm = [], speaker = [], from = null, shift = null, head = null, heard = 0, edge = null, screen = null, palette = null, memory = null, vga = null;
  const store = { F: new Map(), S: new Map(), K: new Map() };
  for (;;) {
    const h = take(9); if (!h) break;
    const k = String.fromCharCode(h[0]), t = h.readDoubleLE(1);
    if (k === 'O') { const b = take(3); fm.push([t, b.readUInt16LE(0), b[2]]); }
    else if (k === 'P') { const b = take(5); speaker.push([t, b[0], b.readUInt16LE(1), b.readUInt16LE(3)]); }
    else if (k === 'M') {
      const b = take(15), size = b.readUInt32LE(8);
      if (memory?.length !== size) memory = new Uint8Array(size);
      vga = { memory, start: b.readUInt32LE(0), pitch: b.readUInt32LE(4), split: b.readUInt16LE(12), planar: b[14] };
      for (let a; (a = take(4).readUInt32LE(0)) !== 0xffffffff;) { const n = take(2).readUInt16LE(0); memory.set(take(n), a); }
    } else if (k === 'V') {
      const b = take(6), w = b.readUInt16LE(0), hh = b.readUInt16LE(2), bpp = b[4], same = b[5];
      if (!same) { palette = Buffer.from(take(768)); screen = Buffer.from(take(w * hh * (bpp === 8 ? 1 : bpp === 32 ? 4 : bpp === 24 ? 3 : 2))); }
      const n1 = head === null ? Math.round((t * rate) / 1000) : Math.round(head + Math.max(0, t - heard - 2) * rate / 1000), n0 = Math.min(n1, edge ?? n1 - Math.round(rate / 70)), stems = {}, start = from ?? t - 1000 / 70; edge = n1;
      for (const s of 'FSK') { const v = new Int16Array((n1 - n0) * 2); for (let i = n0; i < n1; i++) { const x = store[s].get(i); if (x !== undefined) { v[(i - n0) * 2] = x >> 16; v[(i - n0) * 2 + 1] = (x << 16) >> 16; store[s].delete(i); } } stems[s] = v; }
      const at = x => Math.max(0, Math.min(n1 - n0, Math.round(((x - start) / Math.max(0.001, t - start)) * (n1 - n0))));
      yield { vga, width: w, height: hh, bpp, same, screen, palette, total: n1 - n0, fm: fm.map(([x, r, v]) => [at(x), r, v]), speaker: speaker.map(([x, ...q]) => [at(x), ...q]), stems, t };
      fm = []; speaker = []; from = t; vga = null;
    } else {
      const b = take(4), p = b.readUInt16LE(0), n = b.readUInt16LE(2), v = take(n * 2);
      // Places in the mixer's ring, turned into a steadily growing sample number.
      const want = Math.round((t * rate) / 1000); shift ??= want - p;
      let a = p + shift; a += Math.round(((head ?? want) - a) / 16384) * 16384;
      // The mixer keeps its own pace, so the end of the newest sound is the clock.
      if (a + n / 2 > (head ?? 0)) { head = a + n / 2; heard = t; }
      for (let i = 0; i < n; i += 2) store[k].set(a + i / 2, (v.readInt16LE(i * 2) << 16) | (v.readInt16LE(i * 2 + 2) & 0xffff));
    }
  }
  closeSync(f);
}
