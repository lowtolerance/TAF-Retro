// Encode mono AI output as independently reusable RBI sample blocks.
// Predictor 0, one scale per 16 samples. The last three samples are guards
// for the player's interpolation window, outside the scheduled duration.
export class SampleBank {
  slots = new Map();
  next = 0;
  frame(pcm, lengths=[pcm.length]) {
    if (!(pcm instanceof Int16Array) || pcm.length > 16384) throw RangeError('AI sample count');
    const total = pcm.length;
    const edits = [], events = [], used = new Set();
    let start=0;
    for(const length of lengths) for(let left=length;left>0;) {
      const n=Math.min(512,left),time=start;
      left-=n;
      if(used.size>=256)throw RangeError('DMA slot budget');
      const data = Buffer.alloc(Math.ceil((n+3)/16)*9);
      let audible = false;
      for (let k = 0; k < data.length; k += 9) {
        const base = start + (k/9)*16;
        let peak = 0;
        for (let j = 0; j < 16; j++) peak = Math.max(peak, Math.abs(pcm[base+j] ?? 0));
        if (!peak) continue;
        const shift = Math.min(12, Math.max(0, Math.ceil(Math.log2(peak/7))));
        data[k] = shift << 4;
        for (let j = 0; j < 16; j++) {
          const sample = Math.round((pcm[base+j] ?? 0) / (1 << shift));
          data[k+1+(j>>1)] |= (Math.max(-8,Math.min(7,sample)) & 15) << ((j&1) ? 0 : 4);
          if (sample) audible = true;
        }
      }
      start+=n;
      if (!audible) { events.push([time,0,0]); continue; }
      const key = data.toString('base64');
      let at = this.slots.get(key);
      if (at === undefined) {
        do { at = this.next++ % 256; } while (used.has(at));
        for (const [old,slot] of this.slots) if (slot === at) this.slots.delete(old);
        this.slots.set(key,at);
        edits.push({ k:'sample', at, from:0, size:data.length, loop:-1, data });
      }
      used.add(at);
      events.push([time,0,at+1], [time,1,4096], [time,2,256], [time,4,128], [time,5,128]);
    }
    return { edits, notes:{ total, events } };
  }
}

// One AI buffer dispatch becomes a timestamped set of stereo sample starts.
// Each side has an independent slot range so replacing one cannot alias the other.
export class DmaVoices {
  banks=[new SampleBank(),new SampleBank()];
  frame(stereo,dma) {
    if(!(stereo instanceof Int16Array) || !(dma instanceof Uint32Array) ||
       stereo.length!==dma.reduce((total,n)=>total+n,0)*2 || stereo.length>32768)
      throw RangeError('DMA length');
    const total=stereo.length/2, events=[], edits=[];
    for(let side=0;side<2;side++){
      const pcm=Int16Array.from({length:total},(_,i)=>stereo[i*2+side]);
      const f=this.banks[side].frame(pcm,dma);
      for(const e of f.edits)edits.push({...e,at:e.at+side*256});
      for(const [t,c,v] of f.notes.events) {
        const value=c===0 && v ? v+side*256 : (c===4+ (1-side)) ? 0 : v;
        events.push([t,c+side*32,value]);
      }
    }
    events.sort((a,b)=>a[0]-b[0]);
    return {edits,notes:{events,total}};
  }
}
