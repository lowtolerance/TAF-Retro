// SPDX-License-Identifier: GPL-2.0-or-later
// Read the file written by the tapped Saturn emulator.
import { closeSync, openSync, readSync, fstatSync } from 'node:fs';
/** One object a frame. ev holds what was drawn into the frame buffer, in order. planes, windows, palette, lines and art carry over. */
export function* readSaturn(file) {
  // Logs can be large, so they are read a piece at a time.
  const fd = openSync(file), size = fstatSync(fd).size, PIECE = 1 << 24; let d = Buffer.alloc(0), base = 0, i = 0;
  const need = n => { if (i + n <= d.length) return; const more = Buffer.alloc(Math.min(Math.max(PIECE, n), size - base - d.length)); readSync(fd, more, 0, more.length, base + d.length); d = Buffer.concat([d.subarray(i), more]); base += i; i = 0; if (d.length < n) throw Error('Log ends early'); };
  const b = () => (need(1), d[i++]), w = () => { need(2); i += 2; return d[i - 2] | (d[i - 1] << 8); }, s = () => (w() << 16) >> 16, l = () => { need(4); i += 4; return d.readInt32LE(i - 4); }, u = () => l() >>> 0;
  const planes = [], windows = [], palette = new Uint32Array(2048), lines = new Uint32Array(2048), art = [], memory = [new Uint16Array(0x20000), new Uint16Array(0x20000)];
  let picture = new Uint32Array(0), width = 0, height = 0, ev = [], squares = [], scales = [], heard = [], sound = [], time = 0, mode = { width: 512, size: 2, tall: 1 };
  while (base + i < size) {
    const k = String.fromCharCode(b());
    if (k === 'T') { const W = w(), H = w(), px = new Uint16Array(W * H); need(W * H * 2); for (let j = 0; j < px.length; j++) px[j] = w(); art.push({ w: W, h: H, px }); }
    else if (k === 'Q') { const q = { kind: b(), xy: Array.from({ length: 8 }, s), art: l(), color: w(), mode: w(), flip: b(), stop: w(), plain: b(), clip: [s(), s(), s(), s(), s(), s()] }; if (q.mode & 4) q.shade = Array.from({ length: 4 }, w); ev.push(['quad', q]); }
    else if (k === 'V') { const c = b(); ev.push(['point', c, l(), l(), l(), l(), l()]); }
    else if (k === 'E') ev.push(['erase', w(), w(), w(), w(), w()]);
    else if (k === 'M') { mode = { width: w(), size: b(), tall: b() }; ev.push(['mode', mode]); }
    else if (k === 'X') ev.push(['swap']);
    else if (k === 'L') { const n = b(), c = w(); planes[n] = Int32Array.from({ length: c }, l); }
    else if (k === 'C') { const n = b(), x = w(), y = w(), big = b(); squares.push([n, x, y, Uint32Array.from({ length: 64 }, big ? u : w)]); }
    else if (k === 'W') { const n = b(); windows[n] = Array.from({ length: w() }, () => Array.from({ length: b() }, w)); }
    else if (k === 'K') scales.push([l(), l(), b()]);
    else if (k === 'P') { const n = w(); palette[n] = u(); }
    else if (k === 'B') for (let j = 0; j < 2048; j++) lines[j] = u();
    else if (k === 'A') { const n = l(); need(n * 4); heard.push(new Int16Array(d.buffer.slice(d.byteOffset + i, d.byteOffset + i + n * 4))); i += n * 4; time += n; }
    else if (k === 'S') { const n = b(), c = l(), x = []; for (let j = 0; j < c; j++) x.push(l()); sound.push([n, x]); }
    else if (k === 'R') { const n = l(); need(n); sound.push(['ram', l(), Uint8Array.from(d.subarray(i, i + n))]); i += n; }
    else if (k === 'F') {
      const W = w(), H = w(), blend = b(), laced = b(), control = w(); if (W !== width || H !== height) { width = W; height = H; picture = new Uint32Array(W * H); }
      for (let o; (o = l()) >= 0;) { const n = w(); need(n * 3); for (let j = 0; j < n; j++, i += 3) picture[o + j] = d[i + 2] | (d[i + 1] << 8) | (d[i] << 16); }
      const front = b(); for (const m of memory) { b(); for (let r; (r = w()) !== 65535;) { const c = w(), n = w(); for (let j = 0; j < n; j++) m[r * 512 + c + j] = w(); } }
      yield { ev, squares, scales, planes, windows, palette, lines, art, picture, width, height, blend, laced, control, front, memory, heard, sound, time, mode }; ev = []; squares = []; scales = []; heard = []; sound = []; time = 0;
    } else throw Error(`Bad log at ${base + i} ${k}`);
  }
  closeSync(fd);
}
