// Retain resolved texture regions in the client's previous display surface.
// Use RDP state as a lookup hint only. A CPU write, palette change, z test
// or different combiner result can invalidate an otherwise identical draw.
export class TextureCache {
  last = new Map();
  resolve(draws, surface, want) {
    const next = new Map(), copies = [], b = surface.b.slice();
    const stride=surface.w;
    let budget=4*b.length;
    for (const {key,x,y,w,h} of draws) {
      const old=this.last.get(key);
      next.set(key,{x,y,w,h});
      if (!old || old.w!==w || old.h!==h || (old.x===x && old.y===y)) continue;
      budget-=w*h;
      if (budget<0 || copies.length>=256) break;
      let changed=0, wrong=0;
      for (let row=0;row<h;row++) {
        const from=(old.y+row)*stride+old.x, to=(y+row)*stride+x;
        for(let k=0;k<w;k++){
          if (want[to+k]!==b[to+k])changed++;
          if (want[to+k]!==surface.b[from+k])wrong++;
        }
      }
      if (changed-wrong<16) continue;
      copies.push([0,x,y,w,h,old.x,old.y]);
      for(let row=0;row<h;row++){
        const from=(old.y+row)*stride+old.x;
        b.set(surface.b.subarray(from,from+w),(y+row)*stride+x);
      }
    }
    this.last=next;
    return { b, edit:{ k:'paint', at:0, copies, boxes:[], spans:[], colors:new Uint16Array() } };
  }
}
