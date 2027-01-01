import {spawn} from 'node:child_process';
import {once} from 'node:events';

export class Core {
  constructor(rom, executable='./tap') {
    this.child=spawn(executable,[rom],{stdio:['pipe','pipe','inherit']});
    this.child.stdin.on('error',()=>this.close());
    this.chunks=this.child.stdout[Symbol.asyncIterator]();
    this.left=Buffer.alloc(0);
  }
  async read(n) {
    const buf=Buffer.allocUnsafe(n);
    for(let i=0;i<n;){
      if(!this.left.length){
        const {value,done}=await this.chunks.next();
        if(done) throw Error('Core closed');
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
    const h=await this.read(24);
    const [frame,n,origin,count,pad,video]=Array.from({length:6},(_,i)=>h.readUInt32LE(i*4));
    if(n>1048576 || count>16384)throw RangeError('Core header');
    const body=await this.read(4*n+153600+2*count);
    const words=new Uint32Array(body.buffer,body.byteOffset,n);
    const pixels=new Uint16Array(body.buffer,body.byteOffset+4*n,76800);
    const pcm=new Int16Array(body.buffer,body.byteOffset+4*n+153600,count);
    return {frame,origin,pad,video,words,pixels,pcm};
  }
  close(){ this.child.stdin.destroy();this.child.kill(); }
}
