// The pipe contains deltas against this process's prior snapshots. A parser
// may read only pages fetched for this particular graphics task.
export class TaskPages {
  words=new Uint32Array(0x200000);
  known=new Set();
  forEach({count,data},visit) {
    if(!Number.isInteger(count)||count<0||count>16||!(data instanceof Uint32Array)||data.length>1048576)
      throw RangeError('Task bounds');
    let k=0;
    for(let j=0;j<count;j++){
      const root=data[k++],length=data[k++],signature=data[k++],n=data[k++];
      if(!(root<0x800000 && !(root&7) && n>0 && n<=384))throw RangeError('Task metadata');
      const pages=new Set();
      let updates=0;
      for(let i=0;i<n;i++){
        if(k>=data.length)throw RangeError('Missing page');
        const id=data[k++],page=id&0x7fffffff;
        if(page>=2048||pages.has(page))throw RangeError('Bad page');
        if(id>>>31){
          if(k+1024>data.length)throw RangeError('Short page');
          this.words.set(data.subarray(k,k+1024),page*1024);
          this.known.add(page);
          k+=1024; updates++;
        } else if(!this.known.has(page))throw RangeError('Uninitialized page');
        pages.add(page);
      }
      if(!pages.has(root>>>12))throw RangeError('Missing root');
      visit(this.words,{root,length,signature,pages,updates});
    }
    if(k!==data.length)throw RangeError('Trailing task data');
  }
}
