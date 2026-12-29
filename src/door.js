// TAF-Retro as a door for a bulletin board. The board starts this file as a child process and talks to
// it over IPC. One process serves every caller, and nothing that happens here can slow down or stop
// the board. The messages are the ones TAF-DOOM uses, plus 'stream' for sound that never stops.
//
// From the board, each with the caller's id:
//   { t: 'open', id, cols, rows, saves, destination, display?, maxFPS?, colors?, blocks?, sound? }   colors: 16 for classic terminals
//   { t: 'key', id, key }                a TAF key event, from a terminal that reports presses only
//   { t: 'press', id, name, down }       a key going down or up, where the terminal can tell
//   { t: 'resize', id, cols, rows, display? }
//   { t: 'link', id, maxFPS?, display? }   live palette, reduced motion and frame ceiling
//   { t: 'shown', id }                   the last frame was taken. The next one waits for this
//   { t: 'heard', id }                   the caller's terminal answered a probe
//   { t: 'close', id }
// To the board:
//   { t: 'ready', destinations: true }
//   { t: 'frame', id, cols, rows, ch, fg, bg, at }   ch holds code points, 0 for the rest of a wide one
//   { t: 'probe', id }                   ask the terminal to answer once it has drawn everything so far
//   { t: 'stream', id, rate, data }      the next piece of sound: one channel, mu-law, a byte a sample
//   { t: 'end', id, reason, error? }     'left', 'closed' or 'error'
//
// Every caller can play every game listed here, so it lists only the free ones in the catalog. To
// offer others, name a folder of games you may share in RETRO_GAMES.
//
// A caller whose frame is not taken for a while is paused, so a sysop breaking in is not fatal.
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { TerminalSession, Disconnected } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { createRetro } from './app.js';
import { GAMES, loadCore, scan } from './library.js';
import { folderStorage } from './host.js';
import { Keyboard } from './keyboard.js';
import { RATE, squeeze } from './ulaw.js';

const PAUSE_AFTER = 700;
const callers = new Map(), free = scan(GAMES).filter(g => g.source), ids = new Set(free.map(g => g.id));
const games = [...free, ...process.env.RETRO_GAMES ? scan(process.env.RETRO_GAMES).filter(g => !ids.has(g.id)) : []];
const send = message => { if (process.connected) process.send(message, () => {}); };

const validFPS = n => Number.isInteger(n) && n >= 1 && n <= 60;
function updateDisplay(transport, link, { display, maxFPS }) {
  if (validFPS(maxFPS)) link.maxFPS = maxFPS;
  if (!display) return;
  if (validFPS(display.maxFPS))
    link.maxFPS = validFPS(maxFPS) ? Math.min(maxFPS, display.maxFPS) : display.maxFPS;
  if (typeof display.reducedMotion === 'boolean') transport.reducedMotion = display.reducedMotion;
  if (display.encoding === 'cp437' || display.encoding === 'utf8') transport.caps.encoding = display.encoding;
  if ([16, 256, 'truecolor'].includes(display.color)) transport.caps.color = display.color;
}

async function open({ id, cols, rows, saves, destination, maxFPS, display: profile, colors, blocks, sound, rgb565, previewPixels }) {
  if (callers.has(id)) return;
  const transport = new MemoryTransport({ cols, rows, cells: true }), keyboard = new Keyboard();
  // The in-process cell grid is IPC, not the physical display. Without
  // a board-supplied limit keep the original door cadence and shown ACKs.
  const link = {
    maxFPS: 30,
    busy: false, heard: 0, since: 0, probe: () => send({ t: 'probe', id }),
    // Keep TAF's timer on wall time even when the caller's clock is
    // frozen partway through a tick. No repeated 1 ms deadline polling.
    wallClock: () => performance.now(),
    get paused() { return this.busy && this.wallClock() - this.since > PAUSE_AFTER; },
  };
  if (colors === 256) transport.caps.color = 256;
  updateDisplay(transport, link, { display: profile, maxFPS });
  const eligible = () => colors !== 16 && transport.caps.color !== 16 && transport.caps.encoding !== 'cp437';
  // Couple the optional preview to its own shelf grid and shown receipt.
  // The grid remains complete for clients that cannot display this frame.
  let preview;
  const previewDisplay = {
    clear() { preview = undefined; },
    show({ pixels, width, height, pitch = width }, cols, rows, { area, system }) {
      if (!enabled || !eligible() || pixels.length > 524288) return false;
      const trim = system.trim ?? 0;
      if (height <= 2 * trim) return false;
      preview = { area, width, height: height - 2 * trim, pitch,
        pixels: pixels.slice(trim * pitch, (height - trim) * pitch) };
      return false;
    }
  };
  transport.write = grid => {
    const ch = Uint32Array.from(grid.ch, c => c ? c.codePointAt(0) : 0);
    link.busy = true; link.since = performance.now();
    send({ t: 'frame', id, cols: grid.cols, rows: grid.rows, ch, fg: grid.fg, bg: grid.bg, at: grid.at, ...(preview && { preview }) });
    preview = undefined;
    return true;
  };
  // Time stands still while nobody is looking.
  let lost = 0, seen = performance.now();
  const clock = () => {
    const now = performance.now();
    if (link.paused) lost += now - seen;
    seen = now;
    return now - lost;
  };
  callers.set(id, { transport, keyboard, link });
  // Only opted-in hosts receive pixels. Terminal escape sequences never cross IPC.
  const granted = rgb565 === true && eligible();
  let enabled = granted, active = false;
  const display = {
    show({ pixels, width, height, pitch }) {
      if (!enabled || !eligible() || pixels.length > 524288) { this.clear(); return false; }
      active = link.busy = true;
      link.since = performance.now();
      send({ t: 'rgb565', id, cols: transport.cols, rows: transport.rows,
        pixels: pixels.slice(), width, height, pitch });
      return true;
    },
    clear() {
      if (active) send({ t: 'clearBitmap', id });
      active = false;
    }
  };
  callers.get(id).setPixels = on => {
    enabled = granted && on;
    if (!enabled) display.clear();
  };
  const services = { ...(enabled && { display }), ...(enabled && previewPixels === true && { previewDisplay }), keyboard, link, blocks, ...(colors && { colors }), ...(sound && { sound: squeeze(data => send({ t: 'stream', id, rate: RATE, data })) }) };
  let end;
  try { end = await runApp(new TerminalSession(transport), createRetro({ games, destination, core: loadCore, storage: folderStorage(saves), clock }), services); }
  catch (error) { end = error instanceof Disconnected ? { reason: 'closed' } : { reason: 'error', error }; }
  callers.delete(id); transport.close();
  send({ t: 'end', id, reason: end.reason, ...(end.error && { error: String(end.error.message) }) });
}

process.on('message', message => {
  if (message.t === 'open') return void open(message);
  const caller = callers.get(message.id);
  if (!caller) return;
  const { transport, keyboard, link } = caller;
  if (message.t === 'key') transport.send(message.key);
  else if (message.t === 'press') {
    const text = message.text;
    const key = message.down && typeof text === 'string' && text.length <= 256 &&
      !/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(text) ? {text} : undefined;
    keyboard.event(message.name, message.down, false, false, key);
  }
  else if (message.t === 'resize' || message.t === 'link') {
    updateDisplay(transport, link, message);
    if (message.t === 'resize') transport.resize(message.cols, message.rows);
  }
  else if (message.t === 'textOnly' || message.t === 'rgb565') caller.setPixels(message.t === 'rgb565');
  else if (message.t === 'shown') link.busy = false;
  else if (message.t === 'heard') link.heard++;
  else if (message.t === 'close') transport.close();
});
process.on('disconnect', () => process.exit()); // the board is gone
send({ t: 'ready', destinations: true });
