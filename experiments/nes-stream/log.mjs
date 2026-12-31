// SPDX-License-Identifier: GPL-2.0-or-later
// Read the two files written by the tapped emulator.
export function* readPicture(d) {
  const sizes = { 78: 4, 66: 8, 83: 2, 82: 0, 67: 2 };
  let ev = [];
  for (let i = 0; i < d.length;) {
    const kind = d[i++];
    if (kind === 70) { yield { ev, want: d.subarray(i, i + 61440) }; i += 61440; ev = []; continue; }
    const n = kind === 77 ? 4 + d[i + 3] : sizes[kind];
    ev.push([kind, d.subarray(i, i + n)]);
    i += n;
  }
}
export function* readSound(d) {
  let ev = [], dmc = [];
  for (let i = 0; i < d.length;) {
    const kind = d[i++];
    if (kind === 65) { ev.push([d.readUInt32LE(i + 2), d[i], d[i + 1]]); i += 6; }
    else if (kind === 68) dmc.push(d[i++]);
    else {
      const total = d.readUInt32LE(i), n = d.readUInt32LE(i + 4), want = new Int16Array(n);
      i += 8;
      for (let j = 0; j < n; j++, i += 2) want[j] = d.readInt16LE(i);
      yield { ev, dmc, total, want };
      ev = []; dmc = [];
    }
  }
}
