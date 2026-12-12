// Typed port observations are read without parsing localized trace output.
export class PhysError extends Error {
  constructor(reason, path = "") { super(reason); this.name = "PhysError"; this.path = path; }
}

export function object(value, path) {
  if (!value || Array.isArray(value) || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) throw new PhysError("Expected an object", path);
  return value;
}
export function number(value, path, min = -1e9, max = 1e9) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new PhysError("Number outside the supported range", path);
  return value;
}
export function keys(value, allowed, path) {
  object(value, path);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new PhysError("Unknown field", `${path}.${key}`);
}
export function list(value, path, max, min = 0) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new PhysError("Invalid collection size", path);
  return value;
}
export function identifier(value, path) {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value)) throw new PhysError("Invalid identifier", path);
  return value;
}
export function fileName(value, suffix, path) {
  if (typeof value !== "string" || value.length > 64 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9-]+$/.test(value) || !value.endsWith(suffix)) throw new PhysError("Invalid project filename", path);
  return value;
}
export function clone(value) { return structuredClone(value); }
export function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }

function atom(value) {
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+$/.test(value)) {
    const integer = BigInt(value);
    return integer <= BigInt(Number.MAX_SAFE_INTEGER) && integer >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(integer) : integer;
  }
  const result = Number(value);
  if (!Number.isFinite(result)) throw new PhysError("Port is not a finite scalar");
  return result;
}

function arraySize(field) {
  const size = field.array_len;
  if (!Number.isInteger(size) || size < 0 || size > 4096 || field.children?.length !== size) throw new PhysError("Typed port array shape differs");
  return size;
}
function packedType(field) {
  if (field.array_len === undefined) return null;
  const size = arraySize(field), kind = field.children[0]?.kind;
  return size && field.kind === "composite" && ["bool", "bit"].includes(kind)
    && field.children.every(child => child.kind === kind && child.type === kind && child.array_len === undefined && !child.children?.length)
    ? { size, kind } : null;
}
function unsigned(value, width) {
  if (typeof value === "number" && (!Number.isSafeInteger(value) || value < 0)) throw new PhysError("Packed port integer is not exact");
  const text = String(value);
  if (!["number", "bigint", "string"].includes(typeof value) || text.length > 1234 || !/^(?:0|[1-9]\d*)$/.test(text)) throw new PhysError("Invalid packed port integer");
  const result = BigInt(text);
  if (result >= (1n << BigInt(width))) throw new PhysError("Packed port exceeds its declared width");
  return result;
}
function membersOf(observation, size) {
  if (!Array.isArray(observation?.members) || observation.members.length !== size) throw new PhysError("Port array observation shape differs");
  const members = new Map();
  for (const member of observation.members) {
    if (!member || typeof member.name !== "string" || members.has(member.name)) throw new PhysError("Invalid port array member");
    members.set(member.name, member);
  }
  for (let index = 0; index < size; index++) if (!members.has(`[${index}]`)) throw new PhysError("Port array member is absent");
  return members;
}
function logicalMask(info, values) {
  if (!Array.isArray(values) || values.length !== info.size) return null;
  if (!values.every(value => info.kind === "bool" ? typeof value === "boolean" : value === 0 || value === 1)) return null;
  return values.reduce((mask, value, index) => value ? mask | (1n << BigInt(index)) : mask, 0n);
}
function packedMask(info, observation) {
  if (observation?.members !== undefined && !Array.isArray(observation.members)) throw new PhysError("Invalid packed port members");
  if (observation?.members?.length === info.size) {
    const members = membersOf(observation, info.size);
    const values = Array.from({ length: info.size }, (_, index) => {
      const member = members.get(`[${index}]`);
      if (member.members !== undefined) return undefined;
      return info.kind === "bool" ? member.value === "true" ? true : member.value === "false" ? false : undefined
        : member.value === "0" ? 0 : member.value === "1" ? 1 : undefined;
    });
    const mask = logicalMask(info, values);
    if (mask !== null) return mask;
  }
  if (info.size <= 64) {
    if (observation?.members?.length) throw new PhysError("Unexpected packed scalar members");
    return unsigned(observation?.value, info.size);
  }
  const count = Math.ceil(info.size / 64), members = membersOf(observation, count);
  let mask = 0n;
  for (let index = 0; index < count; index++) {
    const member = members.get(`[${index}]`);
    if (member.members !== undefined) throw new PhysError("Invalid packed port word");
    mask |= unsigned(member.value, Math.min(64, info.size - index * 64)) << BigInt(index * 64);
  }
  return mask;
}
function storedMask(info, value) {
  const logical = logicalMask(info, value);
  if (logical !== null) return logical;
  if (info.size <= 64) return unsigned(value, info.size);
  const count = Math.ceil(info.size / 64);
  if (!Array.isArray(value) || value.length !== count) throw new PhysError("Packed input word count differs");
  return value.reduce((mask, word, index) => mask | (unsigned(word, Math.min(64, info.size - index * 64)) << BigInt(index * 64)), 0n);
}
function storedInteger(value) { return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : String(value); }
function storedPacked(info, mask) {
  return info.size <= 64 ? storedInteger(mask) : Array.from({ length: Math.ceil(info.size / 64) }, (_, index) => storedInteger((mask >> BigInt(index * 64)) & ((1n << BigInt(Math.min(64, info.size - index * 64))) - 1n)));
}
function inputRoot(field, observation, depth = 0, budget = { remaining: 8192 }) {
  if (--budget.remaining < 0 || depth > 8) throw new PhysError("Port observation complexity limit");
  const packed = packedType(field);
  if (packed) return storedPacked(packed, packedMask(packed, observation));
  if (field.array_len !== undefined) {
    const size = arraySize(field), members = membersOf(observation, size);
    return field.children.map((child, index) => inputRoot(child, members.get(`[${index}]`), depth + 1, budget));
  }
  if (!observation || typeof observation.value !== "string" || field.kind === "composite" || field.children?.length || observation.members?.length) throw new PhysError("Port scalar observation is absent or unsupported");
  const value = atom(observation.value); return typeof value === "bigint" ? String(value) : value;
}
function unsignedWidth(field) { return field.kind === "bit" ? 1 : field.kind === "integer" && /^u\d+$/.test(field.type) ? Number(field.type.slice(1)) : null; }
function bitValue(value) {
  if (![true, false, 0, 1].includes(value)) throw new PhysError("Physical bit feedback needs a boolean or bit");
  return Boolean(value);
}
function changedValue(field, value, indices, bit, replacement) {
  const packed = packedType(field);
  if (packed) {
    const index = indices.length ? indices[0] : bit;
    if (index === undefined) return storedPacked(packed, storedMask(packed, replacement));
    const mask = 1n << BigInt(index), old = storedMask(packed, value);
    return storedPacked(packed, bitValue(replacement) ? old | mask : old & ~mask);
  }
  if (indices.length) {
    const [index, ...tail] = indices;
    value[index] = changedValue(field.children[index], value[index], tail, bit, replacement); return value;
  }
  if (bit !== undefined) {
    const old = unsigned(value, unsignedWidth(field)), mask = 1n << BigInt(bit);
    return storedInteger(bitValue(replacement) ? old | mask : old & ~mask);
  }
  return clone(replacement);
}

/** Exact packed integers exist only at the native request boundary, not in history. */
export function physicalInputValue(field, value, depth = 0, budget = { remaining: 65536 }) {
  if (--budget.remaining < 0 || depth > 8) throw new PhysError("Physical input complexity limit");
  const packed = packedType(field);
  if (packed) {
    const mask = storedMask(packed, value);
    return packed.size <= 64 ? mask : Array.from({ length: Math.ceil(packed.size / 64) }, (_, index) => (mask >> BigInt(index * 64)) & ((1n << BigInt(Math.min(64, packed.size - index * 64))) - 1n));
  }
  if (field.array_len !== undefined && Array.isArray(value)) {
    if (value.length !== arraySize(field)) throw new PhysError("Physical input array shape differs");
    return field.children.map((child, index) => physicalInputValue(child, value[index], depth + 1, budget));
  }
  return value;
}

/** Stable scenario port names are resolved anew for every WASM session. */
export class PhysPorts {
  constructor(fields, signals) {
    this.fields = new Map(fields.map(field => [field.name, field]));
    this.observe(signals);
  }
  observe(signals) {
    this.values = new Map();
    const seen = new Set();
    for (const signal of [...(signals.inputs ?? []), ...(signals.outputs ?? [])]) {
      if (signal.id && seen.has(signal.id)) continue;
      if (signal.id) seen.add(signal.id);
      const source = signal.source_name ?? (signal.field?.name?.startsWith("@") ? null : signal.field?.name);
      if (!source) continue;
      const name = this.fields.has(source) ? source : source.split("::").at(-1);
      if (!this.fields.has(name)) continue;
      if (!this.values.has(name)) this.values.set(name, signal.observation);
      else this.values.set(name, null);
    }
  }
  field(name, direction) {
    const field = this.fields.get(name);
    if (!field || (direction && field.direction !== direction && field.direction !== "inout")) throw new PhysError("Port is absent or has the wrong direction", name);
    return field;
  }
  shape(binding, direction) {
    let shape = this.field(binding.port, direction);
    for (const index of binding.index ?? []) {
      if (!Number.isInteger(index) || index < 0 || index >= (shape.array_len ?? 0)) throw new PhysError("Array index outside the port", binding.port);
      shape = shape.children?.[index];
      if (!shape) throw new PhysError("Array element type is absent", binding.port);
    }
    if (binding.bit !== undefined) {
      const width = packedType(shape)?.size ?? unsignedWidth(shape);
      if (!width) throw new PhysError("Bit selection needs an unsigned or packed port", binding.port);
      if (!width || !Number.isInteger(binding.bit) || binding.bit < 0 || binding.bit >= width) throw new PhysError("Bit selection is outside an unsigned port", binding.port);
    }
    return binding.bit !== undefined ? { ...shape, kind: "bit" } : shape;
  }
  /** Feedback writes are assembled by root port, preserving untouched array cells. */
  write(values, target, value) {
    const ref = inputBinding(target); this.shape(ref, "in");
    const field = this.field(ref.port), observation = this.values.get(ref.port);
    if (!observation) throw new PhysError("Input observation is absent or ambiguous", ref.port);
    const root = Object.hasOwn(values, ref.port) ? clone(values[ref.port]) : inputRoot(field, observation);
    const result = changedValue(field, root, ref.index ?? [], ref.bit, value);
    Object.defineProperty(values, ref.port, { value: result, enumerable: true, configurable: true, writable: true });
  }
  read(binding) {
    this.shape(binding);
    const field = this.field(binding.port);
    const observation = this.values.get(binding.port);
    if (!observation) throw new PhysError("Port observation is absent or ambiguous", binding.port);
    let shape = field, value = inputRoot(field, observation);
    for (const index of binding.index ?? []) {
      const packed = packedType(shape);
      value = packed ? packed.kind === "bool" ? ((storedMask(packed, value) >> BigInt(index)) & 1n) !== 0n : Number((storedMask(packed, value) >> BigInt(index)) & 1n) : value[index];
      shape = shape.children?.[index];
    }
    const packed = packedType(shape);
    if (packed) { const mask = storedMask(packed, value); value = mask <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(mask) : mask; }
    else if (Array.isArray(value)) throw new PhysError("A port array needs an element selection", binding.port);
    else if (typeof value === "string") value = atom(value);
    if (binding.bit !== undefined) {
      if (!Number.isInteger(binding.bit) || binding.bit < 0 || binding.bit > 127 || (typeof value !== "number" && typeof value !== "bigint")) throw new PhysError("Invalid bit selection", binding.port);
      const bit = BigInt(binding.bit);
      value = ((BigInt(value) >> bit) & 1n) !== 0n;
    }
    if (binding.scale !== undefined || binding.offset !== undefined) {
      if (typeof value !== "number") throw new PhysError("Geometry needs an exactly representable number", binding.port);
      value = value * (binding.scale ?? 1) + (binding.offset ?? 0);
    }
    return value;
  }
  snapshot() { return Object.fromEntries([...this.values].map(([name, observation]) => [name, observation])); }
}

export function binding(value, path) {
  keys(value, ["port", "index", "bit", "scale", "offset"], path);
  if (typeof value.port !== "string" || !value.port.length || value.port.length > 256 || value.port.startsWith("@")) throw new PhysError("Expected a stable port name", path);
  if (value.index !== undefined) for (const index of list(value.index, `${path}.index`, 8)) { number(index, path, 0, 4095); if (!Number.isInteger(index)) throw new PhysError("Index must be an integer", path); }
  if (value.bit !== undefined) { number(value.bit, path, 0, 127); if (!Number.isInteger(value.bit)) throw new PhysError("Bit must be an integer", path); }
  if (value.scale !== undefined) number(value.scale, path);
  if (value.offset !== undefined) number(value.offset, path);
  return value;
}
export function inputBinding(value) { return typeof value === "string" ? { port: value } : value; }
export function inputPort(value) { return inputBinding(value).port; }

export function scalar(value, path, view) {
  const result = typeof value === "object" ? view.read(value) : value;
  if (typeof result !== "number" || !Number.isFinite(result) || Math.abs(result) > 1e9) throw new PhysError("Expected a bounded finite geometry value", path);
  return result;
}

export function validateExpression(value, path, depth = 0, budget = { remaining: 256 }) {
  if (--budget.remaining < 0) throw new PhysError("Expression size limit", path);
  if (depth > 12) throw new PhysError("Expression nesting limit", path);
  if (typeof value === "boolean" || typeof value === "number") { if (typeof value === "number") number(value, path); return; }
  if (value?.port) { binding(value, path); return; }
  if (value?.body) { keys(value, ["body", "field"], path); identifier(value.body, path); if (!["x", "y", "angle"].includes(value.field)) throw new PhysError("Unknown body coordinate", path); return; }
  if (value?.sensor) { keys(value, ["sensor"], path); identifier(value.sensor, path); return; }
  keys(value, ["op", "args"], path);
  if (!["eq", "ne", "lt", "le", "gt", "ge", "all", "any", "not"].includes(value.op)) throw new PhysError("Unknown condition operation", path);
  const args = list(value.args, `${path}.args`, 16, 1);
  if ((value.op === "not" && args.length !== 1) || (!["not", "all", "any"].includes(value.op) && args.length !== 2)) throw new PhysError("Wrong condition arity", path);
  args.forEach((arg, index) => validateExpression(arg, `${path}.args[${index}]`, depth + 1, budget));
}
export function evaluate(value, ports, world) {
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (value.port) return ports.read(value);
  if (value.body) { const body = Object.hasOwn(world.bodies, value.body) ? world.bodies[value.body] : null; if (!body) throw new PhysError("Unknown body", value.body); return body[value.field]; }
  if (value.sensor) { const sensor = Object.hasOwn(world.sensors, value.sensor) ? world.sensors[value.sensor] : null; if (!sensor) throw new PhysError("Unknown sensor", value.sensor); return sensor.output; }
  const args = value.args.map(arg => evaluate(arg, ports, world));
  switch (value.op) {
    case "all": return args.every(Boolean);
    case "any": return args.some(Boolean);
    case "not": return !args[0];
    case "eq": return args[0] === args[1];
    case "ne": return args[0] !== args[1];
    case "lt": return args[0] < args[1];
    case "le": return args[0] <= args[1];
    case "gt": return args[0] > args[1];
    case "ge": return args[0] >= args[1];
    default: throw new PhysError("Unknown condition operation");
  }
}
