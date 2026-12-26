#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createServer } from 'node:net';
import { Disconnected } from '@lowtolerance/taf/session';
import { stdioTransport } from '@lowtolerance/taf/transport/stdio';
import { telnetTransport } from '@lowtolerance/taf/transport/telnet';
import { createLocalAudio } from '@lowtolerance/taf-audio';
import { createRetro } from './app.js';
import { retroSound } from './audio.js';
import { memoryStorage } from './engine.js';
import { folderStorage, play } from './host.js';
import { GAMES, loadCore, scan } from './library.js';
import { BLOCKS } from './pixels.js';

const usage = `Usage: taf-retro [folders or games] [options]

  --blocks <kind>   half, quadrant (default) or sextant (sharpest, if your font has it)
  --ansi            classic BBS terminal: 16 colors and CP437 blocks
  --no-sound        play without sound
  --saves <dir>     where saves go (default: saves)
  --telnet          let callers play over Telnet, on this computer only unless you add --host
  --web             play in the browser, with sound
  --port <number>   the port for --telnet (2424) or --web (3777)
  --host <address>  the address to listen on

Without a folder it looks in games.`;
let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: { blocks: { type: 'string' }, ansi: { type: 'boolean' }, 'no-sound': { type: 'boolean' }, saves: { type: 'string', default: 'saves' }, telnet: { type: 'boolean' }, web: { type: 'boolean' },
    port: { type: 'string' }, host: { type: 'string', default: '127.0.0.1' }, help: { type: 'boolean', short: 'h' } } });
} catch (error) { console.error(`${error.message}\n\n${usage}`); process.exit(2); }
const { values: flags, positionals } = parsed;
if (flags.help) { console.log(usage); process.exit(); }
if (flags.blocks && !BLOCKS.includes(flags.blocks)) { console.error(`--blocks takes ${BLOCKS.join(', ')}.`); process.exit(2); }
const port = Number(flags.port ?? (flags.web ? 3777 : 2424));
if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('--port takes a number up to 65535.'); process.exit(2); }

try {
  const games = scan(positionals.length ? positionals : [GAMES]), services = { ...(flags.blocks && { blocks: flags.blocks }), ...(flags.ansi && { colors: 16 }) };
  if (flags.web) await (await import('./web.js')).serve({ port, host: flags.host, games });
  else if (flags.telnet) {
    const retro = createRetro({ games, core: loadCore, storage: () => memoryStorage() }); // nobody says who they are here, so saves last for the call
    const server = createServer(socket => telnetTransport(socket, { allowPlaintext: true }, async transport => {
      try { await play(transport, retro, services); } catch (error) { if (!(error instanceof Disconnected)) console.error(error); }
      finally { transport.close(); }
    }));
    server.on('error', error => { console.error(error.message); process.exit(1); });
    server.listen(port, flags.host, () => console.log(`${games.length} games at telnet ${flags.host} ${server.address().port}`));
  } else {
    const terminal = stdioTransport();
    // This player sits at the machine, so its speakers are the right ones. Telnet callers never get this.
    const audio = flags['no-sound'] ? null : createLocalAudio();
    try { await play(terminal, createRetro({ games, core: loadCore, storage: folderStorage(flags.saves) }), { ...services, ...(audio && { sound: retroSound(audio.service) }) }); } catch (error) { if (!(error instanceof Disconnected)) throw error; } finally { terminal.close(); await audio?.close(); }
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
