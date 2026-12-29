import {Ridge} from "../bench/ridge.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {PixelSurface,dim} from '../src/pixels.js';
import {Screen} from '@lowtolerance/taf/term/screen';
test('changing tiers and thumbnail dimensions discards previous fit',()=>{
  const surface=new PixelSurface();
  const frame=new Ridge().draw();
  for(const w of [32,80]) for(const opts of [{classic:true},{indexed:true},{},{indexed:true,blocks:'sextant'},{indexed:true,blocks:'half'},{classic:true}]){
    const area={x:0,y:0,w,h:10},s=new Screen(w,10);
    surface.draw(s,frame,area,opts);
    const other=new Screen(w,10);
    new PixelSurface().draw(other,frame,area,opts);
    for(const key of ['ch','fg','bg'])assert.deepEqual(s[key],other[key]);
    assert.equal(surface.draw(s,frame,area,opts),0);
    if(opts.indexed)assert.ok(s.bg.every(c=>c>=16&&c<256));
    if(opts.classic)assert.ok(s.bg.every(c=>c>=0&&c<8));
    dim(s,0,0,w,10);
  }
});
