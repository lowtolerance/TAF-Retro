// The CPU cache may learn from rejected candidates. The per-receiver tables
// must only advance with a committed wire edit.
export class Intern {
  constructor(capacity=4096){this.capacity=capacity;this.items=new Map();}
  get(key,create){
    let value=this.items.get(key);
    if(value){
      this.items.delete(key);
    }else{
      value=create();
      if(this.items.size>=this.capacity)this.items.delete(this.items.keys().next().value);
    }
    this.items.set(key,value);
    return value;
  }
}
export class Slots {
  constructor(limit,previous){
    this.limit=limit;
    this.index=new Map(previous?.index);
    this.keys=previous?previous.keys.slice():[];
    this.cursor=previous?.cursor??0;
  }
  claim(key){
    let id=this.index.get(key);
    if(id!==undefined)return {id,hit:true};
    id=this.cursor;
    this.cursor=(this.cursor+1)%this.limit;
    if(this.keys[id]!==undefined)this.index.delete(this.keys[id]);
    this.keys[id]=key;
    this.index.set(key,id);
    return {id,hit:false};
  }
}
// Encode a clip-space transform as homogeneous screen coordinates. Use a
// common power of two across all rows, including W, to preserve precision.
export function screenMatrix(d,scale,offset){
  const m=d.matrix,[sx,sy,sz,tx,ty,tz]=d.viewport;
  const matrix=new Array(16);
  let largest=0;
  for(let j=0;j<4;j++){
    const w=m[12+j];
    matrix[j]=sx*m[j]+(tx+.5)*w;
    matrix[4+j]=scale*((ty-offset+(scale===1?.5:1))*w-sy*m[4+j]);
    matrix[8+j]=1024*(sz*m[8+j]+tz*w);
    matrix[12+j]=w;
    for(let r=0;r<16;r+=4)largest=Math.max(largest,Math.abs(matrix[r+j]));
  }
  if(!Number.isFinite(largest)||largest<1e-10)return;
  const f=2**Math.floor(Math.log2(0x3ffffffe/largest));
  return matrix.map(x=>Math.round(x*f));
}
export function point(m,[x,y,z]){
  const row=i=>x*m[i]+y*m[i+1]+z*m[i+2]+m[i+3];
  const w=row(12);
  if(!(w>0))return;
  return [Math.round(row(0)*16/w)/16,Math.round(row(4)*16/w)/16,row(8)/w,1/w];
}
