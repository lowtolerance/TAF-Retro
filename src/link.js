// How fast the caller's terminal keeps up, and how much to send it.
import { QUALITY } from './pixels.js';

/**
 * Wait for the terminal, not just the socket: it answers a question after each frame. Too many
 * unanswered means it is still drawing old frames, so skip some and send less detail.
 */
export class Pace {
  quality = 1; painted = 0; skipped = 0;
  #link; #clock; #waiting = 0; #sent = 0; #answered = false; #heard; #calm = 0;
  constructor(link, clock) { this.#link = link; this.#clock = clock; this.#heard = link?.heard ?? 0; }
  heard() { this.#answered = true; this.#waiting = Math.max(0, this.#waiting - 1); }
  ready() {
    const link = this.#link;
    while (link?.heard > this.#heard) { this.#heard++; this.heard(); }
    if (this.#answered && this.#waiting > 0 && this.#clock() - this.#sent > 2000) this.#waiting = 0;
    const slow = link?.busy || this.#answered && this.#waiting > 3;
    if (slow) { this.skipped++; this.#calm = 0; if (this.skipped % 3 === 0) this.quality = Math.min(QUALITY.length - 1, this.quality + 1); }
    else if (++this.#calm > 120) { this.#calm = 0; this.quality = Math.max(1, this.quality - 1); }
    return !slow;
  }
  sent() { this.painted++; if (this.#link?.probe && this.#waiting < 200) { this.#waiting++; this.#sent = this.#clock(); this.#link.probe(); } }
}
