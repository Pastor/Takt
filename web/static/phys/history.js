// Keyframes and structural deltas retain every physical state without raster frames.
import { PhysError, clone, same } from "./values.js";

const KEYFRAME_INTERVAL = 128;
function changes(before, after, path = [], result = []) {
  if (same(before, after)) return result;
  if (!before || !after || typeof before !== "object" || typeof after !== "object" || Array.isArray(before) !== Array.isArray(after) || (Array.isArray(after) && before.length !== after.length)) {
    result.push({ path, value: after }); return result;
  }
  for (const name of Object.keys(before)) if (!Object.hasOwn(after, name)) result.push({ path: [...path, name], remove: true });
  for (const name of Object.keys(after)) {
    if (!Object.hasOwn(before, name)) result.push({ path: [...path, name], value: after[name] });
    else changes(before[name], after[name], [...path, name], result);
  }
  return result;
}
function apply(state, patch) {
  for (const operation of patch) {
    if (!operation.path.length) { state = clone(operation.value); continue; }
    let target = state;
    for (const segment of operation.path.slice(0, -1)) {
      if (!Object.hasOwn(target, segment)) throw new PhysError("Corrupt physical history");
      target = target[segment];
    }
    const name = operation.path.at(-1);
    if (operation.remove) delete target[name];
    else Object.defineProperty(target, name, { value: clone(operation.value), enumerable: true, writable: true, configurable: true });
  }
  return state;
}
export class PhysHistory {
  constructor(limit) { this.limit = limit; this.records = []; this.bytes = 0; this.latest = null; }
  append(frame) {
    const index = this.records.length;
    const value = index % KEYFRAME_INTERVAL === 0 ? { key: frame } : { patch: changes(this.latest, frame) };
    const text = JSON.stringify(value), bytes = text.length * 2 + 64;
    if (this.bytes + bytes > this.limit) throw new PhysError("Physical history limit reached");
    this.records.push(text); this.bytes += bytes; this.latest = clone(frame);
  }
  get(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.records.length) throw new PhysError("Physical history position is unavailable");
    if (index === this.records.length - 1) return clone(this.latest);
    const start = index - index % KEYFRAME_INTERVAL;
    let state = JSON.parse(this.records[start]).key;
    for (let cursor = start + 1; cursor <= index; cursor++) state = apply(state, JSON.parse(this.records[cursor]).patch);
    return state;
  }
  get length() { return this.records.length; }
}
