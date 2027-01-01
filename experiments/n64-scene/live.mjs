// SPDX-License-Identifier: GPL-2.0-or-later
// Plays a game live in Relay: node live.mjs game.z64 [port]. One caller at a time, from this computer only.
// Needs ./tap, built as README.md says, and a checkout of the RBI project. RBI_ROOT points at it.
import { createServer } from 'node:net'; import { spawn } from 'node:child_process'; import { resolve } from 'node:path'; import { pathToFileURL } from 'node:url'; import { setTimeout as delay } from 'node:timers/promises';
import { Reader } from './reader.mjs'; import { Encoder } from './encoder.mjs'; import { join } from './scene.js'; import { Sound } from './sound.mjs'; import { family } from './pairs.mjs'; import { Controls } from '../n64-stream/controls.mjs';
const { probe, setup, frame, end, reply } = await import(pathToFileURL(resolve(process.env.RBI_ROOT || new URL('../../../RBI', import.meta.url).pathname, 'transport.mjs')));
const [, , rom, port = '4764'] = process.argv; if (!rom) throw Error('Usage: node live.mjs game.z64 [port]');
// SOUND=0 turns sound off. Any other number is bits a second.
const BITS = Number(process.env.SOUND ?? 32000);
const TICK = 1000 / 60, WINDOW = 3; // pictures the caller may not have answered for yet

// The emulator, one step at a time. Memory follows along here, as in log.mjs.
class Core {
  constructor() { this.words = new Uint32Array(2 << 20); this.ram = new Uint8Array(this.words.buffer); this.bufs = []; this.size = 0; this.kid = spawn(process.env.N64_TAP || './tap', [rom, '-', '0', '-'], { stdio: ['pipe', 'pipe', 'inherit'] }); this.kid.stdin.on('error', () => {}); this.kid.stdout.on('data', b => { this.bufs.push(b); this.size += b.length; this.wake?.(); }); const gone = () => { this.dead = true; this.wake?.(); }; this.kid.on('error', gone); this.kid.on('close', gone); }
  async take(n) { while (this.size < n) { if (this.dead) throw Error('The emulator stopped'); await new Promise(r => { this.wake = r; }); this.wake = null; } const all = this.bufs.length === 1 ? this.bufs[0] : Buffer.concat(this.bufs); this.bufs = all.length > n ? [all.subarray(n)] : []; this.size -= n; return all.subarray(0, n); }
  async step(pad, x, y, ticks, task, sound) {
    const q = Buffer.alloc(12); q.writeUInt32LE(pad); q.writeInt16LE(x, 4); q.writeInt16LE(y, 6); q.writeUInt32LE(ticks, 8); this.kid.stdin.write(q);
    for (;;) {
      const h = await this.take(5), k = String.fromCharCode(h[0]), b = await this.take(h.readUInt32LE(1));
      if (k === 'E') return { tick: b.readUInt32LE(0), gamma: b.readUInt32LE(4) };
      if (k === 'S') { sound(new Int16Array(b.buffer.slice(b.byteOffset + 4, b.byteOffset + b.length)), b.readFloatLE(0)); continue; }
      if (k !== 'T') continue; const pages = b.readUInt32LE(20);
      for (let i = 0; i < pages; i++) this.ram.set(b.subarray(24 + pages * 2 + i * 4096, 24 + pages * 2 + (i + 1) * 4096), b.readUInt16LE(24 + i * 2) * 4096);
      task(b.readUInt32LE(4), b.readUInt32LE(16));
    }
  }
  close() { this.kid.kill(); }
}
async function play(socket) {
  const keys = new Controls(), core = new Core(), stats = { scenes: 0, sent: 0, skipped: 0, bytes: 0, sound: 0, quiet: 0, resets: 0 }; let text = '', open = true, id = 0, seq = 0, ready = false, waiting = 0, encoder = null, gamma = 0, failed = false, width = 320, answered = 0, pieces = [], sound = null;
  socket.on('close', () => { open = false; }); socket.on('error', () => { open = false; });
  socket.on('data', b => {
    keys.input(b); text = (text + b.toString('latin1')).slice(-4096);
    for (let m; (m = /\x1b\[0n|\x1b_RBI1;[AN];\d+;\d+\x1b\\/.exec(text));) { text = text.slice(m.index + m[0].length); if (m[0] === '\x1b[0n') { waiting = Math.max(0, waiting - 1); answered = performance.now(); continue; } const r = reply(m[0]); if (r?.session !== id) continue; if (r.type === 'ready') ready = true; else failed = true; }
  });
  const until = async (what, ms) => { for (const stop = performance.now() + ms; open && !what();) { if (performance.now() > stop) return false; await delay(2); } return open; };
  // A new scene starts from nothing, so the next packet carries everything in the picture.
  const start = async () => { id++; seq = 0; ready = failed = false; encoder = new Encoder(); socket.write(setup({ scene: 1, size: [width, width * 3 / 4], ...(sound ? { sound: 2 } : {}) }, [], id)); return until(() => ready || failed, 5000).then(ok => ok && ready); };
  try {
    socket.write(probe); let tokens; if (!await until(() => (tokens = /\x1bP>\|([ -~]*)\x1b\\/.exec(text)), 5000)) return;
    if (!tokens[1].split(' ').includes('SCENE1')) { socket.end('This needs a Relay build with SCENE1.\r\n'); return; }
    if (BITS) sound = await Sound.open(BITS).catch(() => { console.error('opusscript is not installed, so there is no sound.'); return null; });
    socket.write('\x1b[>11u'); if (!await start()) return;
    const reader = new Reader(), kinds = new Map(); let due = performance.now(), tick = 0;
    while (open) {
      const mask = keys.mask(), scenes = [], on = b => (mask & b ? 80 : 0), x = on(128) - on(64), y = on(16) - on(32);
      const r = await core.step(mask & ~240, x, y, 1, (root, data) => { if (!kinds.has(data)) kinds.set(data, family(core.words, data).kind); const kind = kinds.get(data); if (kind) scenes.push(reader.read(core.words, root, kind)); }, (pcm, rate) => { if (sound) pieces.push(...sound.push(pcm, rate)); });
      tick = r.tick; gamma = r.gamma;
      if (failed) { stats.resets++; if (stats.resets > 20 || !await start()) return; waiting = 0; }
      // A caller that has stopped answering should not come back to a backlog of sound.
      if (pieces.length && ((waiting && performance.now() - answered > 500) || socket.writableLength > 65536)) { stats.quiet += pieces.length; pieces = []; }
      const take = () => { const p = pieces.splice(0, 8); stats.sound += p.reduce((n, b) => n + b.length, 0); return p; };
      for (const s of scenes) {
        // Games can switch to high resolution. The scene then starts again in the new size.
        const wide = s.width > 480 ? 640 : 320; if (s.draws.length && wide !== width) { width = wide; if (!await start()) return; waiting = 0; }
        stats.scenes++; if (waiting >= WINDOW) { stats.skipped++; continue; }
        s.gamma = gamma; if (!waiting) answered = performance.now(); const packet = sound ? join(take(), encoder.frame(s)) : encoder.frame(s), bytes = Buffer.alloc(8); bytes.writeUInt32LE(tick); bytes.writeUInt32LE(mask, 4);
        const wire = frame(packet, id, ++seq, { kind: 'snapshot', bytes }); stats.sent++; stats.bytes += wire.length; waiting++; socket.write(wire + '\x1b[5n');
      }
      if (pieces.length) { const wire = frame(join(take()), id, ++seq); stats.bytes += wire.length; socket.write(wire); }
      due = Math.max(due + TICK, performance.now() - 300); // catch up after a slow moment, or sound falls behind for good
      const rest = due - performance.now(); if (rest > 1) await delay(rest); else await delay(0);
    }
  } catch (e) { console.error(e.message); } finally { core.close(); sound?.close(); if (open) socket.end(end(id || 1) + '\x1b[<u'); console.log(JSON.stringify(stats)); }
}
let busy = false;
createServer(socket => { socket.setNoDelay(true); if (busy) { socket.end('Someone is playing.\r\n'); return; } busy = true; play(socket).finally(() => { busy = false; }); }).listen(+port, '127.0.0.1', () => console.log(`Ready. In Relay choose Raw TCP, 127.0.0.1, port ${port} and TAF Auto.`));
