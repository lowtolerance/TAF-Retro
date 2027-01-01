import {spawn} from 'node:child_process';
import {once} from 'node:events';

export class Core {
  constructor(rom, executable='./tap', audit=false, geo=false) {
    this.geo=geo;
    this.audit=audit;
    this.child=spawn(executable,geo?[rom,audit?'--geo-audit':'--geo']:audit?[rom,'--audit']:[rom],{stdio:['pipe','pipe','inherit']});
    this.child.on('error',err=>{ this.error=err; });
    this.child.stdin.on('error',()=>this.close());
    this.chunks=this.child.stdout[Symbol.asyncIterator]();
    this.left=Buffer.alloc(0);
  }
  async read(n) {
    const buf=Buffer.allocUnsafe(n);
    for(let i=0;i<n;){
      if(!this.left.length){
        const {value,done}=await this.chunks.next();
        if(done) throw this.error ?? Error('Core closed');
        this.left=value;
      }
      const count=this.left.copy(buf,i,0,n-i);
      i+=count;
      this.left=this.left.subarray(count);
    }
    return buf;
  }
  async step(mask,ticks=2) {
    const req=Buffer.alloc(8);
    req.writeUInt32LE(mask);
    req.writeUInt32LE(ticks,4);
    if(!this.child.stdin.write(req))await once(this.child.stdin,'drain');
    const h=await this.read(44);
    const [frame,n,origin,count,pad,video,used,nchunks,samples,display,heightFlags]=Array.from({length:11},(_,i)=>h.readUInt32LE(i*4));
    const displayHeight=heightFlags&0x7fffffff, gamma=heightFlags>>>31;
    if(n>1048576 || count>16384 || used>65536 || nchunks>2048 || samples>32768)throw RangeError('Core header');
    const body=await this.read(4*n+153600+2*count);
    const words=new Uint32Array(body.buffer,body.byteOffset,n);
    const pixels=new Uint16Array(body.buffer,body.byteOffset+4*n,76800);
    const pcm=new Int16Array(body.buffer,body.byteOffset+4*n+153600,count);
    const extra=await this.read(4*(used+nchunks+samples));
    const data=new Uint32Array(extra.buffer,extra.byteOffset,used+nchunks+samples);
    const primitives=[];
    for(let i=0;i<used;){
      const [address,w,h,sl,tl,flags,primitive,fog,len]=data.subarray(i,i+9);
      i+=9;
      const end=i+len+Math.ceil(w*h/2);
      if(!(end<=used && len<=44 && w*h<=2048 && w*h>0))throw Error('Invalid texture record');
      const args=data.subarray(i,i+len);
      const texture=new Uint16Array(data.buffer,data.byteOffset+4*(i+len),w*h);
      primitives.push({address,w,h,sl,tl,flags,primitive,fog,args,texture});
      i=end;
    }
    const dma=data.subarray(used,used+nchunks);
    if (dma.reduce((a,b)=>a+b,0)!==samples)throw Error('Invalid AI DMA');
    const stereo=new Int16Array(data.buffer,data.byteOffset+4*(used+nchunks),samples*2);
    let evidence;
    if(this.audit){
      const data=await this.read(12+320*240*4);
      const first=data.readUInt32LE(0),last=data.readUInt32LE(4);
      if(last+1-first!==primitives.length)throw Error('Audit record count');
      primitives.forEach((p,i)=>p.tag=first+i);
      evidence={gamma:data.readUInt32LE(8),owners:new Uint32Array(data.buffer,data.byteOffset+12,320*240)};
    }
    let tasks;
    if(this.geo){
      const head=await this.read(12),count=head.readUInt32LE(0),n=head.readUInt32LE(4);
      if(count>16 || n>1048576)throw RangeError('Geometry probe header');
      const bytes=await this.read(4*n);
      tasks={count,dropped:head.readUInt32LE(8),
        data:n?new Uint32Array(bytes.buffer,bytes.byteOffset,n):new Uint32Array()};
    }
    // Presentation can trail the draw target by several interrupts.
    // Keep bounded snapshots and align projected triangles to VI scanout.
    this.buffers ??= new Map();
    for (const address of new Set(primitives.map(p=>p.address))) {
      this.buffers.delete(address);
      this.buffers.set(address,primitives.filter(p=>p.address===address));
      if(this.buffers.size>4)this.buffers.delete(this.buffers.keys().next().value);
    }
    let presented=[],offset=0;
    for(const [address,batch] of this.buffers) {
      const delta=display-address;
      if(delta>=0 && delta<640*12 && delta%640===0){presented=batch;offset=delta/640;break;}
    }
    return {frame,origin,pad,video,words,pixels,pcm,primitives:presented,dma,stereo,
      display,displayHeight,offset,gamma,evidence,tasks};
  }
  close(){ this.child.stdin.destroy();this.child.kill(); }
}
