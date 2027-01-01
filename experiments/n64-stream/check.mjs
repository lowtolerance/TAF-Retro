import { Engine, terminal } from '@lowtolerance/rbi';
import { N64Stream } from './n64.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

// Synthetic source with an independent scanline oracle. Alternate flat and
// shaded right triangles and inject one pixel outside the command stream.
export function fixture(frame) {
  const x = frame % 100, y = 20, side = 192, shade = frame % 2;
  const words = [
    0xff10013f, 0, 0xef300000, 0, 0xf7000000, 0x00010001, 0xf64fc3bc, 0,
    0xef000000, 0, 0xfa000000, 0xff0000ff,
    (shade ? 0xcc800000 : 0xc8800000) | ((y+side)*4), (y*4 << 16) | y*4,
    (x+side)<<16, -65536, x<<16, 0, x<<16, 0,
  ];
  if (shade) words.push(0x000000ff, 0x000000ff, 0x00010000, 0, ...Array(12).fill(0));
  const pixels = new Uint16Array(320*240).fill(1);
  for (let j = 0; j < side; j++) for (let i = 0; i < side-j; i++)
    pixels[(y+j)*320+x+i] = shade ? ((i>>3)<<11) | 0x7c1 : 0xf801;
  if (frame % 5 === 4) pixels[frame % 320] = 63;
  return { words: Uint32Array.from(words), pixels };
}

// Repeated big-endian records: origin, word count, words, packed scanout.
export function* capture(bytes, width, height) {
  for (let pos = 0; pos < bytes.length;) {
    if (bytes.length-pos < 8) throw RangeError('Short header');
    const origin = bytes.readUInt32BE(pos), n = bytes.readUInt32BE(pos+4);
    pos += 8;
    if (n > 1048576 || bytes.length-pos < n*4+width*height*2) throw RangeError('Bad record');
    const words = Uint32Array.from({ length:n }, (_,i) => bytes.readUInt32BE(pos+i*4));
    pos += n*4;
    const pixels = Uint16Array.from({ length:width*height }, (_,i) => bytes.readUInt16BE(pos+i*2));
    pos += width*height*2;
    yield { words, pixels, origin };
  }
}

export function verify(frames, w = 320, h = 240) {
  const stream = new N64Stream(w,h), client = new Engine(stream.setup);
  const paintOnly = new N64Stream(w,h);
  const stats = { frames:0, shapeFrames:0, repairedShapeFrames:0, packetBytes:0, paintOnlyBytes:0,
    setupBytes:terminal.setup(stream.setup).length, framedBytes:0, encodeMs:0 };
  const channel = x => Math.floor((x & 31)*8.25);
  for (const frame of frames) {
    const start = performance.now();
    const r = stream.frame(frame);
    stats.encodeMs += performance.now()-start;
    const { picture } = client.frame(r.packet);
    assert.equal(picture.length,w*h);
    for (let i=0; i<picture.length; i++) {
      const p = frame.pixels[i];
      const rgb = channel(p>>11)*65536 + channel(p>>6)*256 + channel(p>>1);
      if (picture[i] !== rgb) throw Error('Mismatch on frame '+stats.frames+' at pixel '+i);
    }
    stats.frames++;
    stats.packetBytes += r.packet.length;
    assert.ok(r.packet.length <= r.baseline);
    stats.paintOnlyBytes += paintOnly.frame({ pixels:frame.pixels }).packet.length;
    stats.framedBytes += terminal.frame(r.packet, 1, stats.frames).length;
    if (r.usedShapes) {
      stats.shapeFrames++;
      if (r.mismatches) stats.repairedShapeFrames++;
    }
  }
  assert.ok(stats.frames);
  return stats;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , path, width='320', height='240'] = process.argv;
  console.log(path ? verify(capture(readFileSync(path), +width, +height), +width, +height)
    : verify(Array.from({ length:120 }, (_,i) => fixture(i))));
}
