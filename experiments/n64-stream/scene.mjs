// Input tasks are processed even when the VI repeats the previous surface.
// Addresses are host-side association hints only. A stream owns all tables.
import {TaskPages} from './task-pages.mjs';
import {parseDisplayList} from './display-list.mjs';
import {Intern} from './retained.mjs';

// Fingerprint of the first 1024 microcode bytes in the tested core. Only
// identified dialects are enabled. The bounded walker never executes them.
export const F3DEX_PROGRAM=0xc9a8d402;
export class Scene {
  pages=new TaskPages();
  buffers=new Map();
  objects=new Intern();
  sequence=0;
  frame(tasks,display){
    const stats={tasks:0,unsupported:0,incomplete:0,dropped:tasks?.dropped??0,
      pages:0,updates:0,triangles:0,mixed:0,matrices:0,vertices:0,hostHits:0,aligned:0};
    const latest=new Map();
    this.sequence++;
    if(tasks)this.pages.forEach(tasks,(words,t)=>{
      stats.tasks++;
      stats.pages+=t.pages.size;
      stats.updates+=t.updates;
      if(t.signature!==F3DEX_PROGRAM){stats.unsupported++;return;}
      const {draws,stats:s}=parseDisplayList(words,t.root,
        {pages:t.pages,maxCommands:16384,maxDraws:4096});
      if(s.stop!=='end'||s.invalid){stats.incomplete++;return;}
      stats.triangles+=draws.length; stats.mixed+=s.mixed;
      stats.matrices+=s.matrices;stats.vertices+=s.vertices;
      for(const d of draws){
        if(d.mixed)continue;
        const {colorAddress:address,vertices:v}=d;
        if(!latest.has(address)){
          if(latest.size>=4)continue;
          latest.set(address,[]);
        }
        const list=latest.get(address);
        if(list.length>=4096)continue;
        // The key is exact, independent of emulated pointer, color and transform.
        const key=v[0].slice(0,3).join(',')+','+v[1].slice(0,3).join(',')+','+v[2].slice(0,3).join(',');
        if(this.objects.items.has(key))stats.hostHits++;
        d.object=this.objects.get(key,()=>({key,xyz:[...v[0].slice(0,3),...v[1].slice(0,3),...v[2].slice(0,3)]}));
        list.push(d);
      }
    });
    // Never reuse pre-failure geometry for an unknown batch.
    if(stats.unsupported||stats.incomplete||stats.dropped){this.buffers.clear();return {stats};}
    for(const [address,draws] of latest){
      this.buffers.delete(address);
      this.buffers.set(address,{draws,at:this.sequence});
      if(this.buffers.size>4)this.buffers.delete(this.buffers.keys().next().value);
    }
    for(let offset=0;offset<12;offset++){
      const batch=this.buffers.get(display-640*offset);
      if(batch && this.sequence-batch.at<=4){
        stats.aligned=batch.draws.length;
        return {stats,draws:batch.draws,offset};
      }
    }
    return {stats};
  }
}
