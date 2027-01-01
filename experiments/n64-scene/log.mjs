// SPDX-License-Identifier: GPL-2.0-or-later
// Reads the tap's log. Memory stays in the emulator's word order, so each Uint32 is a big-endian word of the console.
import { openSync, readSync, closeSync, fstatSync } from 'node:fs';
export function* readLog(path) {
  const fd = openSync(path), size = fstatSync(fd).size, ram = new Uint8Array(8 << 20), words = new Uint32Array(ram.buffer);
  let at = 0;
  try {
    while (at + 5 <= size) {
      const h = Buffer.alloc(5); readSync(fd, h, 0, 5, at); at += 5;
      const k = String.fromCharCode(h[0]), n = h.readUInt32LE(1);
      if (at + n > size) return;
      const b = Buffer.allocUnsafeSlow(n); if (n) readSync(fd, b, 0, n, at); at += n;
      if (k === 'T') {
        const [tick, root, length, code, data, pages] = new Uint32Array(b.buffer, 0, 6), list = new Uint16Array(b.buffer, 24, pages);
        for (let i = 0; i < pages; i++) ram.set(b.subarray(24 + pages * 2 + i * 4096, 24 + pages * 2 + (i + 1) * 4096), list[i] * 4096);
        yield { k, tick, root, length, code, data, words };
      } else if (k === 'V') { const [tick, origin, w, h2] = new Uint32Array(b.buffer, 0, 4); yield { k, tick, origin, w, h: h2 & 0x7fffffff, gamma: h2 >>> 31, rgb: b.subarray(16) }; }
      else yield { k, pcm: new Int16Array(b.buffer, 0, n >> 1) };
    }
  } finally { closeSync(fd); }
}
