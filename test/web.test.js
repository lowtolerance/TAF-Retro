import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { serve } from '../src/web.js';
import { nativeDisplay } from '../web/display.js';

test('native browser output is opt-in and handles pitch, overscan, color, reuse and return to text', () => {
  let image, allocations = 0, draws = 0, frames = 0;
  const source = { getContext() {
    return {
      createImageData(width, height) {
        allocations++;
        return { width, height, data: new Uint8ClampedArray(width * height * 4) };
      },
      putImageData(frame) { image = frame; },
    };
  } };
  const output = { drawImage(surface, x, y, w, h) {
    assert.equal(surface, source);
    assert.deepEqual([x, y, w, h], [0, 0, 800, 600]);
    draws++;
  } };
  const display = nativeDisplay(() => source, () => { frames++; });
  const frame = {
    width: 2, height: 4, pitch: 3,
    pixels: Uint16Array.of(0, 0, 0, 0xf800, 0x07e0, 0, 0x001f, 0xffff, 0, 0, 0),
  };
  assert.equal(display.show(frame), false);
  assert.equal(allocations, 0);
  display.enabled = true;
  const show = gamma => display.show(frame, 80, 24, {system:{trim:1}, gamma});
  assert.equal(show(1), true);
  frame.pixels.fill(0x4208);
  assert.equal(display.paint(output, 800, 600), true);
  assert.equal(draws, 1);
  assert.equal(output.imageSmoothingEnabled, false);
  assert.deepEqual([source.width, source.height], [2, 2]);
  assert.deepEqual([...image.data], [255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,255,255]);
  show(1);
  const before = image.data[0];
  show(1.45);
  assert.ok(image.data[0] > before);
  assert.equal(allocations, 1);
  assert.equal(frames, 3);
  display.clear();
  assert.equal(display.paint(output, 800, 600), false);
  assert.equal(show(1), true);
  display.enabled = false;
  assert.equal(display.paint(output, 800, 600), false);
  assert.equal(show(1), false);
});

test('bad or unavailable native surfaces yield to the same-frame text fallback', () => {
  const display = nativeDisplay(() => ({getContext: () => null}), () => assert.fail('Invalid frame'));
  display.enabled = true;
  const frame = {width: 2, height: 2, pitch: 2, pixels: new Uint16Array(4)};
  assert.equal(display.show({...frame, pitch: 1}), false);
  assert.equal(display.show({...frame, pixels: new Uint16Array(3)}), false);
  assert.equal(display.show({...frame, width: 4096, pitch: 4096, height: 4096}), false);
  assert.equal(display.enabled, true);
  assert.equal(display.show(frame), false);
  assert.equal(display.active, false);
  assert.equal(display.enabled, false);
});

test('the static build and live server deliver the same browser modules for the pinned TAF SDK', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'retro-web-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build-page.js', import.meta.url)), dir]);
  const server = await serve({host:'127.0.0.1', port:0, games:[]});
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const files = readdirSync(dir, {recursive:true}).map(path => path.split(sep).join('/'));
  for (const path of ['main.js', 'app/controller.js', 'display.js', 'taf/web/shims/globals.js',
      'taf/game/fixed-step.js', 'taf/session/mouse.js', 'taf/term/width.js']) assert.ok(files.includes(path), path);
  for (const path of files.filter(path => path.endsWith('.js') || path === 'index.html')) {
    const response = await fetch(base + (path === 'index.html' ? '' : path));
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), path.endsWith('.js') ? /javascript/ : /text\/html/);
    assert.equal(await response.text(), readFileSync(join(dir, path), 'utf8'), path);
  }
});

test('a native shelf preview stays inside its cell rectangle and follows canvas resizes', () => {
  const image = { getContext: () => ({
    createImageData: (width, height) => ({width, height, data: new Uint8ClampedArray(width * height * 4)}),
    putImageData() {},
  }) };
  const calls = [], target = { drawImage: (...args) => calls.push(args) };
  const preview = nativeDisplay(() => image);
  preview.enabled = true;
  assert.equal(preview.show({width:2, height:1, pitch:2, pixels:Uint16Array.of(0, 0xffff)},
    80, 25, {area:{x:35, y:5, w:40, h:10}}), true);
  assert.equal(preview.resolution, '2 × 1');
  assert.equal(preview.paint(target, 800, 500), true);
  assert.equal(preview.paint(target, 1600, 1000), true);
  assert.deepEqual(calls, [[image,350,100,400,200], [image,700,200,800,400]]);
  preview.clear();
  assert.equal(preview.paint(target, 1600, 1000), false);
});
