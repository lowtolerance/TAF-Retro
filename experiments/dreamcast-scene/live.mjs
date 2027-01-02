// SPDX-License-Identifier: GPL-2.0-or-later
// Plays a game live in Relay: node live.mjs game.cue [port]. One caller at a time, from this computer only.
// Needs tap and Flycast, built by build.sh, and a checkout of the RBI project. RBI_ROOT points at it.
import { createServer } from 'node:net'; import { spawn } from 'node:child_process'; import { resolve } from 'node:path'; import { pathToFileURL, fileURLToPath } from 'node:url'; import { setTimeout as delay } from 'node:timers/promises';
import { Reader } from './reader.mjs'; import { Encoder } from '../gamecube-scene/encoder.mjs'; import { Plain } from '../gamecube-scene/plain.mjs'; import { join } from '../n64-scene/scene.js'; import { Sound } from '../n64-scene/sound.mjs'; import { Controls } from '../n64-stream/controls.mjs';
const { probe, setup, frame, end, reply } = await import(pathToFileURL(resolve(process.env.RBI_ROOT || new URL('../../../RBI', import.meta.url).pathname, 'transport.mjs')));
const [, , game, port = '4765'] = process.argv; if (!game) throw Error('Usage: node live.mjs game.cue [port]');
const BITS = Number(process.env.SOUND ?? 48000), WINDOW = 3; // pictures the caller may not have answered for yet
const TAP = process.env.DREAMCAST_TAP || fileURLToPath(new URL('../../build/dreamcast-scene/tap', import.meta.url));
// Z X A S are the pad's A B X Y. Q and W are the triggers, Enter is Start, I J K L are the D-pad and the arrows are the stick.
const STICK = { up: 1 << 16, down: 1 << 17, left: 1 << 18, right: 1 << 19 };
const KEYS = new Map([[122, 1], [120, 256], [97, 2], [115, 512], [113, 4096], [119, 8192], [13, 8], [105, 16], [107, 32], [106, 64], [108, 128]]);
class Pad extends Controls { constructor() { super(KEYS); } input(b) { super.input(Buffer.from(b.toString('latin1').replace(/\x1b\[([0-9;:]*)([ABCD])/g, (_, mods, k) => `\x1b[${900 + 'ABCD'.indexOf(k)};${mods.split(';')[1] ?? '1:1'}u`), 'latin1')); } }
['up', 'down', 'right', 'left'].forEach((k, i) => KEYS.set(900 + i, STICK[k]));

class Core {
  constructor() { this.bufs = []; this.size = 0; this.kid = spawn(TAP, [game, '-', '0', '-'], { stdio: ['pipe', 'pipe', 'inherit'] }); this.kid.stdin.on('error', () => {}); this.kid.stdout.on('data', b => { this.bufs.push(b); this.size += b.length; this.wake?.(); }); const gone = () => { this.dead = true; this.wake?.(); }; this.kid.on('error', gone); this.kid.on('close', gone); }
  async take(n) { while (this.size < n) { if (this.dead) throw Error('The emulator stopped'); await new Promise(r => { this.wake = r; }); this.wake = null; } const all = this.bufs.length === 1 ? this.bufs[0] : Buffer.concat(this.bufs); this.bufs = all.length > n ? [all.subarray(n)] : []; this.size -= n; return all.subarray(0, n); }
  async step(mask, record) {
    const axis = (a, b) => (mask & b ? 127 : 0) - (mask & a ? 127 : 0), q = Buffer.alloc(16); q.writeUInt32LE(mask & 0xffff); q.writeInt16LE(axis(STICK.left, STICK.right), 4); q.writeInt16LE(axis(STICK.up, STICK.down), 6); q.writeUInt32LE((mask & 4096 ? 255 : 0) | (mask & 8192 ? 255 << 8 : 0), 8); q.writeUInt32LE(1, 12); this.kid.stdin.write(q);
    // Records are copied, because typed arrays need them aligned.
    for (;;) { const h = Buffer.from(await this.take(5)), k = String.fromCharCode(h[0]), n = h.readUInt32LE(1), b = Buffer.from(new ArrayBuffer(n)); (await this.take(n)).copy(b); if (k === 'E') return b.readUInt32LE(0); record(k, b); }
  }
  close() { this.kid.kill(); }
}
async function play(socket) {
  const keys = new Pad(), core = new Core(), stats = { scenes: 0, sent: 0, skipped: 0, bytes: 0, sound: 0, quiet: 0, resets: 0 }; let text = '', open = true, id = 0, seq = 0, ready = false, waiting = 0, encoder = null, plain = null, failed = false, answered = 0, pieces = [], sound = null;
  socket.on('close', () => { open = false; }); socket.on('error', () => { open = false; });
  socket.on('data', b => {
    keys.input(b); text = (text + b.toString('latin1')).slice(-4096);
    for (let m; (m = /\x1b\[0n|\x1b_RBI1;[AN];\d+;\d+\x1b\\/.exec(text));) { text = text.slice(m.index + m[0].length); if (m[0] === '\x1b[0n') { waiting = Math.max(0, waiting - 1); answered = performance.now(); continue; } const r = reply(m[0]); if (r?.session !== id) continue; if (r.type === 'ready') ready = true; else failed = true; }
  });
  const until = async (what, ms) => { for (const stop = performance.now() + ms; open && !what();) { if (performance.now() > stop) return false; await delay(2); } return open; };
  const start = async () => { id++; seq = 0; ready = failed = false; encoder = new Encoder(); plain = new Plain(); socket.write(setup({ scene: 3, size: [640, 480], ...(sound ? { sound: 2 } : {}) }, [], id)); return until(() => ready || failed, 5000).then(ok => ok && ready); };
  try {
    socket.write(probe); let tokens; if (!await until(() => (tokens = /\x1bP>\|([ -~]*)\x1b\\/.exec(text)), 5000)) return;
    const has = tokens[1].split(' '); if (!['SCENE3', 'SWARM1', 'SORT1'].every(t => has.includes(t))) { socket.end('This needs a Relay build with SCENE3, SWARM1 and SORT1.\r\n'); return; }
    if (BITS) sound = await Sound.open(BITS).catch(() => { console.error('opusscript is not installed, so there is no sound.'); return null; });
    socket.write('\x1b[>11u'); if (!await start()) return;
    const reader = new Reader(); let due = performance.now();
    while (open) {
      const mask = keys.mask(), scenes = []; let span = 0; const tick = await core.step(mask, (k, b) => { if (k === 'S') { span += (b.length / 4 - 1) / b.readFloatLE(0) * 1000; if (sound) pieces.push(...sound.push(new Int16Array(b.buffer, 4), b.readFloatLE(0))); return; } const s = reader.record(k, b); if (s) scenes.push(s); });
      if (failed) { stats.resets++; if (stats.resets > 20 || !await start()) return; waiting = 0; }
      if (pieces.length && ((waiting && performance.now() - answered > 500) || socket.writableLength > 65536)) { stats.quiet += pieces.length; pieces = []; }
      const take = () => { const p = pieces.splice(0, 8); stats.sound += p.reduce((n, b) => n + b.length, 0); return p; };
      for (const s of scenes) {
        stats.scenes++; if (waiting >= WINDOW) { stats.skipped++; continue; }
        if (!waiting) answered = performance.now(); const scene = encoder.frame(plain.frame(s)), packet = sound ? join(take(), scene) : scene, bytes = Buffer.alloc(8); bytes.writeUInt32LE(tick); bytes.writeUInt32LE(mask, 4);
        const wire = frame(packet, id, ++seq, { kind: 'snapshot', bytes }); stats.sent++; stats.bytes += wire.length; waiting++; socket.write(wire + '\x1b[5n');
      }
      if (pieces.length) { const wire = frame(join(take()), id, ++seq); stats.bytes += wire.length; socket.write(wire); }
      // A step runs until the game shows a picture, which can take several ticks or none. The sound it made says how long that was.
      due = Math.max(due + span, performance.now() - 300); const rest = due - performance.now(); if (rest > 1) await delay(rest); else await delay(0);
    }
  } catch (e) { console.error(e.message); } finally { core.close(); sound?.close(); if (open) socket.end(end(id || 1) + '\x1b[<u'); console.log(JSON.stringify(stats)); }
}
let busy = false;
createServer(socket => { socket.setNoDelay(true); if (busy) { socket.end('Someone is playing.\r\n'); return; } busy = true; play(socket).finally(() => { busy = false; }); }).listen(+port, '127.0.0.1', () => console.log(`Ready. In Relay choose Raw TCP, 127.0.0.1, port ${port} and TAF Auto.`));
