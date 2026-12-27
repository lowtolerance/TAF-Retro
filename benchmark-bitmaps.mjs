import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { TerminalSession } from '@lowtolerance/taf/session';
import { gameDisplay } from './src/bitmap.js';
import { bitmapSurface } from '@lowtolerance/taf/term/bitmap';
const caps={kittyGraphics:true,sixel:true,cellWidth:8,cellHeight:16};
for(const mode of ['kitty','sixel']) for(const detail of [false,true]) for(const layer of ['TAF','Retro']){
  let bytes=0, count=0, seed=7;
  const send=s=>{bytes+=s.length;count++;return true};
  const transport=new MemoryTransport();
  transport.write=send;
  const session=new TerminalSession(transport);
  const display=gameDisplay(session,caps,mode), surface=bitmapSurface(caps,mode);
  const pixels=new Uint16Array(160*144), frame={pixels,width:160,height:144};
  for(let f=0;f<90;f++){
    for(let i=0;i<pixels.length;i++){
      const x=i%160,y=Math.floor(i/160);
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      pixels[i]=detail?seed>>>16:Math.abs(x-f)<9&&Math.abs(y-72)<9?65535:((x>>4)^(y>>4))&1?31:2016;
    }
    if(layer==='TAF'){const data=surface.draw(frame,80,25);if(data)send(data)}
    else display.show(frame,80,25);
  }
  if(count!==90)throw Error('dropped frame');
  console.log(layer,mode,detail?'noise':'sprite',bytes/3,'bytes/sec at 30 fps');
  session.close();
}