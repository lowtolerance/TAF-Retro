// SPDX-License-Identifier: GPL-2.0-or-later
// Read the two files written by the tapped GBA emulator.
export function* readPicture(d) {
  let ev = [];
  const want = new Uint16Array(240 * 160);
  for (let i = 0; i < d.length;) {
    const k = String.fromCharCode(d[i++]);
    if (k === 'F') { yield { ev, want }; ev = []; continue; }
    if (k === 'P') { const l = d[i]; for (let x = 0; x < 240; x++) want[l * 240 + x] = d[i + 1 + x * 2] | (d[i + 2 + x * 2] << 8); i += 481; continue; }
    const n = k === 'M' ? 5 + d[i + 4] : 116;
    ev.push([k, d.subarray(i, i + n)]);
    i += n;
  }
}
export function* readSound(d) {
  let ev = [], A = [], B = [];
  for (let i = 0; i < d.length;) {
    const k = String.fromCharCode(d[i++]);
    if (k === 'A' || k === 'B') { (k === 'A' ? A : B).push([d.readUInt16LE(i), d.readInt8(i + 2)]); i += 3; }
    else if (k === 'S') { ev.push({ k, t: d.readUInt32LE(i), v: Array.from({ length: 17 }, (_, j) => d.readUInt16LE(i + 4 + j * 2)) }); i += 38; }
    else if (k === 'W') { ev.push({ k, t: d.readUInt32LE(i), wave: d.subarray(i + 4, i + 36) }); i += 36; }
    else if (k === 'F') {
      const total = d.readUInt32LE(i), step = d.readUInt32LE(i + 4), n = d.readUInt32LE(i + 8); i += 12;
      yield { ev, A, B, total, step, want: new Int16Array(d.buffer.slice(d.byteOffset + i, d.byteOffset + i + n * 2)) }; i += n * 2; ev = []; A = []; B = [];
    } else throw Error('Bad log at ' + i);
  }
}
