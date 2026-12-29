#!/usr/bin/env python3
"""Build a self-contained Ridge Relay terminal replay from matched benchmark runs.

    python gallery.py path/to/results gallery.html

results.json holds the palette, frame count and measurements from wave4.mjs.
Each gzip file is a sequence of screen cells (glyph mask, foreground, background).
timings.json maps link speeds in bytes/s to runs, then to arrays of events
[zero-based source frame, time last byte arrives in ms, terminal packet bytes].
No network, game assets or installed dependencies are needed during playback.
"""
import argparse
import base64
import gzip
import json
import math
from pathlib import Path

FPS = 30
DURATION = 8000
NFRAMES = 240


def validate_events(rows, key, rate):
    last, last_t = -1, -1
    received = 0
    for n, t, size in rows:
        if not (isinstance(n, int) and last < n < NFRAMES and
                isinstance(size, int) and size >= 0 and math.isfinite(t) and
                t >= last_t and t >= n*1000/FPS - .01):
            raise ValueError(f'Invalid arrival sequence for {rate} B/s, {key}, frame {n}')
        if t < DURATION:
            received += size
        last, last_t = n, t
    if received > float(rate)*DURATION/1000 + 1:
        raise ValueError(f'Exceeded link capacity for {rate} B/s, {key}')


def load(folder):
    measurements = json.loads((folder / 'results.json').read_text())
    links = json.loads((folder / 'timings.json').read_text())
    if measurements['frames'] != NFRAMES or len(measurements['palette']) != 256:
        raise ValueError('Expected 240 frames and a 256-entry RGB palette')
    if not {"32000", "96000"} <= links.keys():
        raise ValueError('Missing link simulations')
    runs, streams, seen = {}, [], {}
    for w, h in ((80, 24), (32, 10)):
        for colors in (16, 256):
            for wave in (3, 4):
                key = f'{w}-{colors}-{wave}'
                result = measurements['results'][key]
                if len(result['sizes']) != NFRAMES:
                    raise ValueError(f'Incomplete packet sizes for {key}')
                for rate, series in links.items():
                    validate_events(series[key], key, rate)
                packed = (folder / (key + '.gz')).read_bytes()
                cells = gzip.decompress(packed)
                if len(cells) != NFRAMES*w*h*3 or max(cells[::3]) > 18 or \
                        max(cells[1::3]) >= colors or max(cells[2::3]) >= colors:
                    raise ValueError(f'Invalid screen capture for {key}')
                # A lossless wire optimization can leave the entire cell recording
                # identical. Store that recording only once, even if gzip headers vary.
                if cells not in seen:
                    seen[cells] = len(streams)
                    streams.append(base64.b64encode(packed).decode('ascii'))
                runs[key] = {k: result[k] for k in ('sizes', 'rmse', 'p95')}
                runs[key]['stream'] = seen[cells]
    return dict(runs=runs, palette=measurements['palette'], links=links, streams=streams)


PAGE = r'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e1121">
<title>Ridge Relay • TAF 1.7 • Wave 4</title>
<style>
:root{color-scheme:dark;--bg:#0e1121;--panel:#191f35;--border:#303956;--ink:#f6f4fe;--muted:#b2bdd6;--mint:#76f2cd;--sun:#ffb483;--mono:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(100%,1376px);margin:auto;padding:clamp(12px,2.2vw,30px);padding-bottom:max(32px,env(safe-area-inset-bottom))}
header,.title,.filters,.rail,.panel,.identity,.mode,.summary,.title-block{display:flex;align-items:center}
header,.title,.rail,.summary{justify-content:space-between}
header{gap:14px;flex-wrap:wrap;margin-bottom:17px}
.identity{gap:14px}
.brand{width:80px;height:auto;flex-shrink:0}
h1{font-size:clamp(26px,3vw,38px);line-height:1.05;letter-spacing:-.045em;margin:2px 0;font-weight:800}
.kicker,.tag,dt,.marker{font:600 12px/1.3 var(--mono);letter-spacing:.05em;color:var(--muted)}
.kicker{color:var(--mint);letter-spacing:.12em}
.filters{gap:8px;flex-wrap:wrap}
button,select,input{font:inherit;accent-color:var(--mint);margin:0;min-width:0;touch-action:manipulation}
button,select{cursor:pointer;color:var(--ink);background:var(--panel);font-size:14px;font-weight:650;min-height:44px;border:1px solid var(--border);border-radius:10px;padding:0 12px}
select{padding:0 7px}
button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid var(--sun);outline-offset:2px}
button:hover,select:hover{border-color:var(--mint)}
.panel{gap:10px;margin:0 0 16px}
.rail{min-width:0;flex:1;gap:10px}
#scrub{width:100%;height:44px;min-width:0;cursor:pointer}
#time{font:600 14px var(--mono);white-space:nowrap}
#toggle{background:var(--mint);color:var(--bg);border-color:transparent;min-width:88px}
.icon{display:inline-flex;justify-content:center;align-items:center;gap:8px}
.icon svg{width:16px;height:16px;fill:currentColor}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px}
article{--accent:var(--sun);min-width:0;border-radius:15px;border:1px solid var(--border);overflow:hidden;background:var(--panel)}
article:last-child{--accent:var(--mint)}
.title{gap:6px;padding:12px 14px;white-space:nowrap}
h2{font-size:17px;letter-spacing:-.025em;font-weight:750;color:var(--accent);margin:0}
.live{color:#dbe4fa;font:13px var(--mono);white-space:nowrap;text-align:right}
.display{background:#090e19;position:relative}
canvas{width:100%;display:block;image-rendering:pixelated}
.wait{position:absolute;inset:0;align-content:center;text-align:center;color:var(--muted);font:14px var(--mono)}
dl{display:grid;grid-template-columns:repeat(3,1fr);margin:0;padding:13px 0}
dl div{text-align:center}
dl div+div{border-left:1px solid var(--border)}
dt{letter-spacing:.025em;text-transform:uppercase;font-size:11px}
dd{margin:3px 0 0;color:var(--accent);font:650 clamp(16px,1.55vw,22px)/1.15 var(--mono)}
.summary{align-items:baseline;gap:18px;margin:16px 0}
#finding{margin:0;font-size:16px;font-weight:550;color:var(--ink)}
#kind{white-space:nowrap}
details{border-top:1px solid var(--border);padding:13px 0;color:var(--muted)}
summary{cursor:pointer;color:#d9e0f3;font-weight:600}
details p{max-width:760px}
table{width:100%;max-width:670px;margin:12px 0;border-collapse:collapse;font-size:14px}
th,td{text-align:right;font-weight:500;border-bottom:1px solid var(--border);padding:8px 0}
th:first-child{text-align:left}
td{font-family:var(--mono);color:var(--ink)}
caption{text-align:left;padding-bottom:4px;font-weight:700}
#status{color:var(--sun);margin:24px 0}
[hidden]{display:none!important}
@media(max-width:930px){
header{gap:11px}.filters{width:100%}.filters select{flex:1}
}
@media(max-width:720px) and (orientation:portrait),(max-width:550px){
main{padding-top:12px}header{gap:9px;margin-bottom:5px}.brand{width:58px}.identity{gap:10px}
h1{font-size:25px}.kicker{font-size:10px}
.filters{gap:5px;display:grid;grid-template-columns:1.18fr 1fr 1fr}
select{font-size:13px;padding:0 3px;min-width:0;width:100%;min-height:44px}
.split{grid-template-columns:1fr;gap:9px}
.panel{gap:5px;margin-bottom:7px}.rail{gap:6px}#time{font-size:12px}button{padding:0 10px}
#toggle{min-width:68px}.icon{gap:4px;font-size:13px}.icon svg{width:14px}
.title{padding:6px 10px}h2{font-size:15px}.live{font-size:13px}
article{border-radius:11px}dl{padding:7px 0 9px}dt{font-size:10px}dd{font-size:16px}
.summary{display:block;margin:13px 0}#finding{font-size:14px}#kind{display:block;margin-top:5px}
table{font-size:12px}
}
@media(max-width:365px){.filters select,.live{font-size:12px}dd{font-size:14px}main{padding:9px}dt{font-size:9px}}
@media(orientation:landscape) and (max-height:520px){
main{padding:6px 12px}header{flex-wrap:nowrap;margin-bottom:2px;gap:6px}.brand{display:none}.filters{width:auto;flex-wrap:nowrap;gap:4px}.filters select{font-size:12px;min-height:38px}h1{font-size:18px}.kicker{font-size:9px}.panel{margin:0 0 4px}.title{padding:3px 8px}h2{font-size:14px}.live{font-size:11px}.split{gap:8px}dl{padding:4px 0}dt{font-size:9px}dd{font-size:14px}.panel button,#scrub{min-height:36px;height:36px}.filters{flex:1;max-width:475px}.filters select{font-size:11px}
}
</style>
</head>
<body>
<main>
<header>
<div class="identity">
<svg class="brand" viewBox="0 0 80 48" aria-hidden="true">
<path fill="#ffb483" d="M26 16V9h4V5h6V2h14v3h6v4h4v7zm0 3h34v5H26zm4 8h26v4H30z"/>
<path fill="#9589ea" d="M0 40h6v-7h6v-6h5v-6h6v-6h6v6h5v5h6v6h6v6h6v7H0z"/>
<path fill="#76f2cd" d="M18 45v-5h8v-6h8v-6h7v-6h7v-5h7v6h5v5h5v6h6v5h9v6z"/>
<path fill="#33767b" d="M36 45v-4h6v-4h6v-5h6v-4h5v5h5v6h8v6z"/>
</svg>
<div><div class="kicker">TAF 1.7 &nbsp;/&nbsp; WAVE 04</div><h1>Ridge Relay</h1></div>
</div>
<div class="filters">
<select id="size" aria-label="Screen size">
<option value="80">Game 80×24</option><option value="32">Shelf 32×10</option>
</select>
<select id="colors" aria-label="Color depth">
<option value="16">16 colors</option><option value="256">256 colors</option>
</select>
<select id="link" aria-label="Simulated link speed"><option value="0">Unlimited</option></select>
</div>
</header>
<p id="status">Loading the terminal replay… If your preview blocks scripts, open the MP4.</p>
<div id="player" hidden>
<div class="panel">
<button id="toggle" class="icon" aria-label="Pause">
<svg viewBox="0 0 16 16" aria-hidden="true"><path id="symbol" d="M2 1h4v14H2zM10 1h4v14h-4z"/></svg>
<span id="label">Pause</span></button>
<button id="back" class="icon" aria-label="Previous frame">
<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 1h2v14H1zM14 1v14L4 8z"/></svg></button>
<div class="rail">
<input type="range" id="scrub" min="0" max="239" value="0" aria-label="Replay time">
<output id="time">0.00 s</output>
</div>
<button id="next" class="icon" aria-label="Next frame">
<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 1h2v14h-2zM2 1v14l10-7z"/></svg></button>
</div>
<section class="split" aria-label="Synchronized comparison"></section>
<div class="summary"><p id="finding"></p><span class="tag" id="kind"></span></div>
<details id="metrics">
<summary>Packet and frame measurements</summary>
<table><caption>Selected connection · 8 seconds</caption>
<thead><tr><th scope="col">Metric</th><th scope="col">Wave 3</th><th scope="col">Wave 4</th></tr></thead>
<tbody id="linkstats"></tbody></table>
<table><caption>Full 240-frame recording · Linux</caption>
<thead><tr><th scope="col">Metric</th><th scope="col">Wave 3</th><th scope="col">Wave 4</th></tr></thead>
<tbody id="fullstats"></tbody></table>
</details>
<details>
<summary>How to read this replay</summary>
<p>Watch the scarf at takeoff and the treetops behind each landing. Both screens follow the same clock. Pause and step through a jump to see which source frame has arrived on each link.</p>
<p>Ridge Relay runs at 60 simulation ticks per second and provides 30 source frames per second. The bundled renderer draws recorded glyphs and colors with one terminal cell twice as tall as it is wide. The shelf recording uses a smaller terminal grid, enlarged here for inspection. Actual fonts can differ.</p>
<p>Unlimited playback shows every recorded frame immediately. Each header shows the source frame number, its age and the bytes in the last packet. The two capped links model a fixed byte rate with 40 ms of one-way latency. A frame appears when its last byte arrives. Frames still in flight at eight seconds are excluded. The screen stays blank until the first delivery.</p>
<p>The three figures below each screen summarize all eight seconds. FPS counts delivered frames per second in the trace. Mean age includes time spent holding the last received frame, measured from its source timestamp. The initial blank wait is listed separately. Rates use 1,000 bytes per kB and exclude transport headers.</p>
<p>RGB error compares nominal quadrant colors to the area-averaged source. Lower values mean closer colors. The 95th percentile render time includes sampling, fitting, diffing and encoding after 20 warmup frames. Timing varies by machine. All link results are simulated.</p>
</details>
</div>
</main>
<template id="pane">
<article>
<div class="title"><h2></h2><span class="live"></span></div>
<div class="display"><canvas width="640" height="384"></canvas><div class="wait">Waiting for first frame…</div></div>
<dl><div><dt>Frames/s</dt><dd></dd></div><div><dt>Mean age</dt><dd></dd></div><div><dt>Rate</dt><dd></dd></div></dl>
</article>
</template>
<script>
'use strict';
const data = __PAYLOAD__;
const $ = name => document.getElementById(name);
const duration = 8000, count = 240, fps = 30;
const palette = new Uint32Array(new Uint8Array(data.palette.flatMap(c => [...c,255])).buffer);
const thresholds = [0,2,3,1];
const stamp = n => n * 1000 / fps;
const blank = '—';
const number = n => n.toLocaleString('en-US');
const millis = n => n == null ? blank : Math.round(n) + ' ms';

function renderer(canvas, width, cells) {
  const height = width === 80 ? 24 : 10;
  // Align shade patterns with device pixels. Rescaling a pre-dithered
  // texture to a fractional phone viewport produces bands in flat colors.
  canvas.style.aspectRatio = width+' / '+(height*2);
  const bounds = canvas.getBoundingClientRect();
  const stride = canvas.width = Math.round(bounds.width*devicePixelRatio);
  const rows = canvas.height = Math.round(bounds.height*devicePixelRatio);
  const edges = (cells,size) => Array.from({length:cells*2+1},
      (_,i)=>Math.round(i*size/(2*cells)));
  const xs = edges(width,stride), ys = edges(height,rows);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width,canvas.height);
  const pixels = new Uint32Array(image.data.buffer);
  let previous = -1;
  return frame => {
    if (previous === frame) return;
    if (frame < 0) {
      ctx.clearRect(0,0,canvas.width,canvas.height);
      previous = frame;
      return;
    }
    let bytes = frame*width*height*3;
    let prior = previous*width*height*3;
    for (let y=0;y<height;y++) for (let x=0;x<width;x++,bytes+=3,prior+=3) {
      const m = cells[bytes], f = cells[bytes+1], b = cells[bytes+2];
      if (previous >= 0 && cells[prior]===m && cells[prior+1]===f && cells[prior+2]===b) continue;
      const left = xs[2*x], mid = xs[2*x+1], right = xs[2*x+2];
      for (let py=ys[2*y];py<ys[2*y+2];py++) {
        const row = py*stride;
        if (m<=15) {
          const q = py<ys[2*y+1]?m:m>>2;
          pixels.fill(palette[q&1?f:b],row+left,row+mid);
          pixels.fill(palette[q&2?f:b],row+mid,row+right);
        } else {
          for (let px=left;px<right;px++) {
            const t = thresholds[(py%2)*2+px%2];
            pixels[row+px] = palette[t<m-15?f:b];
          }
        }
      }
    }
    ctx.putImageData(image,0,0);
    previous = frame;
  };
}

function measurements(events) {
  let bytes = 0, ageIntegral = 0, oldest = 0;
  for (let i=0;i<events.length;i++) {
    const [frame, at, size] = events[i];
    const until = events[i+1]?.[1] ?? duration;
    const span = until-at;
    bytes += size;
    ageIntegral += span * (at - stamp(frame) + span/2);
    oldest = Math.max(oldest,until-stamp(frame));
  }
  const first = events[0]?.[1] ?? null;
  const age = first === null ? null : ageIntegral/(duration-first);
  return {bytes,age,first,oldest:events.length?oldest:null,delivered:events.length,
          rate:bytes/duration,fps:events.length*1000/duration};
}

function makePane(wave,width,colors,rate) {
  const key = [width,colors,wave].join('-');
  const run = data.runs[key];
  const events = rate ? data.links[rate][key].filter(e=>e[1]<duration) :
    run.sizes.map((bytes,frame)=>[frame,stamp(frame),bytes]);
  const stats = measurements(events);
  const pane = $('pane').content.firstElementChild.cloneNode(true);
  pane.querySelector('h2').textContent = 'Wave '+wave;
  const live = pane.querySelector('.live');
  const wait = pane.querySelector('.wait');
  const canvas = pane.querySelector('canvas');
  canvas.setAttribute('aria-label','Wave '+wave+' Ridge Relay recording');

  const labels = [stats.fps.toFixed(1),millis(stats.age),stats.rate.toFixed(1)+' kB/s'];
  pane.querySelectorAll('dd').forEach((el,i)=>el.textContent=labels[i]);
  document.querySelector('.split').append(pane);
  const render = renderer(canvas,width,streams[run.stream]);
  return {run,stats,show(t) {
    let index = events.length-1;
    while (index>=0 && events[index][1] > t) index--;
    wait.hidden = index>=0;
    if (index<0) {
      render(-1);
      live.textContent = 'In transit';
    } else {
      const [frame,,bytes] = events[index];
      render(frame);
      live.textContent = '#'+String(frame+1).padStart(3,'0')+' · '+millis(t-stamp(frame))+' · '+number(bytes)+' B';
    }
  }};
}

function rows(target, entries) {
  const tbody = $(target);
  tbody.replaceChildren();
  for (const [name,value] of entries) {
    const row = tbody.insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = name;
    row.append(heading);
    for (const pane of panes) row.insertCell().textContent = value(pane);
  }
}

function configure() {
  const width = +$('size').value, colors = +$('colors').value, rate = +$('link').value;
  document.querySelector('.split').replaceChildren();
  panes = [3,4].map(w=>makePane(w,width,colors,rate));
  const [a,b] = panes.map(p=>p.stats);
  const frames = b.delivered-a.delivered;
  let msg = '';
  if (frames !== 0) {
    msg = 'Wave 4 delivers '+Math.abs(frames)+(frames>0?' more':' fewer')+
      (Math.abs(frames)===1?' frame':' frames')+' in eight seconds.';
  } else {
    const delta = b.bytes-a.bytes;
    msg = a.bytes && delta ? 'Wave 4 sends '+(100*Math.abs(delta)/a.bytes).toFixed(1)+'% '+
      (delta<0?'fewer':'more')+' bytes for the same frame count.' : 'Both runs deliver the same frame count and byte total.';
  }
  if (rate && a.age!==null && b.age!==null && Math.abs(a.age-b.age)>=1) {
    msg += ' Mean frame age '+(a.age>b.age?'falls':'rises')+' by '+millis(Math.abs(a.age-b.age))+'.';
  }
  $('finding').textContent = msg;
  $('kind').textContent = rate?'SIMULATED · 40 MS ONE WAY':'30 FPS · UNRESTRICTED';
  rows('linkstats',[
    ['Frames delivered',p=>p.stats.delivered+' / '+count],
    ['Bytes delivered',p=>number(p.stats.bytes)],
    ['First frame',p=>millis(p.stats.first)],
    ['Oldest frame age',p=>millis(p.stats.oldest)]
  ]);
  rows('fullstats',[
    ['Terminal bytes',p=>number(p.run.sizes.reduce((a,b)=>a+b,0))],
    ['RGB error',p=>p.run.rmse.toFixed(2)],
    ['Render p95',p=>p.run.p95.toFixed(3)+' ms']
  ]);
  draw();
}

let streams, panes, position = 1500, running = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let origin = null;
function draw() {
  panes.forEach(p=>p.show(position));
  const n = Math.min(count-1,Math.floor(position*fps/1000+1e-8));
  $('scrub').value = n;
  $('time').textContent = (position/1000).toFixed(2)+' s';
  $('scrub').setAttribute('aria-valuetext','Frame '+(n+1)+' of '+count);
}

function setPlaying(on) {
  running = on;
  origin = null;
  const name = running?'Pause':'Play';
  $('toggle').setAttribute('aria-label',name);
  $('label').textContent = name;
  $('symbol').setAttribute('d',running?'M2 1h4v14H2zM10 1h4v14h-4z':'M3 1v14l12-7z');
}
function jump(n) {
  setPlaying(false);
  position = stamp((n+count)%count);
  draw();
}
function animate(now) {
  if (running && !document.hidden) {
    if (origin===null) origin = now-position;
    position = (now-origin)%duration;
    draw();
  }
  requestAnimationFrame(animate);
}

async function boot() {
  streams = await Promise.all(data.streams.map(async encoded=>{
    const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const raw = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(raw).arrayBuffer());
  }));
  for (const rate of Object.keys(data.links).map(Number).sort((a,b)=>a-b)) {
    $('link').add(new Option(rate/1000+' kB/s',String(rate)));
  }
  $('link').value = '32000';
  for (const id of ['link','size','colors']) $(id).onchange = configure;
  $('toggle').onclick = ()=>setPlaying(!running);
  $('back').onclick = ()=>jump(+$('scrub').value-1);
  $('next').onclick = ()=>jump(+$('scrub').value+1);
  $('scrub').oninput = ()=>jump(+$('scrub').value);
  document.addEventListener('visibilitychange',()=>{origin=null});
  document.addEventListener('keydown',e=>{
    if (e.target!==document.body || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code==='Space') setPlaying(!running);
    else if (e.code==='ArrowRight') jump(+$('scrub').value+1);
    else if (e.code==='ArrowLeft') jump(+$('scrub').value-1);
    else return;
    e.preventDefault();
  });
  setPlaying(running);
  $('status').hidden = true;
  $('player').hidden = false;
  configure();
  let resize;
  window.addEventListener('resize',()=>{
    cancelAnimationFrame(resize);
    resize = requestAnimationFrame(configure);
  });
  requestAnimationFrame(animate);
}
boot().catch(error=>{
  $('status').textContent = 'This preview cannot play the terminal replay. Open the MP4 or use a current browser. '+error.message;
});
</script>
</body>
</html>'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('results', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    data = json.dumps(load(args.results), separators=(',', ':')).replace('<', r'\u003c')
    args.output.write_text(PAGE.replace('__PAYLOAD__', data), encoding='utf8')


if __name__ == '__main__':
    main()
