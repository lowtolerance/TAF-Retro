import { kittyKey } from '@lowtolerance/taf/term/kitty-keys';

// Games bind physical positions. Never replay composed text as extra buttons.
const keypad = {57414:'enter',57417:'left',57418:'right',57419:'up',57420:'down'};
export function keyReports({press,chord,expire,blur,clock=globalThis,delay=50,navigation=false}) {
  const down = new Map();
  let held='', timer, discard=false;
  function release() {
    for (const name of new Set(down.values())) press(name,false);
    down.clear();
    blur?.();
  }
  function reset() {
    if (timer!==undefined) clock.clearTimeout(timer);
    held='';
    discard=false;
    release();
  }
  function report(seq) {
    const final=seq.at(-1);
    if (seq==='\x1b[O') { release(); return ''; }
    if (seq==='\x1b[I') return '';
    // Preserve cursor position, latency replies and ordinary board navigation.
    if (final!=='u' && !(/^[ABCDHFPQS~]$/.test(final) &&
        (navigation || /:[123]$/.test(seq.slice(2,-1))))) return seq;
    const normalized=seq.replace(/^\x1b\[([ABCDHFPQS])$/, '\x1b[1$1')
      .replace(/^\x1b\[(574\d\d)(?=[;u])/, (prefix,n)=>keypad[n] ?
        '\x1b['+({enter:13,left:57350,right:57351,up:57352,down:57353})[keypad[n]] : prefix);
    const event=kittyKey(normalized);
    if (!event || event.phase==='repeat') return '';
    const {key,phase}=event;
    const id=final==='u' ? seq.slice(2).split(/[:;u]/,1)[0] : key.name;
    if (phase==='release') {
      const name=down.get(id);
      if (down.delete(id) && ![...down.values()].includes(name)) press(name,false);
      return '';
    }
    if (key.name==='text') {
      if (key.text) { press('text',true,key); press('text',false); }
      return '';
    }
    if (down.has(id) || down.size>=64) return '';
    const name=(key.baseKey ?? key.ch ?? key.name).replace(/^(left|right)(shift|ctrl|alt|super|hyper|meta)$/, '$2');
    if (name.length>16 || ((key.super || key.hyper || key.meta) && !['super','hyper','meta'].includes(name))) return '';
    if (key.ctrl && ['x','b','c'].includes(name)) { chord(name); return ''; }
    if (![...down.values()].includes(name)) press(name,true,key);
    down.set(id,name);
    return '';
  }
  function filter(data) {
    const isText=typeof data==='string';
    const text=isText ? data : Buffer.from(data).toString('latin1');
    let rest='';
    for (const ch of text) {
      if (ch==='\x1b') {
        if (timer!==undefined) clock.clearTimeout(timer);
        held=ch;
        discard=false;
        timer=clock.setTimeout(()=>{
          const lone=held==='\x1b';
          held='';
          discard=false;
          if (lone) expire?.();
        },delay);
        timer?.unref?.();
      } else if (discard) {
        if (!/[0-9;:]/.test(ch)) discard=false;
      } else if (!held) rest+=ch;
      else if (held==='\x1b' ? ch==='[' : /[0-9;:]/.test(ch)) {
        if (held.length>=511) { held=''; discard=true; }
        else held+=ch;
      } else {
        clock.clearTimeout(timer);
        rest+=held.length===1 ? held+ch : report(held+ch);
        held='';
      }
    }
    return isText ? rest : Buffer.from(rest,'latin1');
  }
  return {reset,filter};
}
