// Keep exact changed runs. Even a few repeated unchanged pixels per span
// can cost more than the two small compressed skip and length fields.
export function spans(s, want) {
  const runs=[];
  let size=0;
  for(let i=0;i<want.length;){
    if(want[i]===s.b[i]){i++;continue;}
    const start=i++;
    while(i<want.length && want[i]!==s.b[i])i++;
    runs.push([start,i-start]);
    size+=i-start;
  }
  if(!size)return null;
  const colors=new Uint16Array(size);
  let offset=0;
  for(const [start,len] of runs){
    colors.set(want.subarray(start,start+len),offset);
    offset+=len;
  }
  return {k:'paint',at:0,copies:[],boxes:[],spans:runs,colors};
}
