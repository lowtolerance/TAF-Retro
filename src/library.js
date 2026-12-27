// Games and emulators from disk.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { SYSTEMS, gameId, systemOf, titleOf } from './systems.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
export const GAMES = here('../games'), CATALOG = here('../games/catalog.json');
const ENDINGS = new RegExp(`\\.(${[...new Set(Object.values(SYSTEMS).flatMap(s => s.files))].join('|')})$`, 'i'), LARGEST = 33 << 20;

const compiled = new Map();
/** A compiled emulator. Every caller shares the code and has memory of their own. */
export function loadCore(name) {
  if (!compiled.has(name)) compiled.set(name, WebAssembly.compile(readFileSync(here(`../cores/${basename(name)}.wasm`))));
  return compiled.get(name);
}

/** The first game in a zip file, as { name, bytes }, or null. */
export function unzip(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
  let end = zip.length - 22; while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return null;
  for (let i = 0, at = view.getUint32(end + 16, true), n = view.getUint16(end + 10, true); i < n && at + 46 <= zip.length && view.getUint32(at, true) === 0x02014b50; i++) {
    const method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true), long = view.getUint16(at + 28, true), from = view.getUint32(at + 42, true);
    const name = Buffer.from(zip.subarray(at + 46, at + 46 + long)).toString();
    if (ENDINGS.test(name) && size <= LARGEST && (method === 0 || method === 8) && from + 30 <= zip.length) {
      const start = from + 30 + view.getUint16(from + 26, true) + view.getUint16(from + 28, true), data = zip.subarray(start, start + packed);
      return { name: basename(name), bytes: method ? inflateRawSync(data, { maxOutputLength: LARGEST }) : data };
    }
    at += 46 + long + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}

function open(path) {
  const bytes = readFileSync(path);
  return /\.zip$/i.test(path) ? unzip(bytes) : { name: basename(path), bytes };
}

function* walk(path, deep = 0) {
  let info; try { info = statSync(path); } catch { return; }
  if (info.isFile()) { if ((ENDINGS.test(path) || /\.zip$/i.test(path)) && info.size <= LARGEST) yield path; return; }
  if (info.isDirectory() && deep < 8) { let names; try { names = readdirSync(path); } catch { return; } for (const name of names.sort()) if (!name.startsWith('.')) yield* walk(join(path, name), deep + 1); }
}

/** Every game in these files and folders. The same game twice is listed once. */
export function scan(paths) {
  const notes = new Map(existsSync(CATALOG) ? JSON.parse(readFileSync(CATALOG)).map(n => [n.sha256, n]) : []), found = new Map();
  for (const path of [paths].flat().flatMap(p => [...walk(p)])) {
    try {
      const file = open(path), system = file && systemOf(file.name, file.bytes);
      if (!system) continue;
      const hash = createHash('sha256').update(file.bytes).digest('hex'), id = gameId(hash, system), { title, by, license, about, source, options } = notes.get(hash) ?? {};
      if (!found.has(id)) found.set(id, { id, title: title ?? titleOf(basename(path)), system: system.id, ending: file.name.toLowerCase().split('.').at(-1), size: file.bytes.length, by, license, about, source, options, load: () => open(path).bytes });
    } catch {} // an unreadable file is not a game
  }
  return [...found.values()];
}
