import { clientDiagnostics, detectClient } from '@lowtolerance/taf/term/client';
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
export function linkFor(session, transport, linkBytesPerSecond) {
  const write = transport.write, link = {
    busy: false, bytes: 0, bytesPerSecond: linkBytesPerSecond,
  };
  // Only direct byte sessions can answer terminal status requests.
  if (!transport.cells) link.probe = () => session.control(Buffer.from('\x1b[5n'));
  transport.write = function (payload) {
    link.bytes += payload.byteLength ?? 0;
    const ok = write.call(this, payload);
    link.busy = ok === false;
    return ok;
  };
  const resume = () => { link.busy = false; };
  transport.on('drain', resume);
  link.detach = () => { transport.off('drain', resume); transport.write = write; };
  return link;
}

/** Run the app on a byte transport: stdio, Telnet or SSH. Resolves when the caller leaves. */
export async function play(transport, app, services = {}) {
  const { detect, linkBytesPerSecond, onClientReport, graphics, graphicsCaps, ...grants } = services;
  // Reject invalid host options before negotiation consumes any input.
  if (linkBytesPerSecond !== undefined &&
      (transport.cells || !Number.isSafeInteger(linkBytesPerSecond) || linkBytesPerSecond < 1))
    throw RangeError('Expected a positive byte budget on a byte transport');
  if (onClientReport !== undefined && typeof onClientReport !== 'function')
    throw TypeError('Expected a client report callback');
  const forced = services.colors === 16;
  if (detect === true && !forced && !transport.cells) {
    await detectClient(transport, { allow: {
      keyboard: true, mouse: true, pixelMouse: true,
      kittyGraphics: graphics === 'auto',
      sixel: graphics === 'auto',
    } });
  }
  const keyboard = new Keyboard();
  const { caps = {} } = transport;
  const classic = forced || caps.encoding === 'cp437' || caps.color === 16;
  const enhanced = !forced && caps.encoding === 'utf8' && !transport.cells && caps.kittyKeyboard === true;
  const session = new TerminalSession(transport, {
    // TAF's mouse decoder and a custom Kitty decoder cannot own the
    // same bytes. Keep release-aware gameplay when both are available.
    mouse: !classic && !enhanced && !transport.cells && caps.mouse === 'sgr' ? 'sgr' : false,
    linkBytesPerSecond, diagnostics: !!onClientReport,
    createDecoder: enhanced ? kittyDecoder(keyboard, {
      confirmed: true, interrupt: () => transport.kind === 'stdio' && transport.close(),
    }) : undefined,
  });
  const link = linkFor(session, transport, linkBytesPerSecond);
  // Keep the legacy colors service while distinguishing a negotiated
  // starting palette from an explicit, permanent classic-only grant.
  if (classic && !forced) link.negotiatedColors = true;
  let display;
  try {
    if (!classic && !transport.cells)
      display = gameDisplay(session, { ...graphicsCaps, ...caps }, graphics, () => ({ ...graphicsCaps, ...transport.caps }));
    if (enhanced) {
      transport.setKeyboardReset?.(Buffer.from(KEYS_OFF + '\x1b[?1004l'));
      session.control(Buffer.from('\x1b[?1004h' + KEYS_ON));
    }
    return await runApp(session, app, { keyboard, link, ...grants, display, ...(classic && { colors: 16 }) });
  } finally {
    display?.clear();
    link.detach();
    if (!session.closed && enhanced) {
      session.control(Buffer.from(KEYS_OFF + '\x1b[?1004l'));
      if (!link.busy) transport.setKeyboardReset?.(undefined);
    }
    // Never expose the host session, raw input or remote endpoint to the app.
    // Reporting is optional and cannot replace a game's result or error.
    if (onClientReport) {
      try {
        await onClientReport(Object.freeze({
          terminal: clientDiagnostics(session, grants.audio),
          gameKeyboard: enhanced ? 'kitty' : transport.cells ? 'cells' : 'tap',
          gameGraphics: display?.mode ?? 'text',
        }));
      } catch { /* Host observer failed after cleanup. */ }
    }
  }
}
