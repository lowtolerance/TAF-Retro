import { detectClient } from '@lowtolerance/taf/term/client';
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
  const resume = () => { link.busy = false; };
  transport.on('drain', resume);
  link.detach = () => { transport.off('drain', resume); transport.write = write; };
  return link;
}

/** Run the app on a byte transport: stdio, Telnet or SSH. Resolves when the caller leaves. */
export async function play(transport, app, services = {}) {
  const { detect, ...grants } = services;
  const forced = services.colors === 16;
  if (detect === true && !forced && !transport.cells) {
    await detectClient(transport, { allow: {
      keyboard: true,
      kittyGraphics: services.graphics === 'auto',
      sixel: services.graphics === 'auto',
    } });
  }
  const keyboard = new Keyboard();
  const { caps } = transport;
  const classic = forced || caps.encoding === 'cp437' || caps.color === 16;
  const enhanced = !forced && caps.encoding === 'utf8' && !transport.cells && caps.kittyKeyboard === true;
  const session = new TerminalSession(transport, {
    mouse: false,
    createDecoder: enhanced ? kittyDecoder(keyboard, {
      confirmed: true, interrupt: () => transport.kind === 'stdio' && transport.close(),
    }) : undefined,
  });
  const link = linkFor(session, transport);
  try {
    const display = classic || transport.cells ? undefined : gameDisplay(
      { ...services.graphicsCaps, ...caps }, services.graphics,
      (bytes, cleanup) => cleanup ? session.control(Buffer.from(bytes)) : session.tryBitmap(Buffer.from(bytes)));
    if (enhanced) {
      transport.setKeyboardReset?.(Buffer.from(KEYS_OFF + '\x1b[?1004l'));
      session.control(Buffer.from('\x1b[?1004h' + KEYS_ON));
    }
    return await runApp(session, app, { keyboard, link, ...grants, display, ...(classic && { colors: 16 }) });
  } finally {
    link.detach();
    if (!session.closed && enhanced) {
      session.control(Buffer.from(KEYS_OFF + '\x1b[?1004l'));
      if (!link.busy) transport.setKeyboardReset?.(undefined);
    }
  }
}
