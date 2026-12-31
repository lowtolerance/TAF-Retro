// SPDX-License-Identifier: GPL-2.0-or-later
// Read the file written by the tapped PlayStation emulator.
import { readFileSync } from 'node:fs';
export function* readPsx(file) {
  const d = readFileSync(file), vram = new Uint16Array(1024 * 512); let i = 0, ev = [], view, lamps, time = 0, heard = [];
  const w = () => { const v = d[i] | (d[i + 1] << 8); i += 2; return v; }, l = () => { const v = d.readUInt32LE(i); i += 4; return v; };
  while (i < d.length) {
    const k = String.fromCharCode(d[i++]);
    if (k === 'G') { const n = w(); ev.push(['draw', Array.from({ length: n }, l)]); }
    else if (k === 'C') ev.push(['copy', [l(), l(), l()]]);
    else if (k === 'U') { const [x, y, W, H] = [w(), w(), w(), w()], data = new Uint16Array(W * H); for (let j = 0; j < data.length; j++) data[j] = w(); ev.push(['upload', x, y, W, H, data]); }
    else if (k === 'M') { const r = Array.from({ length: 11 }, () => l() | 0), h = []; for (let j = 0; j < 9; j++) h.push(((r[j >> 1] >> (j & 1 ? 16 : 0)) << 16) >> 16); view = [...h, ...r.slice(5, 10), r[10] & 65535]; }
    else if (k === 'B') { const r = Array.from({ length: 13 }, () => l() | 0), nine = o => Array.from({ length: 9 }, (_, j) => ((r[o + (j >> 1)] >> (j & 1 ? 16 : 0)) << 16) >> 16); lamps = [...nine(0), ...nine(8), ...r.slice(5, 8)]; }
    else if (k === 'L') { const n = [w(), w(), w()].map(v => (v << 16) >> 16), b = l(), c = l() & 0xffffff; ev.push(['light', lamps, n, b === 0xffffffff ? [256, 256, 256] : [b & 255, (b >> 8) & 255, (b >> 16) & 255], c]); }
    else if (k === 'V') { const p = [w(), w(), w()].map(v => (v << 16) >> 16), at = l(); ev.push(['point', view, p, at]); }
    else if (k === 'K') { const v = w(), n = l(), loop = l() | 0; ev.push(['start', v, d.subarray(i, i + n), loop, time]); i += n; }
    else if (k === 'W') { const v = w(), step = l() | 0, L = (w() << 16) >> 16, R = (w() << 16) >> 16; ev.push(['voice', v, { step, L, R, level: (w() << 16) >> 16, flags: w() }, time]); }
    else if (k === 'H') ev.push(['hall', Array.from({ length: 36 }, w)]);
    else if (k === 'N') time += w();
    else if (k === 'D') { const n = w(); ev.push(['disc', new Int16Array(d.buffer.slice(d.byteOffset + i, d.byteOffset + i + n * 4)), time - n]); i += n * 4; }
    else if (k === 'R') { const at = l(), n = l(); ev.push(['sounds', at, d.subarray(i, i + n)]); i += n; }
    else if (k === 'A') { const n = l(); heard.push(new Int16Array(d.buffer.slice(d.byteOffset + i, d.byteOffset + i + n * 4))); i += n * 4; }
    else if (k === 'F') { const [x, y, W, H] = [w(), w(), w(), w()], status = l(); for (let r; (r = w()) !== 65535;) { const c = w(), n = w(); for (let j = 0; j < n; j++) vram[r * 1024 + c + j] = w(); } yield { ev, time, heard, screen: { x, y, w: W, h: H, status }, vram }; ev = []; time = 0; heard = []; }
    else throw Error('Bad log at ' + i + ' ' + k);
  }
}
