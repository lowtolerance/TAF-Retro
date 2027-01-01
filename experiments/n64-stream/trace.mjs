import {Engine} from '@lowtolerance/rbi';
import {Core} from './core.mjs';
import {N64Stream} from './n64.mjs';
import assert from 'node:assert/strict';
const core=new Core(process.argv[2]??'game.z64');
const stream=new N64Stream(320,240,{mesh:true,profile:true,rate:32040,stereo:true,live:true});
const e=new Engine(stream.setup);
const stats={frames:0,meshFrames:0,dma:0,samples:0,stereoDifferences:0,bytes:0};
const expand=c=>((c&31)<<3)|((c&31)>>2);
try{
  for(let i=0;i<720;i++){
    const mask=i<220?(i%45<6?8:0):i>=284&&i<290?32:i>=330&&i%30<6?1:0;
    const f=await core.step(mask);
    const {packet,meshStats}=stream.frame(f);
    const {picture,samples}=e.frame(packet);
    assert.equal(samples.length,f.stereo.length);
    for(let j=0;j<samples.length;j+=2) if(samples[j]!==samples[j+1])stats.stereoDifferences++;
    for(let j=0;j<f.pixels.length;j++){
      const p=f.pixels[j], rgb=expand(p>>11)*65536+expand(p>>6)*256+expand(p>>1);
      if(picture[j]!==rgb)throw Error('Frame '+i+' pixel '+j);
    }
    stats.frames++;
    stats.bytes+=packet.length;
    stats.dma+=f.dma.length;
    stats.samples+=samples.length/2;
    if(meshStats){
      stats.meshFrames++;
      for(const [k,v] of Object.entries(meshStats))stats[k]=(stats[k]??0)+v;
    }
    if(i%180===179)console.log(JSON.stringify(stats));
  }
  assert.ok(stats.meshFrames && stats.stereoDifferences);
}finally{core.close();}
