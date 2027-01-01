// SPDX-License-Identifier: MIT
// Copyright (c) 2026 lowtolerance
// Draws a scene with WebGL 2. It knows meshes, matrices, textures, shading steps and blending, and nothing about any console.
export class View {
  constructor(canvas, w = 320, h = 240) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true }); if (!gl) throw Error('WebGL 2 is not available');
    Object.assign(this, { canvas, w, h, tex: new Map(), mesh: new Map(), programs: new Map(), frame: 0 });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); this.quad = gl.createVertexArray(); this.target(canvas.width, canvas.height);
  }
  target(W, H) {
    const { gl } = this; this.W = W; this.H = H; this.fb ??= gl.createFramebuffer(); this.color = gl.createTexture(); this.depth = gl.createRenderbuffer();
    gl.bindTexture(gl.TEXTURE_2D, this.color); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }
  texture(id, t) {
    const { gl } = this, o = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, o); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, t.w, t.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, t.px);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const old = this.tex.get(id); if (old) gl.deleteTexture(old.o); this.tex.set(id, { o, w: t.w, h: t.h, wx: t.wx, wy: t.wy });
  }
  drop(kind, id) {
    const { gl } = this; if (kind === 'texture') { const t = this.tex.get(id); if (t) gl.deleteTexture(t.o); this.tex.delete(id); return; }
    const m = this.mesh.get(id); if (m) for (const k of ['a', 'f']) { gl.deleteVertexArray(m[k].vao); gl.deleteBuffer(m[k].vb); } this.mesh.delete(id);
  }
  // v holds seven numbers a corner: x y z s t, four packed bytes of color or direction, and which matrix.
  meshes(id, { v, tris }) {
    const { gl } = this, n = tris.length, b = new ArrayBuffer(n * 16), i = new Int16Array(b), u = new Uint8Array(b), old = this.mesh.get(id);
    for (let k = 0; k < n; k++) { const p = tris[k] * 7; for (let j = 0; j < 5; j++) i[k * 8 + j] = v[p + j]; const c = v[p + 5]; u[k * 16 + 10] = c >>> 24; u[k * 16 + 11] = c >>> 16; u[k * 16 + 12] = c >>> 8; u[k * 16 + 13] = c; u[k * 16 + 14] = v[p + 6]; }
    // Flat shading takes the first corner's color.
    const f = new Uint8Array(b.slice(0)); for (let k = 0; k < n; k++) for (let j = 10; j < 14; j++) f[k * 16 + j] = u[(k - (k % 3)) * 16 + j];
    const make = data => { const vao = gl.createVertexArray(), vb = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); [[0, 3, gl.SHORT, false, 0], [1, 2, gl.SHORT, false, 6], [2, 4, gl.UNSIGNED_BYTE, false, 10], [3, 1, gl.UNSIGNED_BYTE, false, 14]].forEach(([at, size, type, norm, off]) => { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, type, norm, 16, off); }); return { vao, vb }; };
    if (old) for (const k of ['a', 'f']) { gl.deleteVertexArray(old[k].vao); gl.deleteBuffer(old[k].vb); }
    this.mesh.set(id, { n, a: make(b), f: make(f) });
  }
  program(d, t) {
    const { s } = d, rect = !!d.rect, key = JSON.stringify([s.stages, s.fog, s.cut, s.smooth, s.lit, s.sphere, !!d.fogz, rect, s.flatz != null, t.map(x => x && [x.wx, x.wy])]); let p = this.programs.get(key); if (p) return p;
    const { gl } = this, used = [0, 1].map(n => !!t[n]), color = v => ({ last: 'L.rgb', tex0: 'T0.rgb', tex1: 'T1.rgb', flat: 'prim.rgb', shade: 'sh.rgb', env: 'env.rgb', one: 'vec3(1)', zero: 'vec3(0)', noise: 'vec3(noise)', lod: 'vec3(0)', mixf: 'vec3(mixf)', 'last.a': 'vec3(L.a)', 'tex0.a': 'vec3(T0.a)', 'tex1.a': 'vec3(T1.a)', 'flat.a': 'vec3(prim.a)', 'shade.a': 'vec3(sh.a)', 'env.a': 'vec3(env.a)' })[v], alpha = v => ({ last: 'L.a', tex0: 'T0.a', tex1: 'T1.a', flat: 'prim.a', shade: 'sh.a', env: 'env.a', one: '1.', zero: '0.', lod: '0.', mixf: 'mixf' })[v];
    const wrap = (v, size, how) => how === 'repeat' ? `((${v}%${size})+${size})%${size}` : how === 'mirror' ? `mir(${v},${size})` : `clamp(${v},0,${size}-1)`;
    const sampler = n => !used[n] ? `vec4 T${n}=vec4(1);` : `vec4 T${n};{ivec2 z=ivec2(size${n});vec2 q=uv${n}+(dFdy(uv${n})-dFdx(uv${n}))*corner${s.smooth ? '' : '+vec2(.001)'};vec2 b=floor(q);vec2 f=q-b;ivec2 i=ivec2(b);
#define G(a,b) texelFetch(t${n},ivec2(${wrap('(i.x+a)', 'z.x', t[n].wx)},${wrap('(i.y+b)', 'z.y', t[n].wy)}),0)
${s.smooth ? `if(f.x+f.y<1.){vec4 o=G(0,0);T${n}=o+f.x*(G(1,0)-o)+f.y*(G(0,1)-o);}else{vec4 o=G(1,1);T${n}=o+(1.-f.x)*(G(0,1)-o)+(1.-f.y)*(G(1,0)-o);}` : `T${n}=G(0,0);`}
#undef G
}`;
    const vs = `#version 300 es
precision highp float;precision highp int;
layout(location=0)in vec3 pos;layout(location=1)in vec2 st;layout(location=2)in vec4 col;layout(location=3)in float mi;
uniform mat4 M[15];uniform mat4 P;uniform vec4 view;uniform vec2 zv,screen,scale,fogz;uniform vec4 place[2];uniform vec4 box;uniform vec4 uvb,uvd;uniform float fz;
uniform vec3 amb;uniform int nl;uniform vec3 ld[8];uniform vec3 lc[8];uniform vec3 lx,ly;
out vec4 shw,shp;out float behind;out vec2 uv0,uv1;
// Depth is squeezed into the far end, so things in front of the near plane still show.
float squeeze(vec4 c){float z=c.z*.0625+c.w*.9375;return c.w>0.?min(z,c.w):z;}
void main(){
${rect ? `vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 p=mix(box.xy,box.zw,c);gl_Position=vec4(p.x/screen.x*2.-1.,1.-p.y/screen.y*2.,${s.flatz != null ? '1.-(1.-fz)*.125' : '-1.'},1);shw=shp=vec4(1);behind=0.;
vec2 q=uvb.xy+(p-uvb.zw).x*uvd.xy+(p-uvb.zw).y*uvd.zw;uv0=q*place[0].xy+place[0].zw;uv1=q*place[1].xy+place[1].zw;`
        : `mat4 m=M[int(mi)];vec4 e=m*vec4(pos,1);vec4 c=P*e;gl_Position=vec4(c.x*view.x/screen.x*2.+c.w*(view.z/screen.x*2.-1.),c.y*view.y/screen.y*2.+c.w*(1.-view.w/screen.y*2.),${s.flatz != null ? '(1.-(1.-fz)*.125)*c.w' : 'squeeze(c)'},c.w);
vec4 sh=col/255.;vec2 q=st;
${s.lit || s.sphere ? `vec3 n=mix(col.xyz,col.xyz-256.,step(128.,col.xyz))/127.;mat3 r=transpose(mat3(m));` : ''}
${s.lit ? `vec3 k=amb;for(int i=0;i<nl;i++){vec3 d=r*ld[i];k+=max(0.,dot(n,d/max(length(d),1e-6)))*lc[i];}sh.rgb=min(k,1.);` : ''}
${s.sphere ? `vec2 g=vec2(dot(n,normalize(r*lx)),dot(n,normalize(r*ly)));${s.sphere === 2 ? 'g=1.-acos(clamp(g,-1.,1.))*0.63661977;' : ''}q=(g+1.)*16384.;` : ''}
${d.fogz ? 'sh.a=clamp((c.w>0.?c.z/c.w:-1.)*fogz.x+fogz.y,0.,255.)/255.;' : ''}
shw=sh*gl_Position.w;shp=sh;behind=step(c.w,0.);q*=scale;uv0=q*place[0].xy+place[0].zw;uv1=q*place[1].xy+place[1].zw;`}
}`;
    const fs = `#version 300 es
precision highp float;precision highp int;
in vec4 shw,shp;in float behind;in vec2 uv0,uv1;out vec4 o;uniform sampler2D t0,t1;uniform vec2 size0,size1;uniform vec4 prim,env,fogc;uniform float mixf,level,seed,corner;
int mir(int v,int n){int p=((v%(2*n))+2*n)%(2*n);return p<n?p:2*n-1-p;}
void main(){vec4 sh=${rect ? 'shw' : 'behind>0.?shp:shw*gl_FragCoord.w'};float noise=fract(sin(dot(floor(gl_FragCoord.xy/2.)+seed,vec2(12.9898,78.233)))*43758.5453);
${sampler(0)}${sampler(1)}vec4 L=vec4(0);
${s.stages.map(x => `L=clamp(vec4((${color(x[0])}-${color(x[1])})*${color(x[2])}+${color(x[3])},(${alpha(x[4])}-${alpha(x[5])})*${alpha(x[6])}+${alpha(x[7])}),0.,1.);`).join('\n')}
${s.cut === 'half' ? 'if(L.a<.5)discard;' : s.cut === 'trace' ? 'if(L.a<.0625)discard;' : s.cut === 'level' ? 'if(L.a<max(level,.002))discard;' : s.cut === 'noise' ? 'if(L.a<=noise)discard;' : ''}
${s.fog === 'shade' ? 'L.rgb=mix(L.rgb,fogc.rgb,sh.a);' : s.fog === 'fixed' ? 'L.rgb=mix(L.rgb,fogc.rgb,fogc.a);' : ''}
o=L;}`;
    p = gl.createProgram(); for (const [k, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const q = gl.createShader(k); gl.shaderSource(q, src); gl.compileShader(q); if (!gl.getShaderParameter(q, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(q) + src); gl.attachShader(p, q); }
    gl.linkProgram(p); const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(p, i).name; u[a.replace('[0]', '')] = gl.getUniformLocation(p, a); }
    this.programs.set(key, p = { p, u }); return p;
  }
  draw(frame) {
    const { gl, w, h, W, H } = this, rgba = v => [(v >>> 24) / 255, ((v >>> 16) & 255) / 255, ((v >>> 8) & 255) / 255, (v & 255) / 255]; this.frame++;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.viewport(0, 0, W, H); gl.enable(gl.SCISSOR_TEST);
    for (const d of frame.draws) {
      if (d.clear) { gl.disable(gl.SCISSOR_TEST); gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.SCISSOR_TEST); continue; }
      if (d.cloud) { this.dots(d); continue; }
      const { s } = d, t = [0, 1].map(n => (s.tex[n] == null ? null : this.tex.get(s.tex[n]))), [x0, y0, x1, y1] = d.scissor, X = v => Math.round(v * W / w), Y = v => Math.round(v * H / h);
      if (x1 <= x0 || y1 <= y0) continue; gl.scissor(X(x0), H - Y(y1), X(x1) - X(x0), Y(y1) - Y(y0));
      const { p, u } = this.program(d, t); gl.useProgram(p);
      for (let n = 0; n < 2; n++) if (t[n]) { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t[n].o); gl.uniform1i(u['t' + n], n); gl.uniform2f(u['size' + n], t[n].w, t[n].h); }
      gl.uniform4fv(u.prim ?? null, rgba(d.prim)); gl.uniform4fv(u.env ?? null, rgba(d.env)); gl.uniform4fv(u.fogc ?? null, rgba(d.fog)); gl.uniform1f(u.mixf ?? null, d.primf); gl.uniform1f(u.level ?? null, s.level / 255); gl.uniform1f(u.seed ?? null, this.frame % 97); gl.uniform2f(u.screen, w, h); gl.uniform1f(u.corner ?? null, 0.5 * W / w); gl.uniform1f(u.fz ?? null, s.flatz ?? 0);
      gl.uniform4fv(u.place ?? null, [...(d.place[0] ?? [1, 1, 0, 0]), ...(d.place[1] ?? [1, 1, 0, 0])]);
      if (s.how === 'solid') gl.disable(gl.BLEND); else { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, s.how === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA); }
      if (s.test || s.write) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(s.test ? gl.LEQUAL : gl.ALWAYS); gl.depthMask(s.write); } else gl.disable(gl.DEPTH_TEST);
      if (s.zmode === 3) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4); } else gl.disable(gl.POLYGON_OFFSET_FILL);
      if (d.rect) { gl.disable(gl.CULL_FACE); gl.bindVertexArray(this.quad); gl.uniform4fv(u.box, d.rect); const q = d.uv ?? [0, 0, 0, 0, 0, 0]; gl.uniform4f(u.uvb ?? null, q[0], q[1], d.rect[0], d.rect[1]); gl.uniform4f(u.uvd ?? null, q[2], q[3], q[4], q[5]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); continue; }
      const m = this.mesh.get(d.mesh.id ?? d.mesh); if (!m) continue;
      if (s.cull) { gl.enable(gl.CULL_FACE); gl.cullFace(s.cull === 3 ? gl.FRONT_AND_BACK : s.cull === 1 ? gl.FRONT : gl.BACK); } else gl.disable(gl.CULL_FACE);
      const all = new Float32Array(d.mats.length * 16); d.mats.forEach((q, i) => all.set(q, i * 16)); gl.uniformMatrix4fv(u.M, false, all); gl.uniformMatrix4fv(u.P, false, d.P); gl.uniform4f(u.view, d.view[0], d.view[1], d.view[2], d.view[3]); gl.uniform2fv(u.scale ?? null, d.scale); if (d.fogz) gl.uniform2fv(u.fogz ?? null, d.fogz);
      if (d.lights) { const L = d.lights; if (u.amb) gl.uniform3fv(u.amb, L.ambient); gl.uniform1i(u.nl ?? null, L.list.length); if (L.list.length && u.ld) { gl.uniform3fv(u.ld, L.list.flatMap(q => q.d)); gl.uniform3fv(u.lc, L.list.flatMap(q => q.c)); } if (u.lx) gl.uniform3fv(u.lx, L.look[0]); if (u.ly) gl.uniform3fv(u.ly, L.look[1]); }
      gl.bindVertexArray(s.flat ? m.f.vao : m.a.vao); gl.drawArrays(gl.TRIANGLES, 0, m.n);
    }
    this.show(frame.gamma);
  }
  dots({ cloud, scissor: [x0, y0, x1, y1] }) {
    const { gl, W, H, w, h } = this, k = W / w; gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < cloud.length; i += 3) { const x = Math.round(cloud[i]), y = Math.round(cloud[i + 1]), c = cloud[i + 2]; if (x < x0 || y < y0 || x >= x1 || y >= y1) continue; gl.scissor(Math.round(x * k), H - Math.round((y + 1) * H / h), Math.max(1, Math.round(k)), Math.max(1, Math.round(k))); gl.clearColor(((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  }
  show(gamma) {
    const { gl } = this;
    this.post ??= (() => { const p = gl.createProgram(); for (const [k, src] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0,1);}'], [gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;uniform sampler2D t;uniform float g;out vec4 o;void main(){vec4 c=texelFetch(t,ivec2(gl_FragCoord.xy),0);o=vec4(pow(c.rgb,vec3(g)),1);}']]) { const q = gl.createShader(k); gl.shaderSource(q, src); gl.compileShader(q); gl.attachShader(p, q); } gl.linkProgram(p); return { p, g: gl.getUniformLocation(p, 'g') }; })();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.useProgram(this.post.p); gl.uniform1f(this.post.g, gamma ? 0.5 : 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.color); gl.bindVertexArray(this.quad); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
