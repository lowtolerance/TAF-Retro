// Replay recorded grids through both real diff encoders and both paint gates.
// The FIFO and terminal acknowledgements use a deterministic virtual clock.
// This isolates transport behaviour from emulator, OS and device speed.
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {readFileSync,writeFileSync} from 'node:fs';
import {makeCaps} from '@lowtolerance/taf/term/caps';
import {Screen} from '@lowtolerance/taf/term/screen';
import {Pace} from '../src/link.js';
import assert from 'node:assert/strict';
const before=path=>import(pathToFileURL(resolve(process.argv[2],path)));
const {Screen:Baseline}=await before('../TAF/src/term/screen.js');
const {Pace:Prior}=await before('src/link.js');
const dir=process.argv[3], glyphs=' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█░▒▓';
const timings={};
for(const rate of [32000,96000]){
  const runs=timings[rate]={};
  for(const w of [80,32])for(const colors of [16,256]){
    const h=w===80?24:10;
    const caps=makeCaps(colors===16?'ansi':'modern',{color:colors,cellArt:'native',avoidLastCell:false});
    let baseline;
    for(const v of [3,4]){
      const k=[w,colors,v].join('-');
      const grid=gunzipSync(readFileSync(join(dir,k+'.gz')));
      assert.equal(grid.length,w*h*3*240);
      if(v===3)baseline=grid;else assert.deepEqual(grid,baseline);
      const screen=new (v===3?Baseline:Screen)(w,h);
      const seen=runs[k]=[],replies=[];
      let now=0,tail=0;
      const link={bytes:0,bytesPerSecond:rate,heard:0,probe(){
        // ESC [ 5 n costs four bytes, reply returns on a separate channel.
        this.bytes+=4;
        tail+=4000/rate;
        replies.push(tail+80);
      }};
      const gate=new (v===3?Prior:Pace)(link,()=>now);
      for(let i=0;i<240;i++){
        now=i*1000/30;
        while(replies[0]<=now){replies.shift();link.heard++}
        link.busy=(tail-now)*rate/1000>=16384;
        if(!gate.ready())continue;
        for(let p=i*w*h*3,j=0;j<w*h;j++){
          screen.ch[j]=glyphs[grid[p++]];
          screen.fg[j]=grid[p++];
          screen.bg[j]=grid[p++];
        }
        const bytes=caps.encode(screen.render(caps)).length;
        link.bytes+=bytes;
        tail=Math.max(tail,now)+1000*bytes/rate;
        if(tail+40<8000)seen.push([i,tail+40,bytes]);
        gate.sent();
      }
      assert.ok(seen.length);
      const avg=seen.reduce((sum,[i,t],j)=>{
        const end=seen[j+1]?.[1]??8000;
        return sum+(end-t)*((end+t)/2-i*1000/30);
      },0)/(8000-seen[0][1]);
      console.log(rate,k,seen.length,'frames',avg.toFixed(1),'ms mean age');
    }
  }
}
writeFileSync(join(dir,'timings.json'),JSON.stringify(timings));
