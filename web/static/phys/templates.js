// A bounded arithmetic language for presentation text, never JavaScript.
import { PhysError } from './values.js';

export const TEMPLATE_LIMITS = Object.freeze({ source: 512, nodes: 128, depth: 16, operations: 1024, output: 128, integerBits: 256 });
const FUNCTIONS = new Set(['min', 'max', 'abs', 'round', 'floor', 'ceil', 'indexWhere', 'minWhere']);
const INTEGER_LIMIT = 1n << BigInt(TEMPLATE_LIMITS.integerBits);
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const fail = reason => { throw new PhysError('Text template: ' + reason); };
function checked(value) {
  if (typeof value === 'bigint') {
    if (value <= -INTEGER_LIMIT || value >= INTEGER_LIMIT) fail('integer range exceeded');
    return value <= SAFE && value >= -SAFE ? Number(value) : value;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e100) fail('non-finite or out-of-range result');
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) fail('unsafe integer conversion');
  return value;
}
function numeric(value) {
  if (!['number', 'bigint'].includes(typeof value)) fail('expected a numeric scalar');
  return checked(value);
}
function real(value) {
  numeric(value);
  if (typeof value === 'bigint') fail('large integer would lose precision');
  return value;
}
function integer(value) {
  numeric(value);
  if (typeof value === 'number' && !Number.isInteger(value)) fail('expected an integer');
  return BigInt(value);
}

class Parser {
  constructor(source, budget) { this.source = source; this.at = 0; this.budget = budget; }
  space() { while (/\s/.test(this.source[this.at] ?? '') && this.at < this.source.length) this.at++; }
  take(token) { this.space(); if (!this.source.startsWith(token, this.at)) return false; this.at += token.length; return true; }
  node(kind, properties, depth) {
    if (++this.budget.nodes > TEMPLATE_LIMITS.nodes || depth > TEMPLATE_LIMITS.depth) fail('expression complexity limit');
    return { kind, ...properties };
  }
  parse() { const result = this.add(0); this.space(); if (this.at !== this.source.length) fail('unexpected token at ' + this.at); return result; }
  add(depth) {
    let value = this.multiply(depth);
    while (true) {
      if (this.take('+')) value = this.node('binary', { op: '+', left: value, right: this.multiply(depth) }, depth);
      else if (this.take('-')) value = this.node('binary', { op: '-', left: value, right: this.multiply(depth) }, depth);
      else return value;
    }
  }
  multiply(depth) {
    let value = this.unary(depth);
    while (true) {
      const op = this.take('*') ? '*' : this.take('/') ? '/' : this.take('%') ? '%' : null;
      if (!op) return value;
      value = this.node('binary', { op, left: value, right: this.unary(depth) }, depth);
    }
  }
  unary(depth) {
    if (depth > TEMPLATE_LIMITS.depth) fail('expression nesting limit');
    if (this.take('+')) return this.node('unary', { op: '+', value: this.unary(depth + 1) }, depth);
    if (this.take('-')) return this.node('unary', { op: '-', value: this.unary(depth + 1) }, depth);
    return this.primary(depth);
  }
  primary(depth) {
    if (depth > TEMPLATE_LIMITS.depth) fail('expression nesting limit');
    if (this.take('(')) { const value = this.add(depth + 1); if (!this.take(')')) fail('missing closing parenthesis'); return value; }
    this.space();
    const number = this.source.slice(this.at).match(/^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/);
    if (number) {
      this.at += number[0].length;
      const value = /^\d+$/.test(number[0]) ? checked(BigInt(number[0])) : checked(Number(number[0]));
      return this.node('literal', { value }, depth);
    }
    const name = this.source.slice(this.at).match(/^[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*/)?.[0];
    if (!name) fail('expected a number, symbol or parenthesis');
    this.at += name.length;
    if (name === 'true' || name === 'false') return this.node('literal', { value: name === 'true' }, depth);
    if (this.take('(')) {
      if (!FUNCTIONS.has(name)) fail('unknown function ' + name);
      const args = [];
      if (!this.take(')')) {
        do { if (args.length >= 16) fail('function argument limit'); args.push(this.add(depth + 1)); } while (this.take(','));
        if (!this.take(')')) fail('missing function parenthesis');
      }
      if (!args.length || (!['min', 'max', 'indexWhere', 'minWhere'].includes(name) && args.length !== 1) || (name === 'indexWhere' && ![2, 3, 4, 5, 6].includes(args.length)) || (name === 'minWhere' && ![3, 5].includes(args.length))) fail('wrong function arity');
      return this.node('call', { name, args }, depth);
    }
    let value = this.node('symbol', { name }, depth);
    while (this.take('[')) {
      const index = this.add(depth + 1); if (!this.take(']')) fail('missing array bracket');
      value = this.node('index', { value, index }, depth);
    }
    return value;
  }
}

function formatSpec(source) {
  if (!source) return { name: 'default' };
  if (['int', 'percent'].includes(source)) return { name: source };
  const fixed = source.match(/^fixed\(([0-6])\)$/);
  if (fixed) return { name: 'fixed', digits: Number(fixed[1]) };
  const label = source.match(/^label\(([A-Za-z][A-Za-z0-9_-]{0,63})\)$/);
  if (label) return { name: 'label', map: label[1] };
  fail('unknown format ' + source);
}

function validateDepth(node, depth = 0) {
  if (depth > TEMPLATE_LIMITS.depth) fail('expression nesting limit');
  if (node.kind === 'binary') { validateDepth(node.left, depth + 1); validateDepth(node.right, depth + 1); }
  if (node.kind === 'unary') validateDepth(node.value, depth + 1);
  if (node.kind === 'index') { validateDepth(node.value, depth + 1); validateDepth(node.index, depth + 1); }
  if (node.kind === 'call') node.args.forEach(arg => validateDepth(arg, depth + 1));
}

export function compileTemplate(source) {
  if (typeof source !== 'string' || source.length > TEMPLATE_LIMITS.source) fail('source length limit');
  const parts = [], budget = { nodes: 0 };
  let at = 0;
  while (at < source.length) {
    const start = source.indexOf('${', at);
    if (start < 0) { parts.push({ text: source.slice(at) }); break; }
    if (start > at) parts.push({ text: source.slice(at, start) });
    const end = source.indexOf('}', start + 2);
    if (end < 0) fail('missing closing brace');
    const body = source.slice(start + 2, end);
    // A single colon begins a format; paired colons belong to qualified names.
    let separator = -1;
    for (let index = 0; index < body.length; index++) if (body[index] === ':' && body[index - 1] !== ':' && body[index + 1] !== ':') { separator = index; break; }
    const expression = (separator < 0 ? body : body.slice(0, separator)).trim();
    const format = formatSpec(separator < 0 ? '' : body.slice(separator + 1).trim());
    const parsed = new Parser(expression, budget).parse(); validateDepth(parsed);
    parts.push({ expression: parsed, format });
    at = end + 1;
  }
  if (!parts.length) parts.push({ text: '' });
  return parts;
}

export function templateSymbols(template) {
  const result = new Set();
  const visit = node => {
    if (!node) return;
    if (node.kind === 'symbol') result.add(node.name);
    if (node.kind === 'binary') { visit(node.left); visit(node.right); }
    if (node.kind === 'unary') visit(node.value);
    if (node.kind === 'index') { visit(node.value); visit(node.index); }
    if (node.kind === 'call') node.args.forEach(visit);
  };
  template.forEach(part => visit(part.expression)); return result;
}

function binary(op, left, right) {
  numeric(left); numeric(right);
  if (op === '/' || op === '%') {
    if (right === 0 || right === 0n) fail('division by zero');
    if (op === '%') return typeof left === 'bigint' || typeof right === 'bigint' ? checked(integer(left) % integer(right)) : checked(left % right);
    if ((typeof left === 'bigint' || typeof right === 'bigint') && integer(left) % integer(right) === 0n) return checked(integer(left) / integer(right));
    return checked(real(left) / real(right));
  }
  if ((typeof left === 'bigint' || typeof right === 'bigint') || (Number.isInteger(left) && Number.isInteger(right))) {
    const a = integer(left), b = integer(right); return checked(op === '+' ? a + b : op === '-' ? a - b : a * b);
  }
  return checked(op === '+' ? left + right : op === '-' ? left - right : left * right);
}
function equal(left, right) {
  if (typeof left === 'boolean' || typeof right === 'boolean') return left === right;
  if ((typeof left === 'bigint' || typeof right === 'bigint') && Number.isInteger(typeof left === 'number' ? left : right)) return integer(left) === integer(right);
  return left === right;
}
function where(name, args, budget) {
  const values = name === 'minWhere' ? args.shift() : null;
  const keys = args[0], key = args[1];
  const hasOther = args.length >= 4, other = hasOther ? args[2] : null, otherKey = hasOther ? args[3] : null;
  const ordinal = name === 'indexWhere' ? (args.length === 3 ? args[2] : args[4] ?? 0) : 0;
  const order = name === 'indexWhere' ? args[5] : null;
  if (!Array.isArray(keys) || keys.length > 4096 || [other, values, order].filter(Boolean).some(array => !Array.isArray(array) || array.length !== keys.length)) fail('where arrays must have the same bounded length');
  if (typeof ordinal !== 'number' || !Number.isInteger(ordinal) || ordinal < 0 || ordinal > 4095) fail('invalid selection ordinal');
  const found = [];
  for (let index = 0; index < keys.length; index++) {
    if (--budget.remaining < 0) fail('evaluation budget exceeded');
    if (!['number', 'bigint', 'boolean'].includes(typeof keys[index]) || (other && !['number', 'bigint', 'boolean'].includes(typeof other[index]))) fail('where selectors must be scalar');
    if ((typeof keys[index] === 'boolean') !== (typeof key === 'boolean') || (other && (typeof other[index] === 'boolean') !== (typeof otherKey === 'boolean'))) fail('where selector type mismatch');
    if (values) numeric(values[index]);
    if (order) numeric(order[index]);
    if (equal(keys[index], key) && (!other || equal(other[index], otherKey))) found.push(index);
  }
  if (name === 'minWhere') {
    if (!found.length) fail('minWhere has no matching element');
    return found.map(index => values[index]).reduce((a, b) => a < b ? a : b);
  }
  if (order) {
    // Stable ties use the original index; a real order key, never an assumed FIFO.
    if ((budget.remaining -= found.length * Math.ceil(Math.log2(found.length + 1))) < 0) fail('evaluation budget exceeded');
    found.sort((a, b) => order[a] < order[b] ? -1 : order[a] > order[b] ? 1 : a - b);
  }
  return found[ordinal] ?? -1;
}
function evaluate(node, symbols, budget) {
  if (--budget.remaining < 0) fail('evaluation budget exceeded');
  switch (node.kind) {
    case 'literal': return node.value;
    case 'symbol': {
      if (!Object.hasOwn(symbols, node.name)) fail('unknown model symbol ' + node.name);
      return symbols[node.name];
    }
    case 'index': {
      const value = evaluate(node.value, symbols, budget), index = evaluate(node.index, symbols, budget);
      if (!Array.isArray(value) || typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= value.length) fail('array index outside the typed value');
      return value[index];
    }
    case 'unary': { const value = numeric(evaluate(node.value, symbols, budget)); return node.op === '+' ? value : checked(typeof value === 'bigint' ? -value : -value); }
    case 'binary': return binary(node.op, evaluate(node.left, symbols, budget), evaluate(node.right, symbols, budget));
    case 'call': {
      if (['indexWhere', 'minWhere'].includes(node.name)) return where(node.name, node.args.map(arg => evaluate(arg, symbols, budget)), budget);
      const values = node.args.flatMap(arg => { const value = evaluate(arg, symbols, budget); return Array.isArray(value) ? value : [value]; });
      if (!values.length || values.length > 256) fail('function collection limit');
      budget.remaining -= values.length;
      if (budget.remaining < 0) fail('evaluation budget exceeded');
      values.forEach(numeric);
      if (node.name === 'min' || node.name === 'max') return values.reduce((a, b) => node.name === 'min' ? (a < b ? a : b) : (a > b ? a : b));
      if (values.length !== 1) fail('scalar function needs one scalar');
      const value = values[0];
      if (node.name === 'abs') return value < 0 ? checked(-value) : value;
      if (typeof value === 'bigint') return value;
      return checked(Math[node.name](value));
    }
    default: fail('invalid expression');
  }
}

export function renderTemplate(template, symbols, formats = {}) {
  const budget = { remaining: TEMPLATE_LIMITS.operations };
  let text = '';
  for (const part of template) {
    if (part.text !== undefined) text += part.text;
    else {
      const value = evaluate(part.expression, symbols, budget), format = part.format;
      if (Array.isArray(value)) fail('an array needs an index or aggregate function');
      if (format.name === 'label') {
        const map = formats[format.map];
        if (!map || !Object.hasOwn(map, String(value))) fail('unknown label value for ' + format.map);
        text += map[String(value)];
      } else if (format.name === 'default') text += String(value);
      else if (format.name === 'int') text += String(typeof value === 'bigint' ? value : checked(Math.trunc(real(value))));
      else if (format.name === 'fixed') text += typeof value === 'bigint' ? String(value) + (format.digits ? '.' + '0'.repeat(format.digits) : '') : real(value).toFixed(format.digits);
      else if (format.name === 'percent') text += checked(real(value) * 100).toFixed(1) + '%';
    }
    if (text.length > TEMPLATE_LIMITS.output) fail('output length limit');
  }
  return text;
}

function typeOf(field) {
  if (field.array_len !== undefined) return { kind: 'array', length: field.array_len, element: typeOf(field.children?.[0] ?? {}) };
  return { kind: field.kind === 'bool' || field.type === 'bool' ? 'boolean' : 'number' };
}
/** Bind all names/types/static indexes without evaluating hidden dynamic text. */
export function validateTemplate(template, fields, formats = {}) {
  const numericType = value => { if (value.kind !== 'number') fail('expected a numeric scalar'); };
  const infer = node => {
    switch (node.kind) {
      case 'literal': return { kind: typeof node.value === 'boolean' ? 'boolean' : 'number' };
      case 'symbol': {
        if (!Object.hasOwn(fields, node.name)) fail('unknown model symbol ' + node.name);
        return typeOf(fields[node.name]);
      }
      case 'index': {
        const value = infer(node.value); numericType(infer(node.index));
        if (value.kind !== 'array') fail('index needs an array');
        const symbols = templateSymbols([{ expression: node.index }]);
        if (!symbols.size) {
          const index = evaluate(node.index, {}, { remaining: TEMPLATE_LIMITS.operations });
          if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= value.length) fail('static array index outside the typed value');
        }
        return value.element;
      }
      case 'unary': numericType(infer(node.value)); return { kind: 'number' };
      case 'binary': numericType(infer(node.left)); numericType(infer(node.right)); return { kind: 'number' };
      case 'call': {
        const args = node.args.map(infer);
        if (node.name === 'indexWhere' || node.name === 'minWhere') {
          const offset = node.name === 'minWhere' ? 1 : 0, array = args[offset];
          if (array.kind !== 'array' || args[offset + 1].kind !== array.element.kind) fail('where selector type mismatch');
          if (offset && (args[0].kind !== 'array' || args[0].length !== array.length || args[0].element.kind !== 'number')) fail('minWhere needs a numeric array of matching length');
          if (args.length >= offset + 4 && (args[offset + 2].kind !== 'array' || args[offset + 2].length !== array.length || args[offset + 3].kind !== args[offset + 2].element.kind)) fail('where second selector mismatch');
          if (!offset && args.length === 3) numericType(args[2]);
          if (!offset && args.length >= 5) numericType(args[4]);
          if (!offset && args.length === 6 && (args[5].kind !== 'array' || args[5].length !== array.length || args[5].element.kind !== 'number')) fail('selection order must be a matching numeric array');
        } else {
          for (const arg of args) {
            if (['min', 'max'].includes(node.name) && arg.kind === 'array') numericType(arg.element);
            else numericType(arg);
          }
        }
        return { kind: 'number' };
      }
      default: fail('invalid expression');
    }
  };
  for (const part of template) if (part.expression) {
    const type = infer(part.expression);
    if (type.kind === 'array') fail('an array needs an index or aggregate function');
    if (part.format.name === 'label') { if (!Object.hasOwn(formats, part.format.map)) fail('unknown label format'); }
    else if (part.format.name !== 'default') numericType(type);
  }
}
