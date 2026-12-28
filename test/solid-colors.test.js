import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PixelSurface } from '../src/pixels.js';

test('solid colors survive adjacent shades, new rows and previous frames', () => {
  const width = 84, height = 32, at = {x:0,y:0,w:42,h:16};
  const pixels = new Uint16Array(width * height);
  const picture = { pixels, width, height, pitch:width };
  const white = 0xffff, gray = 0xef7d;
  for (const quality of [0,1,2,3,4]) {
    const surface = new PixelSurface();
    const cells = [];
    const screen = {set(x,y,ch,fg,bg) { cells[y*42+x] = bg & 0xffffff; }};
    for (const shade of [gray,white]) {
      pixels.fill(white);
      for (let y=4; y<6; y++) {
        pixels.fill(0,y*width+34,y*width+36);
        pixels.fill(shade,y*width+36,y*width+38);
      }
      surface.draw(screen,picture,at,{quality});
      assert.equal(cells[102] === 0xffffff,shade === white);
      assert.equal(cells[103],0xffffff);
      assert.equal(cells[126],0xffffff);
    }
  }
});
