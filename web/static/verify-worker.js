// Verify получает отдельный поток: закрытие/правка может прекратить синхронный WASM.
import { Bridge } from './bridge.js';
self.onmessage = async ({ data }) => {
  try {
    const bridge = await Bridge.load(data.wasmUrl);
    bridge.lang = data.lang;
    self.postMessage({ id: data.id, reply: bridge.verify(data.request) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error?.message ?? error) });
  }
};
