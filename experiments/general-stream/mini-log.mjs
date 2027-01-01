// SPDX-License-Identifier: GPL-2.0-or-later
// Reads what mini-tap writes. Each frame has memory changes and lines in order, sound changes, the finished picture and the finished sound.
export const colors = Int32Array.from({ length: 65536 }, (_, c) => { const r = c >> 11, g = (c >> 5) & 63, b = c & 31; return (((r << 3) | (r >> 2)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((b << 3) | (b >> 2)); });
export function* read(d) {
  const mem = [], words = (at, n) => new Int32Array(d.buffer.slice(d.byteOffset + at, d.byteOffset + at + n * 4));
  let f = { ev: [], sound: [] }, rate = 44100, fps = 60, picture = null;
  for (let i = 0; i < d.length;) {
    const k = String.fromCharCode(d[i]), n = d.readUInt32LE(i + 1); i += 5;
    if (k === 'H') { rate = d.readUInt32LE(i); fps = d.readUInt32LE(i + 4) / 1000; }
    else if (k === 'M') f.ev.push(['M', d[i + 3], d.readUIntLE(i, 3), d.subarray(i + 4, i + n)]);
    else if (k === 'L') f.ev.push(['L', d.subarray(i, i + n)]);
    else if (k === 'V') { const [t, voice, step, left, right, shape] = words(i, 6); f.sound.push({ k, t, voice, step, left, right, shape }); }
    else if (k === 'W') f.sound.push({ k, t: d.readUInt32LE(i), at: d.readUInt32LE(i + 4), data: d.subarray(i + 8, i + n) });
    else if (k === 'R') f.sound.push({ k, t: d.readUInt32LE(i), voice: d.readUInt32LE(i + 4) });
    else if (k === 'D') { const [t, side, v] = words(i, 3); f.sound.push({ k, t, side, v }); }
    else if (k === 'F') { const w = d.readUInt16LE(i), h = d.readUInt16LE(i + 2); picture = { w, h, want: new Uint16Array(d.buffer.slice(d.byteOffset + i + 4, d.byteOffset + i + n)) }; }
    else if (k === 'A') { yield { ...f, ...picture, rate, fps, total: d.readUInt32LE(i), heard: new Int16Array(d.buffer.slice(d.byteOffset + i + 4, d.byteOffset + i + n)) }; f = { ev: [], sound: [] }; }
    i += n;
  }
}
