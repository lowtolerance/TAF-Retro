// Serve the browser version: the same app, running in the page on TAF's cell transport.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const taf = fileURLToPath(new URL('.', import.meta.resolve('@lowtolerance/taf')));
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', wasm: 'application/wasm' };

export async function serve({ port, host, games }) {
  const byId = new Map(games.map(g => [g.id, g]));
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://x').pathname;
    const send = (type, body) => { response.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }); response.end(body); };
    try {
      if (/^\/retro(?:\/(?:game\/)?[a-z0-9][a-z0-9_-]{0,63})?$/.test(url)) {
        // Keep the static export relative. Only live nested URLs need a root base.
        const page = await readFile(here('../web/index.html'), 'utf8');
        return send(TYPES.html, page.replace('<head>', '<head><base href="/">'));
      }
      if (url === '/games.json') return send('application/json', JSON.stringify(games));
      const game = byId.get(url.match(/^\/roms\/(\w+)\.bin$/)?.[1]);
      if (game) return send('application/octet-stream', await game.load());
      const file = url === '/' ? here('../web/index.html') : /^\/cores\/\w+\.wasm$/.test(url) ? here('..' + url) : /^\/app\/[\w-]+\.js$/.test(url) ? here('.' + url.slice(4)) :
        /^\/taf\/[\w/-]+\.js$/.test(url) ? taf + url.slice(5) : /^\/[\w-]+\.js$/.test(url) ? here('../web' + url) : null;
      if (!file) throw 0;
      send(TYPES[file.split('.').at(-1)], await readFile(file));
    } catch { response.writeHead(404); response.end('Not found'); }
  });
  await new Promise((ok, no) => server.once('error', no).listen(port, host, ok));
  console.log(`${games.length} games at http://${host}:${server.address().port}`);
  return server;
}
