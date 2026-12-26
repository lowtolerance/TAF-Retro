// Fetch free homebrew games from the people who made them, or from Homebrew Hub. Each must match its checksum.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CATALOG, GAMES } from '../src/library.js';

let failed = 0;
for (const { file, title, url, sha256 } of JSON.parse(readFileSync(CATALOG))) {
  const path = join(GAMES, file);
  if (!url || existsSync(path)) { console.log(`have  ${title}`); continue; }
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`the server said ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('the file has changed since it was checked');
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); console.log(`got   ${title}`);
  } catch (error) { failed++; console.log(`no    ${title}: ${error.message}`); }
}
process.exitCode = failed ? 1 : 0;
