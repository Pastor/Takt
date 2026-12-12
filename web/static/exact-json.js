// Physical input integers must reach WASM without a Number rounding step.
export const EXACT_JSON_LIMITS = Object.freeze({ depth: 16, nodes: 65536, bytes: 8 * 1024 * 1024, integerBits: 4096 });

/** Data-only JSON with bounded exact integer literals; strings keep JSON escaping. */
export function stringifyExact(value) {
  const active = new Set(), parts = [];
  let nodes = EXACT_JSON_LIMITS.nodes, units = 0;
  const append = text => {
    units += text.length;
    if (units > EXACT_JSON_LIMITS.bytes) throw new TypeError("Exact input JSON size limit");
    parts.push(text);
  };
  const write = (item, depth) => {
    if (--nodes < 0 || depth > EXACT_JSON_LIMITS.depth) throw new TypeError("Exact input JSON complexity limit");
    if (item === null || typeof item === "boolean" || typeof item === "string") { append(JSON.stringify(item)); return; }
    if (typeof item === "number") {
      if (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item))) throw new TypeError("Exact input needs a finite, safely represented Number");
      append(JSON.stringify(item)); return;
    }
    if (typeof item === "bigint") {
      const magnitude = item < 0n ? -item : item;
      if (magnitude >= (1n << BigInt(EXACT_JSON_LIMITS.integerBits))) throw new TypeError("Exact input integer width limit");
      append(String(item)); return;
    }
    if (typeof item !== "object" || (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))) throw new TypeError("Exact input JSON only accepts data");
    if (active.has(item)) throw new TypeError("Exact input JSON cycle");
    if (Array.isArray(item) && item.length > nodes) throw new TypeError("Exact input JSON collection limit");
    active.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const names = Array.isArray(item) ? Array.from({ length: item.length }, (_, index) => String(index)) : Object.keys(item);
    if (names.length > nodes) throw new TypeError("Exact input JSON collection limit");
    append(Array.isArray(item) ? "[" : "{");
    names.forEach((name, index) => {
      const descriptor = descriptors[name];
      if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new TypeError("Exact input JSON cannot read accessors or sparse arrays");
      if (index) append(",");
      if (!Array.isArray(item)) { append(JSON.stringify(name)); append(":"); }
      write(descriptor.value, depth + 1);
    });
    append(Array.isArray(item) ? "]" : "}"); active.delete(item);
  };
  write(value, 0);
  const text = parts.join("");
  if (new TextEncoder().encode(text).length > EXACT_JSON_LIMITS.bytes) throw new TypeError("Exact input JSON size limit");
  return text;
}
