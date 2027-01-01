// SPDX-License-Identifier: GPL-2.0-or-later
// Reads the records rbi_tap.cpp writes, one at a time.
import { openSync, readSync, closeSync } from 'node:fs';
export function* records(path) { const fd = openSync(path), h = Buffer.alloc(5); try { while (readSync(fd, h, 0, 5) === 5) { const n = h.readUInt32LE(1), b = Buffer.from(new ArrayBuffer(n)); let at = 0; while (at < n) { const k = readSync(fd, b, at, n - at); if (!k) return; at += k; } yield [String.fromCharCode(h[0]), b]; } } finally { closeSync(fd); } }
