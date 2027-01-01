// Feed identical, privately recorded inputs to different adapters. Run one
// variant per process so each gets its own cold encoder and client history.
import fs from 'node:fs';
import vm from 'node:vm';
import {inflateRawSync} from 'node:zlib';
import {deserialize} from 'node:v8';
import {createHash} from 'node:crypto';
import {Engine} from '@lowtolerance/rbi';
import assert from 'node:assert/strict';
const [dir,adapter='.',mode='adaptive',audio='stereo',bundle]=process.argv.slice(2);
const {N64Stream}=await import(adapter+'/n64.mjs');
const manifest=JSON.parse(fs.readFileSync(dir+'/index.json'));
assert.ok(['adaptive','forced','plain','rgb15','geo','geo-profile'].includes(mode));
assert.ok(['stereo','silent'].includes(audio));
const stream=new N64Stream(320,240,{mesh:mode!=='plain',profile:mode==='forced',rgb15:mode==='rgb15'||mode.startsWith('geo'),live:true,
  geo:mode.startsWith('geo'),forceGeo:mode==='geo-profile',
  rate:audio==='stereo'?32040:0,stereo:true});
const engine=new Engine(stream.setup);
let bridge;
if(bundle){
  // A fixed, trusted Relay build. This tests client code under Node.
  bridge={ArrayBuffer,Int32Array,Uint8Array,Int16Array,Uint32Array,
    inflateRaw:(bytes,d)=>{const b=inflateRawSync(bytes,{dictionary:new Uint8Array(d)});
      return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);}};
  vm.runInNewContext(fs.readFileSync(bundle,'utf8'),bridge);
  bridge.rbiInit(JSON.stringify({setup:stream.setup,images:[]}));
}
const digest=createHash('sha256'), result=createHash('sha256');
const expand=c=>((c&31)<<3)|((c&31)>>2);
const fresh=()=>({frames:0,packets:0,tasks:{},geometry:{frames:0,trials:0},rgb15Frames:0,bridgeFrames:0,meshFrames:0,trials:0,copies:0,shapes:0,pixels:0,samplePairs:0,ms:[]});
const all=fresh(),late=fresh();
for(let i=0;i<manifest.frames;i++) {
  const f=deserialize(fs.readFileSync(dir+'/'+i));
  for(const v of [f.pixels,f.stereo,f.words])digest.update(v);
  f.gamma ??= f.evidence.gamma;
  const start=performance.now();
  const {packet,taskStats,geoStats,geoTrial,rgb15Bytes,meshStats,trialMesh,copies,usedShapes}=stream.frame(f);
  const time=performance.now()-start;
  const {picture,samples}=engine.frame(packet);
  if(bridge){
    const b=bridge.rbiFrame(packet.buffer.slice(packet.byteOffset,packet.byteOffset+packet.byteLength));
    assert.ok(Buffer.from(b,0,picture.byteLength).equals(Buffer.from(picture.buffer,picture.byteOffset,picture.byteLength)));
    assert.ok(Buffer.from(b,picture.byteLength).equals(samples?
      Buffer.from(samples.buffer,samples.byteOffset,samples.byteLength):Buffer.alloc(0)));
  }
  if(audio==='stereo'){
    assert.equal(samples.length,f.stereo.length);
    result.update(samples);
  }
  assert.equal(picture.length,f.pixels.length);
  for(let j=0;j<f.pixels.length;j++){
    const p=f.pixels[j],rgb=expand(p>>11)*65536+expand(p>>6)*256+expand(p>>1);
    if(picture[j]!==rgb)throw Error('Frame '+i+' pixel '+j);
  }
  for(const s of i<360?[all]:[all,late]){
    s.geometry.trials+=+!!geoTrial;
    s.geometry.frames+=+!!geoStats;
    for(const [name,v] of Object.entries(geoStats??{}))s.geometry[name]=(s.geometry[name]??0)+v;
    for(const [name,v] of Object.entries(taskStats??{}))s.tasks[name]=(s.tasks[name]??0)+v;
    s.frames++;s.rgb15Frames+=+(rgb15Bytes>0);s.bridgeFrames+=+!!bridge;s.ms.push(time);s.packets+=packet.length;
    s.trials+=+trialMesh;s.copies+=copies;s.shapes+=+usedShapes;
    s.pixels+=picture.length;s.samplePairs+=(samples?.length??0)/2;
    if(meshStats){
      s.meshFrames++;
      for(const [k,v] of Object.entries(meshStats))s[k]=(s[k]??0)+v;
    }
  }
}
assert.equal(digest.digest('hex'),manifest.sha256);
for(const s of [all,late]){
  const t=s.ms.sort((a,b)=>a-b);
  s.encodeMs={p50:t[Math.ceil(t.length*.5)-1],p95:t[Math.ceil(t.length*.95)-1]};
  delete s.ms;
}
console.log(JSON.stringify({manifest,adapter,mode,audio,decodedAudioHash:result.digest('hex'),all,late},null,2));
