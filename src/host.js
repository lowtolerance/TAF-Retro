import { gameDisplay } from './bitmap.js';
// Glue between a terminal connection and the app, for hosts that own the transport.
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { TerminalSession } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { Keyboard, kittyDecoder, KEYS_ON, KEYS_OFF } from './keyboard.js';

/** Saves as files in a folder. Give each caller their own. */
export function folderStorage(dir) {
  const at = name => join(dir, basename(name));
  return {
    read(name) { try { return new Uint8Array(readFileSync(at(name))); } catch { return null; } },
    write(name, bytes) { mkdirSync(dir, { recursive: true }); writeFileSync(`${at(name)}.new`, bytes); renameSync(`${at(name)}.new`, at(name)); /* never half a save */ },
    remove(name) { rmSync(at(name), { force: true }); },
  };
}

/** What the app needs to know about the line: is it full, and has the terminal caught up? */
export function linkFor(session, transport) {
  const write = transport.write, link = {
    busy: false, bytes: 0,
    probe() { session.control(Buffer.from('\x1b[5n')); }, // every terminal answers "ESC [ 0 n"
  };
  transport.write = function (bytes) { link.bytes += bytes.length; const ok = write.call(this, bytes); link.busy = ok === false; return ok; };
  transport.on('drain', () => { link.busy = false; });
  return link;
}

/** Run the app on a byte transport: stdio, Telnet or SSH. Resolves when the caller leaves. */
export async function play(transport, app, services = {}) {
  const keyboard = new Keyboard();
  const session = new TerminalSession(transport, { createDecoder: kittyDecoder(keyboard, { interrupt: () => transport.kind === 'stdio' && transport.close() }) });
  const { caps } = transport, colors = services.colors ?? (caps.encoding === 'cp437' || caps.color === 16 ? 16 : undefined);
  const link = linkFor(session, transport);
  const display = colors === 16 || transport.cells ? undefined : gameDisplay(
    { ...services.graphicsCaps, ...caps }, services.graphics,
    (bytes, cleanup) => cleanup ? session.control(Buffer.from(bytes)) : session.tryBitmap(Buffer.from(bytes)));
  if (colors !== 16) session.control(Buffer.from(KEYS_ON));
  try { return await runApp(session, app, { keyboard, link, ...services, display, ...(colors && { colors }) }); }
  finally { if (!session.closed && colors !== 16) session.control(Buffer.from(KEYS_OFF)); }
}
