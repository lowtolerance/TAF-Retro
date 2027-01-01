// SPDX-License-Identifier: GPL-2.0-or-later
// A headless browser holding the client, for tests.
import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs'; import { execSync } from 'node:child_process';
const { chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright');
export async function open(scale = 1, files = ['view.js']) {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage(); p.on('console', m => console.log('page:', m.text().slice(0, 1500))); p.on('pageerror', e => console.log('page error:', e.message.slice(0, 1500)));
  await p.setContent(`<canvas id=c width=${320 * scale} height=${240 * scale}></canvas>`);
  for (const f of files) await p.addScriptTag({ content: readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '') });
  await p.evaluate(() => { window.b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)); window.grab = () => { const c = document.getElementById('c'), g = c.getContext('webgl2'), a = new Uint8Array(c.width * c.height * 4); g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, a); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); return btoa(s); }; });
  return { b, p, async shot() { const a = Buffer.from(await p.evaluate(() => grab()), 'base64'), W = 320 * scale, H = 240 * scale, o = Buffer.alloc(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) o[(y * W + x) * 3 + c] = a[((H - 1 - y) * W + x) * 4 + c]; return o; } };
}
