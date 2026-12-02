import { decodeGif } from './gif.js';
self.onmessage = ({ data }) => {
  try {
    const gif = decodeGif(new Uint8Array(data));
    self.postMessage({ gif }, gif.frames.map(frame => frame.data.buffer));
  } catch {
    self.postMessage({ error: true });
  }
};
