// Presentation can read typed model cells, but never turns them into writable ports.
import { PhysError } from './values.js';
import { compileTemplate, templateSymbols, validateTemplate } from './templates.js';

export function presentationTemplates(plan) {
  const result = new Map();
  for (const item of [...plan.bodies, ...plan.nodes]) { const shape = item.drawing?.shape ?? item.shape; if (shape.text !== undefined) result.set(item.id, compileTemplate(shape.text)); if (item.description !== undefined) result.set(item.id + ':description', compileTemplate(item.description)); }
  return result;
}

function scalar(field, observation) {
  const source = observation?.value;
  if (typeof source !== 'string') throw new PhysError('Typed observation is absent');
  if (field.kind === 'bool' || field.type === 'bool') {
    if (!['true', 'false'].includes(source)) throw new PhysError('Invalid boolean observation');
    return source === 'true';
  }
  if (/^-?\d+$/.test(source)) {
    const value = BigInt(source), safe = BigInt(Number.MAX_SAFE_INTEGER);
    return value >= -safe && value <= safe ? Number(value) : value;
  }
  // Duration observations use canonical nanoseconds, never a localized caption.
  if (field.kind === 'duration' && /^-?\d+ ns$/.test(source)) {
    const value = BigInt(source.slice(0, -3)), safe = BigInt(Number.MAX_SAFE_INTEGER);
    return value >= -safe && value <= safe ? Number(value) : value;
  }
  if (['integer', 'bit', 'enum'].includes(field.kind)) throw new PhysError('Invalid integer observation');
  const value = Number(source);
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) throw new PhysError('Observation cannot be represented exactly');
  return value;
}

function packedWord(source, width) {
  if (typeof source !== 'string' || source.length > 20 || !/^(?:0|[1-9]\d*)$/.test(source)) throw new PhysError('Invalid packed array integer');
  const value = BigInt(source);
  if (value >= (1n << BigInt(width))) throw new PhysError('Packed array exceeds its declared width');
  return value;
}

// The reference stores bit/bool vectors as one integer or 64-bit words. Their
// typed logical elements remain distinct from numeric arrays and structures.
function packedArray(field, observation, depth, budget) {
  const size = field.array_len, kind = field.children[0]?.kind;
  if (!size || field.kind !== 'composite' || !['bool', 'bit'].includes(kind)
      || !field.children.every(child => child.kind === kind && child.type === kind && child.array_len === undefined && !child.children?.length)) return null;
  const members = observation?.members;
  if (members !== undefined && !Array.isArray(members)) throw new PhysError('Invalid packed array members');
  // Older reference snapshots can carry the actual logical elements instead.
  if (members?.length === size && members.every((member, index) => member.name === '[' + index + ']'
      && !member.members?.length && (kind === 'bool' ? ['true', 'false'] : ['0', '1']).includes(member.value))) return null;
  let words;
  if (size <= 64) {
    if (members?.length) throw new PhysError('Unexpected packed scalar members');
    words = [packedWord(observation?.value, size)];
  } else {
    const count = Math.ceil(size / 64);
    if (members?.length !== count) throw new PhysError('Packed array word count differs');
    words = Array.from({ length: count }, (_, index) => {
      const found = members.filter(member => member.name === '[' + index + ']');
      if (found.length !== 1 || found[0].members !== undefined) throw new PhysError('Invalid packed array word');
      return packedWord(found[0].value, Math.min(64, size - index * 64));
    });
  }
  return field.children.map((child, index) => {
    const bit = Number((words[Math.floor(index / 64)] >> BigInt(index % 64)) & 1n);
    return observationValue(child, { value: kind === 'bool' ? String(Boolean(bit)) : String(bit) }, depth + 1, budget);
  });
}

export function observationValue(field, observation, depth = 0, budget = { remaining: 8192 }) {
  if (--budget.remaining < 0 || depth > 8) throw new PhysError('Typed observation complexity limit');
  if (field.array_len !== undefined) {
    if (!Number.isInteger(field.array_len) || field.array_len < 0 || field.array_len > 4096 || field.children?.length !== field.array_len) throw new PhysError('Typed array observation shape differs');
    const packed = packedArray(field, observation, depth, budget);
    if (packed !== null) return packed;
    if (observation?.members?.length !== field.array_len) throw new PhysError('Typed array observation shape differs');
    return field.children.map((child, index) => {
      const member = observation.members.find(item => item.name === '[' + index + ']');
      return observationValue(child, member, depth + 1, budget);
    });
  }
  if (field.kind === 'composite' || field.children?.length || observation?.members?.length) throw new PhysError('A structure requires an explicit supported binding');
  return scalar(field, observation);
}
function cells(signals) {
  const unique = new Map();
  for (const signal of [...(signals.inputs ?? []), ...(signals.outputs ?? []), ...(signals.variables ?? [])]) {
    if (!signal.source_name || !signal.condition_field || !signal.observation) continue;
    if (!unique.has(signal.id)) unique.set(signal.id, signal);
  }
  return [...unique.values()];
}

export class PhysObservations {
  constructor(plan, signals) {
    this.templates = presentationTemplates(plan);
    this.formats = plan.presentation?.formats ?? {};
    this.roots = new Set([...this.templates.values()].flatMap(template => [...templateSymbols(template)]));
    if (this.roots.size > 256) throw new PhysError('Presentation symbol limit');
    this.capture(signals);
  }
  capture(signals) {
    const available = cells(signals), result = Object.create(null);
    for (const root of this.roots) {
      const exact = available.filter(signal => signal.source_name === root);
      const found = exact.length ? exact : root.includes('::') ? [] : available.filter(signal => signal.source_name.split('::').at(-1) === root);
      if (found.length !== 1) throw new PhysError(found.length ? 'Ambiguous presentation symbol' : 'Unknown presentation symbol', root);
      const signal = found[0];
      result[root] = { source: signal.source_name, field: signal.condition_field, observation: signal.observation };
      // Bind every template, even a currently invisible node.
      observationValue(signal.condition_field, signal.observation);
    }
    this.values = result;
    const fields = Object.fromEntries(Object.entries(result).map(([name, value]) => [name, value.field]));
    for (const template of this.templates.values()) validateTemplate(template, fields, this.formats);
    return result;
  }
  snapshot() { return structuredClone(this.values); }
}
export function observationSymbols(observations) {
  const result = Object.create(null);
  for (const [name, item] of Object.entries(observations ?? {})) result[name] = observationValue(item.field, item.observation);
  return result;
}
