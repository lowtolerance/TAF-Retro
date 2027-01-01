import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseDisplayList} from './display-list.mjs';

const ram = () => new Uint32Array(0x4000/4);
const at = (w,p,...words) => w.set(words,p>>2);
const tri = (a,b,c) => a<<17 | b<<9 | c<<1;
const vtx = (n,i=0) => 0x04000000 | i<<17 | n<<10 | (n*16-1);
const pair = (x,y) => x<<16 | (y&65535);
const end = 0xb8000000;

function vertices(w,p=0x2000) {
  at(w,p,
    pair(-13,25),pair(-1,5),pair(-16,32),0xff0033aa,
    pair(5,-2),pair(3,0),pair(64,0),0x0022ffcc,
    pair(7,8),pair(-10,0),pair(0,-32768),0x55aa00ff,
    pair(8,9),pair(0,0),pair(32,32),0xffffffff);
}

test('F3DEX segments, nested calls, tail branch, viewport and signed vertex fields',()=>{
  const w=ram();
  at(w,0x100,
    0xbc000806,0x80001000, // segment 2
    0x03800010,0x02000100,
    0xff10013f,0x02002000,
    0xfa000000,0xabcdef23,
    0xbb000201,0x80004000,
    0x06000000,0x02000000,
    0xbf000000,tri(5,4,3),
    end,0);
  at(w,0x1100,pair(640,480),pair(511,0),pair(632,476),pair(511,0));
  at(w,0x1000,vtx(4,3),0x02001000,0x06010000,0x02000040,
    0xbf000000,tri(4,3,6),end,0);
  at(w,0x1040,0xb1000000|tri(3,4,5),tri(3,5,6),end,0);
  vertices(w);
  const {draws,stats}=parseDisplayList(w,0x80000100);
  assert.equal(stats.stop,'end');
  assert.equal(stats.invalid,0);
  assert.equal(stats.calls,1);
  assert.equal(stats.branches,1);
  assert.deepEqual(draws.map(d=>d.indices),[[3,4,5],[3,5,6],[5,4,3]]);
  const d=draws[0];
  assert.deepEqual(d.viewport,[160,120,511/1024,158,119,511/1024]);
  assert.equal(d.colorAddress,0x3000);
  assert.equal(d.primitive,0xabcdef);
  assert.deepEqual(d.texture,{enabled:true,tile:2,s:0.5,t:0.25});
  assert.deepEqual(d.vertices,[
    [-13,25,-1,-16,32,0xff0033],[5,-2,3,64,0,0x0022ff],[7,8,-10,0,-32768,0x55aa00],
  ]);
});

test('split signed 16.16, column-vector order, model push/pop and VTX-time transforms',()=>{
  const w=ram();
  vertices(w);
  // Scale X by two, Y by three. Set homogeneous W to -Z.
  at(w,0x1000,0x00020000,0,3,0,0,0x0001ffff,0,0);
  // Translate by (-2.25, 1.5, 3.0).
  at(w,0x1040,0x00010000,0,1,0,0,0x00010000,pair(-3,1),0x00030001,
    0,0,0,0,0,0,0xc0008000,0);
  // Scale X by four. Must apply before translation.
  at(w,0x1080,0x00040000,0,1,0,0,0x00010000,0,1);
  at(w,0,0x01030040,0x1000,0x01020040,0x1040,0x01040040,0x1080,
    vtx(3),0x2000,0xbd000000,0,0xbf000000,tri(0,1,2),
    vtx(3),0x2000,0xbf000000,tri(0,1,2),end,0);
  const {draws,stats}=parseDisplayList(w,0);
  assert.equal(stats.matrices,3);
  assert.deepEqual(draws[0].matrix,[8,0,0,-4.5, 0,3,0,4.5, 0,0,1,3, 0,0,-1,-3]);
  assert.deepEqual(draws[1].matrix,[2,0,0,-4.5, 0,3,0,4.5, 0,0,1,3, 0,0,-1,-3]);
});

test('cache modifications do not mutate prior draws and mixed matrices preserve clip positions',()=>{
  const w=ram();
  vertices(w);
  at(w,0x1000,0x00010000,0,1,0,0,0x00010000,0x00010000,1);
  at(w,0,vtx(3),0x2000,0xbf000000,tri(0,1,2),
    0xb2100000,0x012345ff,0xb2140002,pair(-32,16),
    0x01020040,0x1000,vtx(1,2),0x2020,0xbf000000,tri(0,1,2),end,0);
  const {draws:[first,next],stats}=parseDisplayList(w,0);
  assert.equal(stats.mixed,1);
  assert.equal(first.mixed,false);
  assert.equal(next.mixed,true);
  assert.equal(first.vertices[0][5],0xff0033);
  assert.equal(next.vertices[0][5],0x012345);
  assert.deepEqual(first.vertices[1].slice(3,5),[64,0]);
  assert.deepEqual(next.vertices[1].slice(3,5),[-32,16]);
  const m=next.matrix;
  assert.deepEqual(next.vertices.map(([x,y,z])=>[0,4,8,12].map(i=>
    m[i]*x+m[i+1]*y+m[i+2]*z+m[i+3])),[[-13,25,-1,1],[5,-2,3,1],[8,8,-10,1]]);
});

test('F3DEX2 VTX end slot, alternate command encoding and inverted push flag',()=>{
  const w=ram();
  vertices(w);
  at(w,0x1000,0x00010000,0,1,0,0,0x00010000,0x00010000,1);
  at(w,0,0xdb060008,0x2000,0xda380002,0x1000,0x0100400c,0x02000000,
    0xd8380002,64,0x05000000|tri(2,3,4),0,
    0x06000000|tri(2,4,5),tri(4,3,5),0xdf000000,0);
  const {draws,stats}=parseDisplayList(w,0,{ucode:'F3DEX2'});
  assert.equal(stats.invalid,0);
  assert.deepEqual(draws.map(d=>d.indices),[[2,3,4],[2,4,5],[4,3,5]]);
  assert.equal(draws[0].matrix[3],1);
});

test('directional and ambient light are evaluated while loading vertices',()=>{
  const w=ram();
  vertices(w);
  at(w,0x200c,0x7f0000ff);
  at(w,0x201c,0x810000ff);
  at(w,0x1000,0x80604000,0,0x7f000000,0,0x10203000,0,0);
  at(w,0,0xb7000000,0x20000,0xbc000002,0x80000040,0x03860010,0x1000,
    0x03880010,0x1010,vtx(3),0x2000,0xb6000000,0x20000,0xbf000000,tri(0,1,2),end,0);
  const {draws:[d],stats}=parseDisplayList(w,0);
  assert.equal(stats.lit,3);
  assert.equal(d.vertices[0][5],0x908070);
  assert.equal(d.vertices[1][5],0x102030);
});

test('sparse snapshots cover both sides of a page crossing and reject missing vertex bytes',()=>{
  const w=ram();
  vertices(w,0x1ff0);
  at(w,0,vtx(3),0x1ff0,0xbf000000,tri(0,1,2),end,0);
  const pages=new Set([0,1]);
  const absent=parseDisplayList(w,0,{pages});
  assert.equal(absent.stats.stop,'missing page');
  assert.deepEqual(absent.stats.missingPages,[2]);
  assert.equal(absent.draws.length,0);
  pages.add(2);
  const present=parseDisplayList(w,0,{pages});
  assert.deepEqual(present.stats.pages,[0,1,2]);
  assert.equal(present.draws.length,1);
});

test('cycles, bad addresses, invalid indices and output limits are bounded',()=>{
  const w=ram();
  at(w,0,0x06000000,0);
  assert.equal(parseDisplayList(w,0).stats.stop,'call depth');
  at(w,0,0x06010000,0);
  assert.equal(parseDisplayList(w,0,{maxCommands:7}).stats.commands,7);
  at(w,0,vtx(3),0x3ff0);
  assert.equal(parseDisplayList(w,0).stats.stop,'bounds');
  at(w,0,vtx(3,31),0x2000,0xbf000000,tri(0,1,2),end,0);
  assert.equal(parseDisplayList(w,0).stats.invalid,2);
  vertices(w);
  at(w,0,vtx(4),0x2000,0xb1000000|tri(0,1,2),tri(1,2,3),end,0);
  const limited=parseDisplayList(w,0,{maxDraws:1});
  assert.equal(limited.draws.length,1);
  assert.equal(limited.stats.stop,'draw limit');
  assert.throws(()=>parseDisplayList(w,3),RangeError);
  assert.throws(()=>parseDisplayList(w,0,{maxCommands:Infinity}),RangeError);
});

test('CULLDL exits only the current list when all vertices share an outside plane',()=>{
  const w=ram();
  vertices(w);
  at(w,0,vtx(4),0x2000,0x06000000,0x100,0xbf000000,tri(0,1,2),end,0);
  at(w,0x100,0xbe000002,6,0xbf000000,tri(1,2,3),end,0); // slots 1..3 all right of W
  const culled=parseDisplayList(w,0);
  assert.equal(culled.stats.culled,1);
  assert.deepEqual(culled.draws.map(d=>d.pc),[16]);
  at(w,0x100,0xbe000000,6); // include slot 0 across the viewport
  const visible=parseDisplayList(w,0);
  assert.equal(visible.stats.culled,0);
  assert.deepEqual(visible.draws.map(d=>d.pc),[0x108,16]);
});

test('Branch_Z uses the signed 16.16 viewport depth and RDPHALF_1 address',()=>{
  const w=ram();
  vertices(w);
  at(w,0,vtx(4),0x2000,0xb4000000,0x100,0xb0000006,512<<16,
    0xbf000000,tri(0,1,2),end,0);
  at(w,0x100,0xbf000000,tri(1,2,3),end,0);
  // Slot 3 has z=0, which maps to a depth of 511 with this viewport.
  assert.equal(parseDisplayList(w,0).draws[0].pc,0x100);
  at(w,16,0xb0000006,511<<16);
  assert.equal(parseDisplayList(w,0).draws[0].pc,24);
});
