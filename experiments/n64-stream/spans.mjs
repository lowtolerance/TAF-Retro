// Skip the exhaustive motion search on live sessions. Merge small gaps so
// that coordinates do not cost more than the unchanged pixels they replace.
export function spans(s, want) {
  const runs=[];
  let size=0;
  for (let i=0;i<want.length;i++) {
    if (want[i]===s.b[i]) continue;
    const prev=runs[runs.length-1];
    if (prev && i-prev[0]-prev[1]<5) {
      size+=i+1-prev[0]-prev[1];
      prev[1]=i+1-prev[0];
    } else {runs.push([i,1]);size++;}
  }
  if (!size) return null;
  const colors=new Uint16Array(size);
  let offset=0;
  for (const [start,len] of runs) {
    colors.set(want.subarray(start,start+len),offset);
    offset+=len;
  }
  return {k:'paint',at:0,copies:[],boxes:[],spans:runs,colors};
}
