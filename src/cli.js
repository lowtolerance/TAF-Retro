#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createServer } from 'node:net';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { Disconnected } from '@lowtolerance/taf/session';
import { stdioTransport } from '@lowtolerance/taf/transport/stdio';
import { telnetTransport } from '@lowtolerance/taf/transport/telnet';
import { createRetro } from './app.js';
import { memoryStorage } from './engine.js';
import { folderStorage, play } from './host.js';
import { GAMES, loadCore, scan } from './library.js';
import { BLOCKS } from './pixels.js';

const usage = `Usage: taf-retro [folders or games] [options]

  --graphics <mode> local only: text (default), auto, kitty or sixel
  --cell <WxH>      actual pixel size of a character for Sixel (e.g. 8x16)
  --blocks <kind>   half, quadrant (default) or sextant (sharpest, if your font has it)
  --bytes-per-second <n> soft per-caller terminal output budget
  --diagnostics     print the terminal session report on stderr after exit
  --detect          negotiate key releases and shelf pointer support
  --audio           request speakers on this local interactive terminal only
  --no-preview      keep the shelf still without starting emulators
  --ansi            classic BBS terminal: 16 colors and CP437 blocks
  --saves <dir>     where saves go (default: saves)
  --telnet          let callers play over Telnet, on this computer only unless you add --host
  --web             play in the browser, with sound
  --port <number>   the port for --telnet (2424) or --web (3777)
  --host <address>  the address to listen on

Without a folder it looks in games.`;
let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: { audio: { type: 'boolean' }, 'no-preview': { type: 'boolean' }, 'bytes-per-second': { type: 'string' }, diagnostics: { type: 'boolean' }, detect: { type: 'boolean' }, graphics: { type: 'string', default: 'text' }, cell: { type: 'string' }, blocks: { type: 'string' }, ansi: { type: 'boolean' }, saves: { type: 'string', default: 'saves' }, telnet: { type: 'boolean' }, web: { type: 'boolean' },
    port: { type: 'string' }, host: { type: 'string', default: '127.0.0.1' }, help: { type: 'boolean', short: 'h' } } });
} catch (error) { console.error(`${error.message}\n\n${usage}`); process.exit(2); }
const { values: flags, positionals } = parsed;
if (flags.help) { console.log(usage); process.exit(); }
const rate = flags['bytes-per-second'];
if (rate !== undefined && (!/^[1-9]\d*$/.test(rate) || !Number.isSafeInteger(Number(rate)))) {
  console.error('--bytes-per-second takes a positive integer.'); process.exit(2);
}
if (flags.web && (rate !== undefined || flags.diagnostics)) {
  console.error('Terminal budgets and diagnostics apply to local and Telnet sessions.'); process.exit(2);
}
if (flags.audio && (flags.web || flags.telnet || !process.stdin.isTTY || !process.stdout.isTTY ||
    process.env.SSH_CLIENT || process.env.SSH_CONNECTION || process.env.SSH_TTY)) {
  console.error('--audio requires a local interactive terminal.'); process.exit(2);
}
if (flags.web && flags['no-preview']) {
  console.error('Use P on the browser shelf to turn previews off.'); process.exit(2);
}
const terminalOptions = {
  ...(flags['no-preview'] && { previews: false }),
  ...(rate !== undefined && { linkBytesPerSecond: Number(rate) }),
  ...(flags.diagnostics && { onClientReport: report => console.error(JSON.stringify(report)) }),
};
if (flags.blocks && !BLOCKS.includes(flags.blocks)) { console.error(`--blocks takes ${BLOCKS.join(', ')}.`); process.exit(2); }
const port = Number(flags.port ?? (flags.web ? 3777 : 2424));
if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('--port takes a number up to 65535.'); process.exit(2); }

try {
  const games = scan(positionals.length ? positionals : [GAMES]), services = { ...terminalOptions, detect: flags.detect, ...(flags.blocks && { blocks: flags.blocks }), ...(flags.ansi && { colors: 16 }) };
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
    if (!['text','auto','kitty','sixel'].includes(flags.graphics)) throw Error('Invalid graphics mode');
    const [cellWidth, cellHeight] = (flags.cell ?? '').split('x').map(Number);
    if (flags.graphics === 'sixel' && !/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(flags.cell ?? '')) throw Error('Sixel requires --cell WxH');
    if (process.stdout.isTTY) {
      services.detect ||= flags.graphics === 'auto';
      services.graphics = flags.graphics;
      services.graphicsCaps = {
        kittyGraphics: flags.graphics === 'kitty',
        sixel: flags.graphics === 'sixel', cellWidth, cellHeight
      };
    }
    const engine = flags.audio ? await import('@lowtolerance/taf-audio') : null;
    const terminal = stdioTransport(flags.ansi ? { caps: makeCaps('ansi') } : {});
    let audio, audioError;
    try {
      if (engine) {
        try {
          audio = engine.createLocalAudio({ onerror: e => { audioError = e; } });
          services.audio = audio.service;
        } catch (error) { audioError = error; }
      }
      await play(terminal, createRetro({ games, core: loadCore, storage: folderStorage(flags.saves) }), services);
    } catch (error) {
      if (!(error instanceof Disconnected)) throw error;
    } finally {
      terminal.close();
      await audio?.close();
      if (audioError) console.error('Local audio unavailable:', audioError.message);
    }
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
