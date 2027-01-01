// Measure the N14 candidate set *before* any corrections. The ownership map
// is for attribution only. Neither selection nor the client sees it.
import {Mesh,TEXTURE,TINT,MODULATE} from '@lowtolerance/rbi';
import {deserialize} from 'node:v8';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [dir,adapter]=process.argv.slice(2);
const {N64Stream}=await import(adapter+'/n64.mjs');
const {project}=await import(adapter+'/project.mjs');
const {frames}=JSON.parse(readFileSync(dir+'/index.json'));
const stream=new N64Stream(320,240,{mesh:true,live:true,profile:true,measure:false,rate:32040,stereo:true});
let trial;
const original=stream.projector.trial.bind(stream.projector);
stream.projector.trial=(...args)=>trial=original(...args);
const stats={frames,gammaFrames:0,changed:0,tagged:0,taggedChanges:0,batchChanges:0,chosenVisible:0,
  chosenChanges:0,meshFrames:0,triangles:0,fragments:0,coverage:0,changedUnderMesh:0,
  taggedUnderMesh:0,chosenChangesUnderMesh:0,exactUnderMesh:0,harm:0,exactChosen:0};
const modes={default:null,texture:TEXTURE,tint:TINT,modulate:MODULATE,primitive:0x403};
const variants=Object.entries(modes).map(([name,eq])=>({name,eq,gpu:new Mesh(),
  stats:{predicted:0,plusGamma:0,meanChannelError:0}}));
const gamma=Array.from({length:32},(_,x)=>Math.floor(2*Math.sqrt((x<<3)*64))>>3);
for(let i=0;i<frames;i++){
  const f=deserialize(readFileSync(dir+'/'+i)),{gamma:g,owners}=f.evidence;
  const prev=stream.surface.b,stride=stream.surface.w;
  trial=null;
  const {meshStats}=stream.frame(f);
  const want=stream.surface.b;
  stats.gammaFrames+=g;
  const batch=new Set(f.primitives.map(p=>p.tag)),chosen=new Set();
  if(meshStats){
    stats.meshFrames++;
    stats.triangles+=meshStats.triangles;
    stats.fragments+=meshStats.fragments;
    let left=4096;
    const eligible=f.primitives.filter(p=>(p.flags&6)&&(p.flags&1));
    for(const p of eligible.length?eligible:f.primitives){
      const face=project(p);
      if(!face||face.cost>left)continue;
      chosen.add(p.tag);
      left-=face.cost;
      if(chosen.size>=8||left<16)break;
    }
    assert.equal(chosen.size,trial.edit.commands.filter(c=>c[0]===3).length);
    for(const v of variants){
      const s={...stream.surface,b:new Uint16Array(prev.length).fill(65535)};
      const commands=trial.edit.commands.map(c=>c[0]!==3||v.eq===null?c:
        [3,c[1],c[2],v.eq,...c.slice(4)]);
      v.gpu.run(s,commands);
      v.b=s.b;
    }
  }
  let contributed=0;
  for(let j=0;j<76800;j++){
    const tag=owners[j],k=Math.floor(j/320)*stride+j%320,dest=want[k];
    const change=prev[k]!==dest, selected=tag&&chosen.has(tag);
    stats.changed+=+change;
    if(tag){stats.tagged++;stats.taggedChanges+=+change;
      if(change&&batch.has(tag))stats.batchChanges++;}
    if(selected){stats.chosenVisible++;stats.chosenChanges+=+change;}
    if(!meshStats||variants[0].b[k]===65535)continue;
    stats.coverage++;
    stats.taggedUnderMesh+=+!!selected;
    if(!change){stats.harm+=+(variants[0].b[k]!==dest);continue;}
    stats.changedUnderMesh++;
    stats.chosenChangesUnderMesh+=+!!selected;
    if(variants[0].b[k]===dest){
      stats.exactUnderMesh++;contributed++;stats.exactChosen+=+!!selected;
    }
    for(const v of variants){
      const c=v.b[k];
      v.stats.predicted+=+(c===dest);
      v.stats.plusGamma+=+((gamma[c&31]|gamma[c>>5&31]<<5|gamma[c>>10]<<10)===dest);
      for(let off=0;off<15;off+=5)v.stats.meanChannelError+=Math.abs((c>>off&31)-(dest>>off&31));
    }
  }
  assert.equal(contributed,meshStats?.contributed??0);
}
for(const v of variants)v.stats.meanChannelError/=3*stats.changedUnderMesh;
console.log(JSON.stringify({adapter,stats,material:Object.fromEntries(variants.map(v=>[v.name,v.stats]))},null,2));
