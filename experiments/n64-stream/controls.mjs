// A small Kitty keyboard subset for the opt-in SSH harness.
const map = new Map([[13,8],[120,256],[107,256],[32,256],[122,1],[106,1],[97,64],[100,128],[119,16],[115,32],[9,4]]);
const arrows = { A:16,B:32,C:128,D:64 };
export class Controls {
  tail = '';
  down = new Map();
  constructor(keys = map) { this.keys = keys; }
  input(bytes,now=performance.now()) {
    this.tail += bytes.toString('latin1');
    while (this.tail.length) {
      const c = this.tail.charCodeAt(0);
      let bit = this.keys.get(c), event = 1, len = 1, hold = 160;
      if (c === 27) {
        if (this.tail.length < 2) break;
        if (this.tail[1] === '_' || this.tail[1] === 'P') {
          const end = this.tail.indexOf('\x1b\\',2);
          if (end < 0) break;
          len = end+2;
        } else if (this.tail[1] === '[') {
          const m = /^\x1b\[([0-9;:?>]*)([A-Za-z~])/.exec(this.tail);
          if (!m && /^\x1b\[[0-9;:?>]*$/.test(this.tail)) break;
          if (m) {
            len=m[0].length;
            const [key,mods] = m[1].split(';');
            event = Number(mods?.split(':')[1] ?? 1);
            bit = m[2] === 'u' ? this.keys.get(parseInt(key)) : arrows[m[2]];
            if (mods?.includes(':') || m[2] === 'u') hold=2000;
          }
        }
      }
      if (bit) {
        if (event === 3) this.down.delete(bit);
        else this.down.set(bit,now+hold);
      }
      this.tail=this.tail.slice(len);
    }
    if (this.tail.length>1024) this.tail='';
  }
  mask(now=performance.now()){
    let value=0;
    for (const [bit,until] of this.down) if (now<until) value |= bit;
    return value;
  }
}
