// SPDX-License-Identifier: GPL-2.0-or-later
// Read the two files written by the tapped SNES emulator.
export function* readPicture(d) {
  let ev = [];
  const want = new Uint16Array(256 * 224);
  for (let i = 0; i < d.length;) {
    const k = String.fromCharCode(d[i++]);
    if (k === 'F') { yield { ev, want }; ev = []; continue; }
    if (k === 'P') { const l = d[i]; if (l < 224) for (let x = 0; x < 256; x++) want[l * 256 + x] = d[i + 1 + x * 2] | (d[i + 2 + x * 2] << 8); i += 513; continue; }
    const n = k === 'M' ? 4 + d[i + 3] : 160;
    ev.push([k, d.subarray(i, i + n)]);
    i += n;
  }
}
export function* readSound(d) {
  let ev = [];
  for (let i = 0; i < d.length;) {
    const k = String.fromCharCode(d[i++]);
    if (k === 'M') { const n = 4 + d[i + 3]; ev.push({ k, b: d.subarray(i, i + n) }); i += n; }
    else if (k === 'V') { ev.push({ k, v: d[i], t: d.readUInt32LE(i + 1), start: d[i + 5], pitch: d.readUInt16LE(i + 6), src: d[i + 8], noise: d[i + 9] & 1, echo: (d[i + 9] >> 1) & 1, mod: d[i + 9] >> 2, l: d.readInt8(i + 10), r: d.readInt8(i + 11), dir: d.readUInt16LE(i + 12) }); i += 14; }
    else if (k === 'G') { ev.push({ k, v: d[i], t: d.readUInt16LE(i + 1), gain: d.readUInt16LE(i + 3) }); i += 5; }
    else if (k === 'E') { ev.push({ k, t: d.readUInt32LE(i), b: d.subarray(i + 4, i + 24) }); i += 24; }
    else { const total = d.readUInt32LE(i), n = d.readUInt32LE(i + 4); i += 8; yield { ev, total, want: new Int16Array(d.buffer.slice(d.byteOffset + i, d.byteOffset + i + n * 2)) }; i += n * 2; ev = []; }
  }
}
