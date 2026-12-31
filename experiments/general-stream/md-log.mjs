// SPDX-License-Identifier: GPL-2.0-or-later
// Read the two files written by the tapped Genesis emulator.
export function* readPicture(d){let ev=[],lines=0;const want=new Uint16Array(320*224);for(let i=0;i<d.length;){const k=String.fromCharCode(d[i++]);if(k==='F'){yield{ev,want,lines};ev=[];lines=0;continue}
 if(k==='P'){const l=d[i];if(l<224)for(let x=0;x<320;x++)want[l*320+x]=d[i+1+x*2]|d[i+2+x*2]<<8;i+=641;continue}
 const n=k==='M'?4+d[i+3]:20;ev.push([k,d.subarray(i,i+n)]);if(k==='L')lines++;i+=n}}
export function* readSound(d){let ev=[];for(let i=0;i<d.length;){const k=String.fromCharCode(d[i++]);
 if(k==='O'){const e={k,c:d[i],t:d.readUInt32LE(i+1),on:d[i+5],alg:d[i+6],fb:d[i+7],pan:d[i+8],ams:d[i+9],op:[]};i+=10;for(let j=0;j<4;j++){e.op.push({step:d.readUInt32LE(i),level:d.readUInt16LE(i+4),sustain:d.readUInt16LE(i+6),mode:d[i+8],rate:d[i+9],att:d.readUInt16LE(i+10),am:d[i+12]&1,ssg:d[i+12]>>1});i+=13}ev.push(e)}
 else if(k==='D'){ev.push({k,t:d.readUInt32LE(i),v:d[i+4]});i+=5}
 else if(k==='Q'){const v=[];for(let j=0;j<9;j++)v.push(d.readUInt16LE(i+4+j*2));ev.push({k,t:d.readUInt32LE(i),v});i+=22}
 else{const fm=d.readUInt32LE(i),psg=d.readUInt32LE(i+4),n=d.readUInt32LE(i+8);i+=12;yield{ev,fm,psg,want:new Int16Array(d.buffer.slice(d.byteOffset+i,d.byteOffset+i+n*2))};i+=n*2;ev=[]}}}
