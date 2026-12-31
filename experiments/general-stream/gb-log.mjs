// SPDX-License-Identifier: GPL-2.0-or-later
// Read the two files written by the tapped Game Boy emulator.
export function* readPicture(d) {
  const sizes = { L: 7, W: 3 };
  let ev = [];
  for (let i = 0; i < d.length;) {
    const k = String.fromCharCode(d[i++]);
    if (k === 'F') { yield { ev, want: new Uint16Array(d.buffer.slice(d.byteOffset + i, d.byteOffset + i + 46080)) }; i += 46080; ev = []; continue; }
    const n = k === 'M' ? 4 + d[i + 3] : sizes[k];
    ev.push([k, d.subarray(i, i + n)]);
    i += n;
  }
}
export function* readSound(d) {
  let ev = [];
  for (let i = 0; i < d.length;) {
    const k = String.fromCharCode(d[i++]);
    if (k === 'R') { ev.push(['R', d.subarray(i, i + 16)]); i += 16; }
    else if (k === 'V') { ev.push(['V', d[i], d.readUInt32LE(i + 1), d.readUInt32LE(i + 5), d[i + 9], d[i + 10], d[i + 11], d[i + 12], d[i + 13]]); i += 14; }
    else {
      const total = d.readUInt32LE(i), n = d.readUInt32LE(i + 4);
      i += 8;
      yield { ev, total, want: new Int16Array(d.buffer.slice(d.byteOffset + i, d.byteOffset + i + n * 2)) };
      i += n * 2; ev = [];
    }
  }
}
