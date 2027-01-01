// Run from a fresh sandbox with a code-only Nightline checkout at ./board.
// No production configuration, caller records, messages or saves are read.
import { startSshTransport } from './board/src/transports/ssh.js';
import { hashPassword } from './board/src/auth.js';
import { terminal } from '@lowtolerance/rbi';
import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { N64Stream } from './n64.mjs';
import { Core } from './core.mjs';
import { Controls } from './controls.mjs';

const user = { id:1, handle:'RbiTest', pass_hash:await hashPassword(readFileSync('pass','utf8').trim()) };
const profileUser = { ...user, id:2, handle:'RbiProfile' };
const geometryUser = { ...user, id:3, handle:'RbiGeometry' };
const accounts=[user,profileUser,geometryUser];
const db = { userByHandle:h=>accounts.find(u=>u.handle===h) };
const peer = process.env.TEST_PEER;
if(!peer)throw Error('TEST_PEER required');
let busy=false;
const server=startSshTransport({host:'0.0.0.0',port: Number(process.env.TEST_PORT), hostKeyPath:'testkey',db},async(t,login)=>{
  const account=login?.(db);
  if (busy || t.remote!==peer || !accounts.includes(account)) return t.close();
  const profile=account===profileUser,forceGeo=account===geometryUser;
  busy=true;
  const controls=new Controls();
  let outstanding=0, pending='';
  let mesh=false,rgb15=false,geo=false;
  let input='',acked=false,ready=false,failed=false;
  t.on('data',buf=>{
    controls.input(buf);
    pending+=buf.toString('latin1');
    const replies=pending.split('\x1b[0n');
    pending=replies.pop().slice(-3);
    outstanding=Math.max(0,outstanding-replies.length);
    input=(input+buf.toString('latin1')).slice(-2048);
    for(const reply of input.matchAll(/\x1bP>\|([ -~]*)\x1b\\/g)){
      const tokens=reply[1].split(' ');
      if(!tokens.includes('RBI1'))continue;
      ready=true;
      mesh ||= tokens.includes('MESH1');
      rgb15 ||= process.env.TEST_RGB15==='1' && tokens.includes('RGB15');
      geo ||= process.env.TEST_GEO==='1' && tokens.includes('GEO1');
    }
    acked ||= input.includes('\x1b_RBI1;A;1;0\x1b\\');
    failed ||= input.includes('\x1b_RBI1;N;');
  });
  async function send(s){
    if(!t.write(Buffer.from(s))) await new Promise((resolve,reject)=>{
      function finish(){t.off('close',finish);t.off('drain',finish);t.closed?reject(Error('closed')):resolve();}
      t.once('close',finish);t.once('drain',finish);
    });
  }
  const stats={profile,forceGeo,tasks:{},geometry:{frames:0,trials:0},rgb15Frames:0,meshFrames:0,meshTrials:0,repairRawBytes:0,meshRawBytes:0,dma:0,events:0,ticks:0,frames:0,copies:0,commands:0,predicted:0,shapes:0,audio:0,bytes:0,changes:0};
  let core;
  try{
    await send('\x1b[2JNightline N64 test\r\n'+terminal.probe);
    for(let i=0;!ready && i<150 && !t.closed;i++)await delay(20);
    if(!ready)throw Error('no advertisement');
    if(profile&&!mesh)throw Error('MESH1 required for profiling');
    if(forceGeo && !geo)throw Error('GEO1 required for geometry profiling');
    stats.geo=geo&&!profile;
    stats.mesh=mesh;
    stats.rgb15=rgb15&&!profile;
    const stream=new N64Stream(320,240,{rate:32040,live:true,mesh,geo:stats.geo,forceGeo,rgb15:stats.rgb15,stereo:true,profile,measure:false});
    await send('\x1b[>11u'+terminal.setup(stream.setup,[],1));
    for(let i=0;!acked && i<150 && !t.closed;i++)await delay(20);
    if(!acked)throw Error('no setup receipt');
    core=new Core('game.z64','./tap',false,stats.geo);
    const bgra=Buffer.alloc(320*240*4);
    const start=performance.now();
    let last=0;
    while(!t.closed && !failed && performance.now()-start<180000){
      // A terminal status response bounds work in flight. It is not a paint receipt.
      const deadline=performance.now()+3000;
      while(outstanding>=2 && !t.closed && !failed) {
        if(performance.now()>deadline)throw Error('status timeout');
        await delay(2);
      }
      if(t.closed || failed)break;
      const due=Math.floor((performance.now()-start)*60/1000)-stats.ticks;
      const ticks=Math.max(2,Math.min(5,due+2));
      const f=await core.step(controls.mask(),ticks);
      stats.ticks=f.frame;
      if(t.closed)break;
      const r=stream.frame(f);
      for(const [key,v] of Object.entries(r.taskStats??{}))stats.tasks[key]=(stats.tasks[key]??0)+v;
      for(const [key,v] of Object.entries(r.geoStats??{}))stats.geometry[key]=(stats.geometry[key]??0)+v;
      stats.geometry.frames+=+!!r.geoStats;
      stats.geometry.trials+=+r.geoTrial;
      stats.rgb15Frames+=Number(r.rgb15Bytes>0);
      stats.meshTrials+=Number(r.trialMesh);
      stats.repairRawBytes+=r.rawPaint;
      stats.meshRawBytes+=r.rawMesh;
      stats.commands+=f.words.length;
      stats.copies+=r.copies;
      for(const [k,v] of Object.entries(r.modes)) stats[k]=(stats[k]??0)+v;
      stats.predicted+=r.predicted;
      stats.shapes+=Number(r.usedShapes);
      stats.audio+=f.stereo.length/2;
      stats.dma+=f.dma.length;
      stats.events+=r.audioEvents;
      if(r.meshStats){
        stats.meshFrames++;
        for(const [k,v] of Object.entries(r.meshStats))stats[k]=(stats[k]??0)+v;
      }
      for(let i=0;i<f.pixels.length;i++){
        const p=f.pixels[i], red=p>>11, green=p>>6&31, blue=p>>1&31;
        bgra[4*i]=(blue<<3)|(blue>>2);
        bgra[4*i+1]=(green<<3)|(green>>2);
        bgra[4*i+2]=(red<<3)|(red>>2);
        bgra[4*i+3]=255;
      }
      const bytes=Buffer.alloc(12), crc=crc32(bgra);
      bytes.writeUInt32LE(f.frame);bytes.writeUInt32LE(65536+f.pad,4);bytes.writeUInt32LE(crc,8);
      if(last!==crc)stats.changes++;
      last=crc;
      const msg=terminal.frame(r.packet,1,++stats.frames,{kind:'snapshot',bytes});
      stats.bytes+=msg.length;
      outstanding++;
      await send(msg+'\x1b[5n');
      if(stats.frames%120===0)console.log(JSON.stringify(stats));
      const wait=start+f.frame*1000/60-performance.now();
      if(wait>0)await delay(wait);
    }
    if(failed)throw Error('RBI rejected');
  }catch(e){console.error(e.message);}
  finally{core?.close();console.log(JSON.stringify(stats));t.close();busy=false;}
});
server.prependListener('connection',s=>{if(s.remoteAddress!==peer)s.destroy();});
