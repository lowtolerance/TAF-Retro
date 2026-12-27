// Each mark owns the bytes needed to go one step backwards. The newest
// mark is always complete, so dropping the oldest never breaks a chain.
// Only in-memory rewind uses this representation. Save files remain raw.
const PAGE = 512;

function backwards(previous, next) {
  const full = { full: previous, bytes: previous.length };
  if (previous.length !== next.length || previous.length < PAGE ||
      (previous.byteOffset | next.byteOffset | previous.length) & 3) return full;
  const a = new Uint32Array(previous.buffer, previous.byteOffset, previous.length / 4);
  const b = new Uint32Array(next.buffer, next.byteOffset, next.length / 4);
  let bytes = 0;
  const spans = [];
  for (let start = 0; start < previous.length; start += PAGE) {
    const end = Math.min(start + PAGE, previous.length);
    let i = start / 4;
    while (i < end / 4 && a[i] === b[i]) i++;
    if (i === end / 4) continue;
    bytes += end - start;
    // Dense or highly fragmented changes are cheaper as a raw state.
    if (bytes * 2 >= previous.length || spans.length >= 64) return full;
    if (spans.at(-1)?.end === start) spans.at(-1).end = end;
    else spans.push({ start, end });
  }
  for (const span of spans) span.data = previous.slice(span.start, span.end);
  return { spans, bytes };
}

export class Rewind {
  #latest;
  #older = [];
  #bytes = 0;
  constructor(limit = 60, budget = 12 << 20) {
    this.limit = limit;
    this.budget = budget;
  }
  get bytes() { return this.#bytes; }
  get length() { return this.#older.length + Number(!!this.#latest); }
  clear() { this.#latest = undefined; this.#older.length = 0; this.#bytes = 0; }

  // Takes ownership of the independent Uint8Array returned by Core.save().
  push(state) {
    if (state.length > this.budget) return this.clear();
    if (this.#latest) {
      const back = backwards(this.#latest, state);
      this.#older.push(back);
      this.#bytes += back.bytes - this.#latest.length;
    }
    this.#latest = state;
    this.#bytes += state.length;
    while (this.length > this.limit || this.#bytes > this.budget)
      this.#bytes -= this.#older.shift().bytes;
  }

  pop() {
    const state = this.#latest;
    if (!state) return;
    const back = this.#older.pop();
    if (!back) this.clear();
    else {
      this.#latest = back.full ?? state.slice();
      if (back.spans) for (const span of back.spans) this.#latest.set(span.data, span.start);
      this.#bytes += this.#latest.length - state.length - back.bytes;
    }
    return state;
  }
}
