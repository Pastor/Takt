// GIF87a/89a: bounded parser and LZW decoder. Keep indexed patches rather than
// full composited frames: long animations need only one canvas and one backup.
export const GIF_SPEEDS = Object.freeze([0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 1.5, 2]);
export const GIF_BYTES = 32 * 1024 * 1024;
const MAX_PIXELS = 16 * 1024 * 1024;

export function decodeGif(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > GIF_BYTES) throw new Error('GIF size');
  let at = 0;
  const byte = () => { if (at >= bytes.length) throw new Error('Truncated GIF'); return bytes[at++]; };
  const word = () => byte() | byte() << 8;
  const take = n => { if (at + n > bytes.length) throw new Error('Truncated GIF'); const result = bytes.slice(at, at + n); at += n; return result; };
  // Scan twice: one allocation per sub-block chain. An adversarial file with
  // millions of one-byte blocks must not create millions of tiny objects.
  const blocks = () => {
    const start = at; let total = 0, n;
    while ((n = byte())) { if (at + n > bytes.length) throw new Error('Truncated GIF'); total += n; at += n; }
    const result = new Uint8Array(total); let offset = 0, cursor = start;
    while ((n = bytes[cursor++])) { result.set(bytes.subarray(cursor, cursor + n), offset); cursor += n; offset += n; }
    return result;
  };
  const signature = String.fromCharCode(...take(6));
  if (signature !== 'GIF87a' && signature !== 'GIF89a') throw new Error('Invalid GIF');
  const width = word(), height = word();
  if (!width || !height || width * height > MAX_PIXELS) throw new Error('GIF dimensions');
  const packed = byte(), backgroundIndex = byte(); byte();
  const global = packed & 128 ? take(3 * (2 << (packed & 7))) : null;
  let control = { delay: 100, disposal: 0, transparent: null };
  const frames = []; let loops = 1;
  for (;;) {
    const marker = byte();
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = byte();
      if (label === 0xf9) {
        if (byte() !== 4) throw new Error('GIF control');
        const flags = byte(), delay = word(), transparent = byte();
        if (byte() !== 0 || (flags >> 2 & 7) > 3) throw new Error('GIF disposal');
        control = { delay: delay > 1 ? delay * 10 : 100, disposal: flags >> 2 & 7, transparent: flags & 1 ? transparent : null };
      } else {
        const data = blocks();
        if (label === 0xff && ['NETSCAPE2.0', 'ANIMEXTS1.0'].includes(String.fromCharCode(...data.slice(0, 11))) && data[11] === 1) {
          const repeats = data[12] | data[13] << 8;
          loops = repeats === 0 ? Infinity : repeats + 1;
        }
        // A plain-text rendering block consumes its graphic control extension.
        if (label === 1) control = { delay: 100, disposal: 0, transparent: null };
      }
      continue;
    }
    if (marker !== 0x2c || frames.length >= 10000) throw new Error('GIF frame');
    const x = word(), y = word(), w = word(), h = word(), flags = byte();
    if (!w || !h || x + w > width || y + h > height) throw new Error('GIF frame dimensions');
    const palette = flags & 128 ? take(3 * (2 << (flags & 7))) : global;
    if (!palette) throw new Error('GIF palette');
    const minimum = byte();
    if (minimum < 2 || minimum > 8) throw new Error('GIF LZW size');
    const data = blocks();
    frames.push({ x, y, width: w, height: h, palette, data, minimum, interlaced: Boolean(flags & 64), ...control });
    control = { delay: 100, disposal: 0, transparent: null };
  }
  if (!frames.length) throw new Error('Empty GIF');
  const background = global ? [...global.slice(backgroundIndex * 3, backgroundIndex * 3 + 3), 255] : [0, 0, 0, 0];
  return { width, height, frames, loops, background };
}

function lzw(data, minimum, length) {
  if (minimum < 2 || minimum > 8) throw new Error('GIF LZW size');
  const clear = 1 << minimum, end = clear + 1;
  const prefix = new Uint16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4096);
  const result = new Uint8Array(length);
  let bits = minimum + 1, next = end + 1, offset = 0, written = 0, old = -1, first = 0;
  const code = () => { if (offset + bits > data.length * 8) throw new Error('Truncated GIF LZW'); let value = 0; for (let b = 0; b < bits; b++, offset++) value |= (data[offset >> 3] >> (offset & 7) & 1) << b; return value; };
  for (;;) {
    let current = code();
    if (current === clear) { bits = minimum + 1; next = end + 1; old = -1; continue; }
    if (current === end) break;
    const incoming = current; let top = 0;
    if (current === next && old >= 0) { stack[top++] = first; current = old; }
    else if (current >= next) throw new Error('GIF LZW code');
    while (current >= clear) { if (top >= 4095 || current >= next) throw new Error('GIF LZW dictionary'); stack[top++] = suffix[current]; current = prefix[current]; }
    first = current; stack[top++] = first;
    if (written + top > length) throw new Error('GIF LZW overflow');
    while (top) result[written++] = stack[--top];
    if (old >= 0 && next < 4096) { prefix[next] = old; suffix[next++] = first; if (next === 1 << bits && bits < 12) bits++; }
    old = incoming;
  }
  if (written !== length) throw new Error('GIF LZW length');
  return result;
}

/** Composite the next frame with GIF disposal 0/1/2/3 and transparency. */
export class GifCanvas {
  constructor(canvas, gif) {
    this.context = canvas.getContext('2d', { willReadFrequently: true });
    if (!this.context) throw new Error('Canvas unavailable');
    canvas.width = gif.width; canvas.height = gif.height;
    this.gif = gif; this.previous = null; this.backup = null;
  }
  // Match native browser GIF compositing: the initial logical screen is
  // transparent outside the first image, even with an opaque palette background.
  reset() { this.context.clearRect(0, 0, this.gif.width, this.gif.height); this.previous = null; this.backup = null; }
  draw(index) {
    const c = this.context, previous = this.previous;
    if (previous?.disposal === 2) {
      c.clearRect(previous.x, previous.y, previous.width, previous.height);
      // Transparent animations restore a transparent background.
      if (previous.transparent === null && this.gif.background[3]) { c.fillStyle = `rgb(${this.gif.background.slice(0, 3).join(',')})`; c.fillRect(previous.x, previous.y, previous.width, previous.height); }
    } else if (previous?.disposal === 3 && this.backup) c.putImageData(this.backup, previous.x, previous.y);
    const frame = this.gif.frames[index];
    this.backup = frame.disposal === 3 ? c.getImageData(frame.x, frame.y, frame.width, frame.height) : null;
    const image = c.getImageData(frame.x, frame.y, frame.width, frame.height);
    let indices = lzw(frame.data, frame.minimum, frame.width * frame.height);
    if (frame.interlaced) {
      const ordered = new Uint8Array(indices.length); let row = 0;
      for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let line = start; line < frame.height; line += step) {
        ordered.set(indices.subarray(row * frame.width, ++row * frame.width), line * frame.width);
      }
      indices = ordered;
    }
    for (let i = 0; i < indices.length; i++) {
      const color = indices[i]; if (color === frame.transparent) continue;
      if (color * 3 >= frame.palette.length) throw new Error('GIF palette index');
      const offset = i * 4, rgb = color * 3;
      image.data[offset] = frame.palette[rgb]; image.data[offset + 1] = frame.palette[rgb + 1];
      image.data[offset + 2] = frame.palette[rgb + 2]; image.data[offset + 3] = 255;
    }
    c.putImageData(image, frame.x, frame.y); this.previous = frame;
  }
}

/** Clock works in GIF milliseconds; changing speed or pausing keeps the remainder. */
export class GifClock {
  constructor(gif, draw, { now = () => performance.now(), schedule = (fn, delay) => setTimeout(fn, delay), cancel = timer => clearTimeout(timer) } = {}) {
    Object.assign(this, { gif, draw, now, schedule, cancel });
    this.speed = 1; this.playing = false; this.timer = null; this.index = 0; this.cycle = 0; this.remaining = gif.frames[0].delay;
    this.draw(0, true);
  }
  account() { if (this.playing) this.remaining = Math.max(0, this.remaining - (this.now() - this.started) * this.speed); }
  arm() { this.started = this.now(); this.timer = this.schedule(() => this.advance(), this.remaining / this.speed); }
  pause() { this.account(); this.playing = false; this.cancel(this.timer); this.timer = null; }
  play() { if (this.playing) return; if (this.ended) this.reset(); this.playing = true; this.arm(); }
  setSpeed(speed) { if (!GIF_SPEEDS.includes(speed)) return; this.account(); this.cancel(this.timer); this.speed = speed; if (this.playing) this.arm(); }
  reset() { this.pause(); this.index = 0; this.cycle = 0; this.ended = false; this.remaining = this.gif.frames[0].delay; this.draw(0, true); }
  restart() { this.reset(); this.play(); }
  advance() {
    this.timer = null;
    if (!this.playing) return;
    let reset = false;
    if (++this.index === this.gif.frames.length) {
      if (++this.cycle >= this.gif.loops) { this.index--; this.playing = false; this.ended = true; this.onchange?.(); return; }
      this.index = 0; reset = true;
    }
    const due = this.started + this.remaining / this.speed;
    this.remaining = this.gif.frames[this.index].delay;
    try { this.draw(this.index, reset); } catch { this.pause(); this.onerror?.(); return; }
    this.remaining = Math.max(0, this.remaining - (this.now() - due) * this.speed);
    this.arm(); this.onchange?.();
  }
  dispose() { this.pause(); this.draw = () => {}; this.gif = null; }
}
