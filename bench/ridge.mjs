// Ridge Relay — deterministic 60 Hz auto-runner. Input is a jump edge.
// The same RGB565 frames drive the platformer, the gallery and the thumbnail test.
const W=320,H=180;
const color=n=>(n>>8&0xf800)|(n>>5&0x7e0)|(n>>3&31);
const rand=n=>{let v=Math.imul(n^1234,0x45d9f3b);v=Math.imul(v^v>>>16,0x45d9f3b);return ((v^v>>>16)>>>0)/4294967296};
const land=[[-60,152,146],[186,298,129],[338,445,146],[476,596,120],[636,751,139],[783,916,122],[952,1100,148],[1136,1300,126]];
const stars=land.slice(1).flatMap(([x,,y])=>[[x-24,y-31],[x,y-44],[x+24,y-31]]);
export class Ridge {
 constructor(){
  this.x=40;this.y=146;this.v=0;this.ground=true;this.tick=0;this.taken=new Set();
  this.frame={width:W,height:H,pitch:W,pixels:new Uint16Array(W*H)};
 }
 step(jump=false){
  if(this.over)return;
  if(jump&&this.ground)this.v=-5.3;
  this.x+=2;this.tick++;
  const old=this.y;this.y+=this.v;this.v+=.225;this.ground=false;
  for(const [a,b,h] of land)if(this.x>=a-3&&this.x<=b+3&&old<=h&&this.y>=h){
   this.y=h;this.v=0;this.ground=true;break;
  }
  stars.forEach(([x,y],i)=>{if(Math.abs(this.x-x)<12&&Math.abs(this.y-12-y)<17)this.taken.add(i)});
  if(this.y>208||this.x>1220)this.over=true;
 }
 auto(){
  const here=land.find(([a,b])=>this.x>=a-3&&this.x<=b+3);
  this.step(here&&here[1]-this.x<=14);
 }
 draw(){
  const dest=this.frame.pixels,cam=this.x-77,t=this.tick;
  function rect(x,y,w,h,n){
   x=Math.floor(x);y=Math.floor(y);
   const a=Math.max(x,0),b=Math.min(x+w,W);
   if(a>=b)return;
   const c=color(n);
   for(let j=Math.max(0,y);j<Math.min(H,y+h);j++)dest.fill(c,j*W+a,j*W+b);
  }
  function oval(x,y,w,h,c){
   for(let j=-h;j<=h;j++){const a=Math.round(Math.sqrt(1-(j/h)**2)*w);rect(x-a,y+j,2*a+1,1,c)}
  }
  const sky=[0x252759,0x323977,0x464d91,0x64599a,0x875f9d,0xb26994,0xe18188,0xff9e76,0xffc477,0xffdf98];
  sky.forEach((c,i)=>rect(0,i*13,W,14,c));
  rect(0,130,W,50,0xdf766c);
  for(let j=0;j<45;j++)rect(rand(j)*320,rand(j+66)*54,1,1,0xffdbc1);
  const sun=252-Math.floor(cam*.04);
  oval(sun,75,32,32,0xffdf96);oval(sun,75,26,26,0xfff6c4);
  for(let j=0;j<9;j++){
   const x=((j*97+640-Math.floor(cam*.12))%400)-40,y=31+Math.floor(rand(j+32)*55);
   rect(x,y,39,2,0xffbd9e);rect(x+14,y-3,15,3,0xffbd9e);rect(x+8,y+4,47,1,0xffdbaf);
  }
  for(let j=0;j<2;j++)for(let x=0;x<W;x++){
   const u=x+Math.floor(cam*(j?.29:.16)),a=Math.floor(u/45),v=u-a*45;
   const y=Math.floor(112+j*12-(1-v/45)*rand(a+26*j)*43-v/45*rand(a+26*j+1)*43);
   rect(x,y,1,180-y,j?0x38376c:0x775286);
   if(j===0&&rand(a)<rand(a+1))rect(x,y,1,Math.floor(v/4)+1,0xb66b8c);
  }
  function pine(x,y,h,c){
   rect(x-1,y-h,3,h,c);
   for(let j=2;j<h-4;j+=2){const w=Math.floor(j*.21)+j%10*.5;rect(x-w,y-h+j,Math.round(w*2)+1,2,c)}
  }
  for(let j=-4;j<56;j++)pine(j*16-Math.floor(cam*.46),149,23+Math.floor(rand(j+74)*48),0x22254d);
  rect(0,150,W,30,0x15213a);
  for(let j=0;j<40;j++)rect((j*47+640-Math.floor(cam*.64))%345-15,152+(j*13)%27,4+j%13,1,0x2b4363);
  for(const [a,b,y] of land){
   const x=a-cam,w=b-a;
   if(x>W||x+w<0)continue;
   rect(x,y,w,70,0x10172d);
   for(let k=0;k<w-6;k+=8){
    const drop=6+Math.floor(rand(k+a)*14);
    rect(x+k+1,y+3,7,drop,0x294159);rect(x+k+1,y+3,3,drop-3,0x39636c);
    rect(x+k,y,7,3+k%6,0x28ac91);
    if(rand(k+2)>.5)rect(x+k,y-3,2,4,0x65de94);
   }
   rect(x,y,w,3,0x75e99f);rect(x,y,w,1,0xebffae);
   rect(x,y+4,2,22,0x387583);rect(x+w-3,y+3,3,16,0x387583);
   rect(x+w-12,y-15,2,15,0x17213c);rect(x+w-11,y-15,9,5,0xff6147);
   rect(x+w-11,y-15,9,1,0xffdc80);
  }
  stars.forEach(([a,h],i)=>{
   if(this.taken.has(i))return;
   const x=a-cam,y=h+Math.round(Math.sin(t/10+i)*2);
   for(let j=-6;j<=6;j++){const w=Math.floor((6-Math.abs(j))*.8);rect(x-w,y+j,w*2+1,1,0x723735);if(w)rect(x-w+1,y+j,w*2-1,1,0xffc931)}
   rect(x-1,y-3,2,6,0xfffaaf);
  });
  // A wind-up courier with a trailing scarf and alternating feet.
  const x=77,y=Math.round(this.y),stride=this.ground?Math.round(4*Math.sin(t*.44)):4;
  const ink=0x0c1028;
  for(let k of [-1,1]){
   rect(x+k*stride-3,y-8,6,7,ink);rect(x+k*stride-2,y-4,7,4,ink);rect(x+k*stride-1,y-3,5,2,0xff9545)
  }
  rect(x-7,y-17,14,12,ink);rect(x-5,y-15,10,8,0xff6333);rect(x-3,y-14,7,5,0xffb33b);
  rect(x-8,y-27,18,14,ink);rect(x-6,y-29,13,4,ink);rect(x-6,y-26,14,10,0xfff5cd);
  rect(x-4,y-27,10,2,0xffffff);rect(x,y-24,9,6,0x103046);rect(x+4,y-23,3,4,0x62ffea);
  for(let k=0;k<18;k++){const yy=y-16+Math.round(2*Math.sin(k*.3-t*.4));rect(x-6-k,yy,1,5,ink);rect(x-6-k,yy+1,1,3,0xff4229)}
  rect(x-7,y-16,15,3,0xff4229);rect(x+6,y-12,4,5,ink);rect(x+7,y-11,2,3,0xffe597);
  for(let j=0;j<7;j++){rect(10+11*j,9,8,5,0x151f3a);rect(11+11*j,10,6,3,j<this.taken.size/3?0xffcf52:0x606799)}
  return this.frame;
 }
}
