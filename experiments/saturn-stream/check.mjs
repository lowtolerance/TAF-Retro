// SPDX-License-Identifier: GPL-2.0-or-later
// node check.mjs path/to/TAF/packages/taf-scene-draft disc.cue [frames] [buttons.txt] [-] [packets.bin]
// Runs a Saturn disc and sends it through the general engine. Both frame buffers and the picture must match the emulator.
// Each line of buttons.txt is a frame and a libretro button mask. LOG=file reads a log made earlier instead of running the disc.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readSaturn } from './sat-log.mjs';

const [kit, disc, frames = '600', buttons, wav, save] = process.argv.slice(2);
if (!disc) { console.error('Usage: node check.mjs path/to/TAF/packages/taf-scene-draft disc.cue [frames] [buttons.txt] [-] [packets.bin]'); process.exit(2); }
const load = f => import(pathToFileURL(resolve(kit, f))), { Engine } = await load('engine.mjs'), { Encoder, quantize } = await load('encoder.mjs'), { repaint } = await load('paint.mjs'), { Out } = await load('wire.mjs'), { SaturnTranslator } = await import('./saturn.mjs');
const tool = process.env.SATTAP ?? fileURLToPath(new URL('../../build/saturn-stream/sattap', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'saturn-')), log = process.env.LOG ?? join(dir, 'log');
try {
  if (!process.env.LOG) execFileSync(tool, [resolve(disc), buttons && buttons !== '-' ? resolve(buttons) : '/dev/null', frames, log], { stdio: ['ignore', 'ignore', 'inherit'] });
  const sizes = new Map(); let bytes = 0; for (const f of readSaturn(log)) { const k = f.width + 'x' + f.height; sizes.set(k, (sizes.get(k) ?? 0) + 1); bytes += f.mode.size === 1 ? 1 : -1; }
  const [width, height] = [...sizes].sort((a, b) => b[1] - a[1])[0][0].split('x').map(Number), server = new SaturnTranslator({ Engine, Encoder, quantize, repaint, Out, width, height, bytes: bytes > 0 }), client = new Engine(server.setup), rows = [], packets = [];
  let memory = 0, picture = 0, other = 0, busy = 0;
  for (const f of readSaturn(log)) {
    if (f.width !== width || f.height !== height) { other++; server.skip?.(f); continue; }
    const t = performance.now(), packet = server.frame(f), t2 = performance.now(), r = client.frame(packet); busy += performance.now() - t2; void t; rows.push(packet.length); if (save) packets.push(packet);
    f.memory.forEach((m, n) => { const want = server.bytes ? new Uint8Array(m.buffer) : m, { b } = client.surfaces[n]; for (let i = 0; i < b.length; i++) if (b[i] !== want[i]) memory++; });
    for (let i = 0; i < r.picture.length; i++) if ((r.picture[i] & 0xffffff) !== f.picture[i]) picture++;
  }
  let waiting = 0, late = 0, worst = 0, calm = 0; const from = Math.min(Number(process.env.FROM ?? 60), rows.length >> 2), later = rows.slice(from), avg = a => a.reduce((x, y) => x + y, 0) / a.length; for (const n of rows) { waiting = Math.max(0, waiting - 100) + n + 3; worst = Math.max(worst, waiting / 6); } waiting = 0; for (const n of later) { waiting = Math.max(0, waiting - 100) + n + 3; calm = Math.max(calm, waiting / 6); if (waiting > 300) late++; }
  const { stats: s } = server;
  console.log(`${resolve(disc).split('/').at(-2).padEnd(28)} ${width}x${height}, ${rows.length} frames. Wrong: memory ${memory}, picture ${picture}. First ${from} frames ${rows.slice(0, from).reduce((a, b) => a + b, 0)} bytes, then ${avg(later).toFixed(1)} a frame, ${(avg(later) * 0.06).toFixed(2)} KB a second. Shapes ${(s.shapes / s.frames).toFixed(0)}, corners from 3D ${((100 * s.seen3d) / (s.corners || 1)).toFixed(0)}%, repaired ${s.repaired} (${s.pixels} pixels), patched ${s.patched} (${s.patches})${s.odd ? ', unusual ' + s.odd : ''}${other ? ', other sizes ' + other : ''}. Median ${later.toSorted((a, b) => a - b)[later.length >> 1]}. Modem: ${((100 * late) / later.length).toFixed(1)}% wait over 50 ms, longest ${calm.toFixed(0)} ms (${worst.toFixed(0)} with loading). Client ${(busy / rows.length).toFixed(1)} ms a frame.`);
  if (save) { const head = Buffer.alloc(4 + rows.length * 4); head.writeUInt32LE(rows.length); rows.forEach((n, i) => head.writeUInt32LE(n, 4 + i * 4)); writeFileSync(save, Buffer.concat([head, ...packets])); } void wav;
  process.exitCode = memory || picture || !rows.length ? 1 : 0;
} finally { rmSync(dir, { recursive: true, force: true }); }
