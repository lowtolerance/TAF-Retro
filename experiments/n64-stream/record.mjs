// Local, private diagnostics only. Captures contain game-derived data.
import {Core} from './core.mjs';
import fs from 'node:fs';
import {serialize} from 'node:v8';
import {createHash} from 'node:crypto';
const [, , rom, dir, amount='720']=process.argv;
if(!rom||!dir||!Number.isInteger(+amount)||amount<1||amount>3600)
  throw Error('node record.mjs ROM NEW_DIRECTORY [1..3600]');
fs.mkdirSync(dir,{mode:0o700});
const digest=createHash('sha256'), core=new Core(rom,'./tap',true,true);
try{
  for(let i=0;i<+amount;i++){
    const mask=i<220?(i%45<6?8:0):i>=284&&i<290?32:i>=330&&i%30<6?1:0;
    const f=await core.step(mask);
    for(const view of [f.pixels,f.stereo,f.words])digest.update(view);
    fs.writeFileSync(dir+'/'+i,serialize(f),{mode:0o600});
    if(i%120===119)console.error('Recorded',i+1);
  }
  const manifest={frames:+amount,sha256:digest.digest('hex'),node:process.version};
  fs.writeFileSync(dir+'/index.json',JSON.stringify(manifest),{mode:0o600});
  console.log(manifest);
}finally{core.close();}
