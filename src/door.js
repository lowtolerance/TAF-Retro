// TAF-Retro as a door for a bulletin board. The board starts this file as a child process and talks to
// it over IPC. One process serves every caller, and nothing that happens here can slow down or stop
// the board. The messages are the ones TAF-DOOM uses, plus 'stream' for sound that never stops.
//
// From the board, each with the caller's id:
//   { t: 'open', id, cols, rows, saves, colors?, blocks?, sound? }   colors: 16 for classic terminals
//   Optional open fields: gameId (catalog ID), rbi:true after negotiation, rbiState:true for diagnostics.
//   rbiAudio:true grants live mono Opus in RBI frames when the optional codec is installed.
//   { t: 'rbi', id, data }              one complete ready/reset APC from Relay
//   { t: 'rbiOff', id }                 withdraw the display grant
//   { t: 'key', id, key }                a TAF key event, from a terminal that reports presses only
//   { t: 'press', id, name, down }       a key going down or up, where the terminal can tell
//   { t: 'resize', id, cols, rows }
//   { t: 'shown', id }                   the last frame was taken. The next one waits for this
//   { t: 'heard', id }                   the caller's terminal answered a probe
//   { t: 'close', id }
// To the board:
//   { t: 'ready' }
//   { t: 'frame', id, cols, rows, ch, fg, bg, at }   ch holds code points, 0 for the rest of a wide one
//   { t: 'rbi', id, kind, data, session, sequence }  send data verbatim. Reply 'shown' for kind 'frame'.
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

async function open({ id, cols, rows, saves, colors, blocks, sound, gameId, rbi, rbiState, rbiAudio }) {
  if (callers.has(id)) return;
  const transport = new MemoryTransport({ cols, rows, cells: true }), keyboard = new Keyboard();
  const link = { busy: false, heard: 0, since: 0, probe: () => send({ t: 'probe', id }) };
  transport.write = grid => {
    const ch = Uint32Array.from(grid.ch, c => c ? c.codePointAt(0) : 0);
    link.busy = true; link.since = performance.now();
    send({ t: 'frame', id, cols: grid.cols, rows: grid.rows, ch, fg: grid.fg, bg: grid.bg, at: grid.at });
    return true;
  };
  // Time stands still while nobody is looking.
  let lost = 0, seen = performance.now();
  const clock = () => {
    const now = performance.now();
    if (link.busy && now - link.since > PAUSE_AFTER) lost += now - seen;
    seen = now;
    return now - lost;
  };
  const caller = { transport, keyboard, link };
  callers.set(id, caller);
  const services = { keyboard, link, blocks, ...(colors && { colors }), ...(sound && { sound: squeeze(data => send({ t: 'stream', id, rate: RATE, data })) }) };
  if (typeof gameId === 'string') services.gameId = gameId;
  if (rbi === true) {
    // Keep the Node-only encoder out of the browser and ordinary ANSI calls.
    try {
      const { createRbi } = await import('./rbi.js');
      const Opus = rbiAudio === true ? await import('opusscript').then(m => m.default, () => null) : null;
      if (!caller.revoked) services.rbi = caller.rbi = createRbi({ state: rbiState === true, Opus, fallback: services.sound, send(message) {
        if (message.kind === 'frame') { link.busy = true; link.since = performance.now(); }
        send({ t: 'rbi', id, ...message });
      } });
      if (caller.rbi?.audio) services.sound = caller.rbi.audio;
    } catch { /* Optional encoder unavailable. Use the existing cell renderer. */ }
  }
  let end;
  try { end = await runApp(new TerminalSession(transport), createRetro({ games, core: loadCore, storage: folderStorage(saves), clock }), services); }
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
  else if (message.t === 'press') keyboard.event(message.name, message.down);
  else if (message.t === 'rbi') caller.rbi?.reply(message.data);
  else if (message.t === 'rbiOff') { caller.revoked = true; caller.rbi?.disable(); }
  else if (message.t === 'resize') { caller.rbi?.end(); transport.resize(message.cols, message.rows); }
  else if (message.t === 'shown') link.busy = false;
  else if (message.t === 'heard') link.heard++;
  else if (message.t === 'close') transport.close();
});
process.on('disconnect', () => process.exit()); // the board is gone
send({ t: 'ready' });
