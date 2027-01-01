// SPDX-License-Identifier: GPL-2.0-or-later
// Plays a game live in Relay: node live.mjs game [port]. One caller at a time, from this computer only.
// Needs Dolphin with the tap, built by build.sh, and a checkout of the RBI project. RBI_ROOT points at it.
import { createServer } from 'node:net'; import { spawn } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join as path, resolve } from 'node:path'; import { pathToFileURL, fileURLToPath } from 'node:url'; import { setTimeout as delay } from 'node:timers/promises';
import { Reader } from './reader.mjs'; import { Encoder } from './encoder.mjs'; import { join } from '../n64-scene/scene.js'; import { Sound } from '../n64-scene/sound.mjs'; import { Controls } from '../n64-stream/controls.mjs';
const { probe, setup, frame, end, reply } = await import(pathToFileURL(resolve(process.env.RBI_ROOT || new URL('../../../RBI', import.meta.url).pathname, 'transport.mjs')));
const [, , game, port = '4766'] = process.argv; if (!game) throw Error('Usage: node live.mjs game [port]');
const BITS = Number(process.env.SOUND ?? 48000), WINDOW = 3; // pictures the caller may not have answered for yet
const DOLPHIN = process.env.GAMECUBE_TAP || fileURLToPath(new URL('../../build/gamecube-scene/dolphin/build/Binaries/dolphin-emu-nogui', import.meta.url));
// Arrows are the stick, T F G H the C stick, I J K L the D-pad. Z is A, X is B, A is X, S is Y. Q and W are L and R, E is Z, and Enter is Start.
const S = Object.fromEntries(['up', 'down', 'right', 'left', 'cup', 'cdown', 'cright', 'cleft'].map((k, i) => [k, 1 << (16 + i)])), C = k => k.charCodeAt(0);
const KEYS = new Map([['z', 0x100], ['x', 0x200], ['a', 0x400], ['s', 0x800], ['q', 0x40], ['w', 0x20], ['e', 0x10], ['i', 8], ['k', 4], ['j', 1], ['l', 2], ['t', S.cup], ['g', S.cdown], ['h', S.cright], ['f', S.cleft]].map(([k, v]) => [C(k), v])); KEYS.set(13, 0x1000); ['up', 'down', 'right', 'left'].forEach((k, i) => KEYS.set(900 + i, S[k]));
class Pad extends Controls { constructor() { super(KEYS); } input(b) { super.input(Buffer.from(b.toString('latin1').replace(/\x1b\[([0-9;:]*)([ABCD])/g, (_, mods, k) => `\x1b[${900 + 'ABCD'.indexOf(k)};${mods.split(';')[1] ?? '1:1'}u`), 'latin1')); } }

class Core {
  constructor(record, gone) {
    this.home = mkdtempSync(path(tmpdir(), 'rbi-gamecube-')); this.last = ''; const set = k => ['-C', k];
    // Dolphin keeps its own time. It waits when this side falls behind, because records go through a pipe.
    this.kid = spawn(DOLPHIN, ['-u', process.env.TAP_DATA || this.home, '-p', 'headless', '-v', 'Null', ...['Dolphin.Core.CPUThread=False', 'Dolphin.DSP.Backend=No Audio Output', 'Dolphin.Interface.UsePanicHandlers=False'].flatMap(set), '-e', game], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, RBI_TAP: '-', RBI_KEYS: '-' } });
    this.kid.stdin.on('error', () => {}); this.kid.on('error', gone); this.kid.on('close', gone); let bufs = [], size = 0, want = 5, kind = null;
    this.kid.stdout.on('data', b => { bufs.push(b); size += b.length; while (size >= want) { const all = bufs.length === 1 ? bufs[0] : Buffer.concat(bufs), part = all.subarray(0, want); bufs = all.length > want ? [all.subarray(want)] : []; size -= want; if (kind === null) { kind = String.fromCharCode(part[0]); want = part.readUInt32LE(1); if (!want) kind = null, want = 5; } else { const q = Buffer.from(new ArrayBuffer(part.length)); part.copy(q); const k = kind; kind = null; want = 5; record(k, q); } } });
  }
  press(mask) { const axis = (a, b) => 128 + (mask & b ? 100 : 0) - (mask & a ? 100 : 0), q = Buffer.from([mask & 255, mask >> 8 & 255, axis(S.left, S.right), axis(S.down, S.up), axis(S.cleft, S.cright), axis(S.cdown, S.cup), mask & 0x40 ? 255 : 0, mask & 0x20 ? 255 : 0, 0, 0]), k = q.toString('hex'); if (k !== this.last) { this.last = k; this.kid.stdin.write(q); } }
  close() { this.kid.kill('SIGKILL'); rmSync(this.home, { recursive: true, force: true }); }
}
async function play(socket) {
  const keys = new Pad(), stats = { scenes: 0, sent: 0, skipped: 0, bytes: 0, sound: 0, quiet: 0, resets: 0, encoding: 0 }; let text = '', open = true, id = 0, seq = 0, ready = false, waiting = 0, encoder = null, failed = false, answered = 0, pieces = [], sound = null, core = null;
  socket.on('close', () => { open = false; }); socket.on('error', () => { open = false; });
  socket.on('data', b => {
    keys.input(b); core?.press(keys.mask()); text = (text + b.toString('latin1')).slice(-4096);
    for (let m; (m = /\x1b\[0n|\x1b_RBI1;[AN];\d+;\d+\x1b\\/.exec(text));) { text = text.slice(m.index + m[0].length); if (m[0] === '\x1b[0n') { waiting = Math.max(0, waiting - 1); answered = performance.now(); continue; } const r = reply(m[0]); if (r?.session !== id) continue; if (r.type === 'ready') ready = true; else failed = true; }
  });
  const until = async (what, ms) => { for (const stop = performance.now() + ms; open && !what();) { if (performance.now() > stop) return false; await delay(2); } return open; };
  const start = async () => { id++; seq = 0; ready = failed = false; encoder = new Encoder(); encoder.level = 6; socket.write(setup({ scene: 3, size: [640, 480], ...(sound ? { sound: 2 } : {}) }, [], id)); return until(() => ready || failed, 5000).then(ok => ok && ready); };
  const take = () => { const p = pieces.splice(0, 8); stats.sound += p.reduce((n, b) => n + b.length, 0); return p; };
  let over = false; const reader = new Reader(), record = (k, b) => {
    if (over || !open) return; // records may still arrive after the caller has gone
    if (k === 'S') { if (sound) pieces.push(...sound.push(new Int16Array(b.buffer, 4), b.readFloatLE(0))); if (pieces.length > 50) { stats.quiet += pieces.length - 10; pieces.splice(0, pieces.length - 10); } if (ready && !failed && pieces.length > 2 && socket.writableLength < 65536) { const wire = frame(join(take()), id, ++seq); stats.bytes += wire.length; socket.write(wire); } return; }
    const t = performance.now(), s = reader.record(k, b); if (!s) return; stats.scenes++; if (!ready || failed || waiting >= WINDOW || socket.writableLength > 4 << 20) { stats.skipped++; return; }
    if (!waiting) answered = performance.now(); const packet = sound ? join(take(), encoder.frame(s)) : encoder.frame(s), bytes = Buffer.alloc(8); bytes.writeUInt32LE(s.tick); bytes.writeUInt32LE(s.pressed, 4); stats.encoding += performance.now() - t;
    const wire = frame(packet, id, ++seq, { kind: 'snapshot', bytes }); stats.sent++; stats.bytes += wire.length; waiting++; socket.write(wire + '\x1b[5n');
  };
  try {
    socket.write(probe); let tokens; if (!await until(() => (tokens = /\x1bP>\|([ -~]*)\x1b\\/.exec(text)), 5000)) return;
    if (!tokens[1].split(' ').includes('SCENE3')) { socket.end('This needs a Relay build with SCENE3.\r\n'); return; }
    if (BITS) sound = await Sound.open(BITS).catch(() => { console.error('opusscript is not installed, so there is no sound.'); return null; });
    socket.write('\x1b[>11u'); if (!await start()) return; let gone = false; core = new Core(record, () => { gone = true; });
    while (open && !gone) { core.press(keys.mask()); if (failed) { stats.resets++; if (stats.resets > 20 || !await start()) return; waiting = 0; } if (waiting && performance.now() - answered > 10000) return; await delay(4); }
    if (gone && open) console.error('The emulator stopped');
  } catch (e) { console.error(e.message); } finally { over = true; core?.close(); sound?.close(); if (open) socket.end(end(id || 1) + '\x1b[<u'); stats.encoding = +(stats.encoding / Math.max(1, stats.sent)).toFixed(1); console.log(JSON.stringify(stats)); }
}
let busy = false;
createServer(socket => { socket.setNoDelay(true); if (busy) { socket.end('Someone is playing.\r\n'); return; } busy = true; play(socket).catch(e => console.error(e.message)).finally(() => { busy = false; }); }).listen(+port, '127.0.0.1', () => console.log(`Ready. In Relay choose Raw TCP, 127.0.0.1, port ${port} and TAF Auto.`));
