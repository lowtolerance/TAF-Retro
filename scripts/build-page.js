// Copy the browser version into a folder that any web server can host. Usage: node scripts/build-page.js <folder>
// Only games whose license covers everything in them go along.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAMES, scan } from '../src/library.js';
import { SYSTEMS } from '../src/systems.js';

const out = process.argv[2];
if (!out) { console.error('Name a folder to write to.'); process.exit(2); }
const root = fileURLToPath(new URL('..', import.meta.url)), taf = fileURLToPath(new URL('.', import.meta.resolve('@lowtolerance/taf')));
const put = (from, to) => { mkdirSync(dirname(join(out, to)), { recursive: true }); cpSync(from, join(out, to)); };
const html = join(root, 'web/index.html');
put(html, 'index.html');
const { imports } = JSON.parse(readFileSync(html, 'utf8').match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
for (const f of new Set(Object.values(SYSTEMS).map(s => s.core))) put(join(root, `cores/${f}.wasm`), `cores/${f}.wasm`);
// Follow the same browser entry point and import map as the live server.
// A missing static import should fail the build before the page gets published.
const seen = new Set();
function follow(to) {
  if (seen.has(to)) return;
  seen.add(to);
  const file = to.startsWith('taf/') ? join(taf, to.slice(4)) :
    to.startsWith('app/') ? join(root, 'src', to.slice(4)) : join(root, 'web', to);
  put(file, to);
  for (const [, name] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)) {
    const specifier = name.startsWith('.') ? name : imports[name];
    if (!specifier) throw Error('Missing browser import for ' + name);
    follow(posix.join(name.startsWith('.') ? posix.dirname(to) : '.', specifier));
  }
}
follow('main.js');
const games = scan([GAMES]).filter(g => g.source && !/NC|by others/.test(g.license));
mkdirSync(join(out, 'roms'), { recursive: true });
// CHIP-8 games are tiny, so they share one file. pack says where in it each one is.
const tiny = []; let at = 0;
for (const g of games) {
  const bytes = g.load();
  if (g.system === 'chip8') { g.pack = [at, bytes.length]; at += bytes.length; tiny.push(bytes); } else writeFileSync(join(out, 'roms', `${g.id}.bin`), bytes);
}
writeFileSync(join(out, 'roms', 'tiny.bin'), Buffer.concat(tiny));
writeFileSync(join(out, 'games.json'), JSON.stringify(games, null, 1));
console.log(`${games.length} games in ${out}`);
