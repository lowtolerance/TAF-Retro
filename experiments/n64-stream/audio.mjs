// Encode mono AI output as independently reusable RBI sample blocks.
// Predictor 0, one scale per 16 samples. The last three samples are guards
// for the player's interpolation window, outside the scheduled duration.
export class SampleBank {
  slots = new Map();
  next = 0;
  frame(pcm) {
    if (!(pcm instanceof Int16Array) || pcm.length > 16384) throw RangeError('AI sample count');
    const total = pcm.length;
    const edits = [], events = [], used = new Set();
    for (let start = 0; start < total; start += 512) {
      const n = Math.min(512, total-start);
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
      if (!audible) { events.push([start,0,0]); continue; }
      const key = data.toString('base64');
      let at = this.slots.get(key);
      if (at === undefined) {
        do { at = this.next++ % 256; } while (used.has(at));
        for (const [old,slot] of this.slots) if (slot === at) this.slots.delete(old);
        this.slots.set(key,at);
        edits.push({ k:'sample', at, from:0, size:data.length, loop:-1, data });
      }
      used.add(at);
      events.push([start,0,at+1], [start,1,4096], [start,2,256], [start,4,128], [start,5,128]);
    }
    return { edits, notes:{ total, events } };
  }
}
