// SPDX-License-Identifier: GPL-2.0-or-later
// Each scene together with the emulator's picture of it, matched by where in memory the picture was drawn.
import { readLog } from './log.mjs';
import { Reader } from './reader.mjs';
// Graphics programs name themselves in their data. Returns 1 or 2 for the two families the reader knows, or 0.
export function family(words, at) { let t = ''; for (let i = at >> 2; i < (at >> 2) + 512; i++) { const w = words[i]; t += String.fromCharCode(w >>> 24, (w >>> 16) & 255, (w >>> 8) & 255, w & 255); } const name = /RSP [ -~]{8,70}/.exec(t)?.[0] ?? ''; return { name, kind: /F3DZ?E?X?2|fifo 2\.|xbus 2\.|L3DEX2/.test(name) ? 2 : /F3DEX|F3DLX|F3DLP/.test(name) ? 1 : 0 }; }
export function* scenes(path, kind, reader = new Reader()) {
  const wait = [], known = new Map(); let n = 0;
  for (const e of readLog(path)) {
    if (e.k === 'T') { if (!known.has(e.data)) { const q = family(e.words, e.data); known.set(e.data, q); console.error('Graphics program:', q.name || 'unnamed', kind ? '' : q.kind ? '' : '(not one the reader knows)'); } const g = kind || known.get(e.data).kind; if (!g) continue; const f = reader.read(e.words, e.root, g); f.n = n++; f.tick = e.tick; wait.push(f); if (wait.length > 4) yield wait.shift(); }
    else if (e.k === 'V') { const i = wait.findLastIndex(f => e.origin >= f.target && e.origin < f.target + 320 * 2 * 20); if (i >= 0) { const f = wait[i]; f.want = e; f.gamma = e.gamma; f.top = Math.floor((e.origin - f.target) / 640); for (const g of wait.splice(0, i + 1)) yield g; } }
  }
  yield* wait;
}
