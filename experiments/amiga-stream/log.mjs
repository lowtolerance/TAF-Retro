// SPDX-License-Identifier: GPL-2.0-or-later
// Reads the tap's log one record at a time.
import { openSync, readSync, fstatSync } from 'node:fs';
export function* records(file, skip = '') {
  const f = openSync(file), size = fstatSync(f).size; let pos = 0, buf = Buffer.alloc(1 << 24), have = 0, at = 0;
  const need = (n) => { if (have - at >= n) return true; buf.copyWithin(0, at, have); have -= at; at = 0; while (have < n) { const k = readSync(f, buf, have, buf.length - have, pos); if (!k) return false; have += k; pos += k; } return true; };
  while (need(5)) { const k = String.fromCharCode(buf[at]), n = buf.readUInt32LE(at + 1); at += 5; if (!need(n)) return; if (!skip.includes(k)) yield [k, buf.subarray(at, at + n)]; at += n; }
}
