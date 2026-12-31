// SPDX-License-Identifier: GPL-2.0-or-later
// One packet per frame, picture and sound together. Packets must arrive in order.
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { PictureChip, PictureWriter } from './picture.mjs';
import { SoundChip } from './sound-chip.mjs';
import { SoundReader, SoundWriter } from './sound-events.mjs';

const recent = (old, more) => Buffer.concat([old, more]).subarray(-32768);
const using = dictionary => (dictionary.length ? { dictionary } : {});

export class StreamEncoder {
  #picture = new PictureWriter(); #sound = new SoundWriter(); #past = Buffer.alloc(0);
  frame(picture, sound) {
    const raw = Buffer.from([...this.#picture.frame(picture), ...this.#sound.frame(sound)]);
    const small = deflateRawSync(raw, { level: 9, ...using(this.#past) });
    this.#past = recent(this.#past, raw);
    // Tiny frames can be smaller as they are. The first byte says which.
    return small.length < raw.length ? Buffer.concat([Buffer.of(1), small]) : Buffer.concat([Buffer.of(0), raw]);
  }
}

export class StreamDecoder {
  #picture = new PictureChip(); #events = new SoundReader(); #sound; #past = Buffer.alloc(0);
  constructor({ volume = 150 } = {}) { this.#sound = new SoundChip(volume); this.#sound.given = true; }
  /** Returns 256x240 bytes (color in the low 6 bits) and this frame's 48 kHz samples. The picture is reused. */
  frame(packet) {
    const body = packet.subarray(1), raw = packet[0] ? inflateRawSync(body, { maxOutputLength: 65536, ...using(this.#past) }) : body;
    this.#past = recent(this.#past, raw);
    const end = this.#picture.run(raw), { ev, dmc, total } = this.#events.frame(raw.subarray(end));
    this.#sound.data.push(...dmc);
    return { picture: this.#picture.out, samples: this.#sound.frame(ev, total) };
  }
}
