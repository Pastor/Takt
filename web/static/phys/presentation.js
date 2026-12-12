// Additive, data-only presentation options; world coordinates retain their owner.
import { PhysError, keys, number, binding } from './values.js';
import { compileTemplate } from './templates.js';

const COLORS = /^(?:#[0-9a-fA-F]{6}|none)$/;
export function color(value, path) {
  if (value === undefined) return;
  if (typeof value === 'string') { if (!COLORS.test(value)) throw new PhysError('Expected an RGB colour or none', path); return; }
  keys(value, ['source', 'values'], path); binding(value.source, path + '.source');
  const values = value.values;
  if (!values || typeof values !== 'object' || Array.isArray(values) || Object.getPrototypeOf(values) !== Object.prototype) throw new PhysError('Invalid colour states', path);
  const entries = Object.entries(values);
  if (!entries.length || entries.length > 64 || entries.some(([key, item]) => !/^(?:-?\d+|true|false)$/.test(key) || typeof item !== 'string' || !COLORS.test(item))) throw new PhysError('Invalid colour states', path);
}
export function drawingColor(value, ports) {
  if (typeof value === 'string' || value === undefined) return value;
  const key = String(ports.read(value.source));
  if (!Object.hasOwn(value.values, key)) throw new PhysError('No colour for the observed state', value.source.port);
  return value.values[key];
}
export function bindDrawingColours(plan, ports) {
  for (const item of [...plan.bodies, ...plan.nodes]) {
    const shape = item.drawing?.shape ?? item.shape;
    for (const key of ['fill', 'stroke']) if (shape[key] !== undefined) drawingColor(shape[key], ports);
  }
}
export function validatePresentation(value) {
  if (value === undefined) return;
  keys(value, ['camera', 'background', 'ink', 'textLayer', 'formats', 'clips'], 'presentation'); color(value.background, 'presentation.background'); color(value.ink, 'presentation.ink');
  for (const key of ['background', 'ink']) if (value[key] !== undefined && typeof value[key] !== 'string') throw new PhysError('Scene colour must be a constant RGB value', key);
  if (value.textLayer !== undefined) { number(value.textLayer, 'presentation.textLayer', -1024, 1024); if (!Number.isInteger(value.textLayer)) throw new PhysError('Text layer must be an integer'); }
  if (value.camera) {
    keys(value.camera, ['scale', 'origin'], 'presentation.camera');
    number(value.camera.scale, 'camera.scale', 0.000001, 1e6);
    keys(value.camera.origin, ['x', 'y'], 'camera.origin');
    number(value.camera.origin.x, 'camera.origin.x', -1e6, 1e6); number(value.camera.origin.y, 'camera.origin.y', -1e6, 1e6);
  }
  if (value.formats !== undefined) {
    if (!value.formats || typeof value.formats !== 'object' || Array.isArray(value.formats) || Object.getPrototypeOf(value.formats) !== Object.prototype) throw new PhysError('Invalid presentation formats');
    const entries = Object.entries(value.formats);
    if (entries.length > 32) throw new PhysError('Presentation format limit');
    for (const [name, map] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name) || !map || Array.isArray(map) || typeof map !== 'object' || Object.getPrototypeOf(map) !== Object.prototype) throw new PhysError('Invalid label format');
      const labels = Object.entries(map);
      if (labels.length > 128 || labels.some(([key, text]) => !/^(?:-?\d+|true|false)$/.test(key) || typeof text !== 'string' || text.length > 128)) throw new PhysError('Invalid label values');
    }
  }
}
export function validateDrawing(item, bodies, path) {
  if (item.drawing !== undefined) {
    keys(item.drawing, ['scale', 'offset', 'shape'], path + '.drawing');
    for (const property of ['scale', 'offset']) if (item.drawing[property] !== undefined) {
      keys(item.drawing[property], ['x', 'y'], path + '.drawing.' + property);
      for (const axis of ['x', 'y']) if (item.drawing[property][axis] !== undefined) {
        const value = item.drawing[property][axis], field = path + '.drawing.' + property + '.' + axis;
        number(value, field, -1e6, 1e6);
        if (property === 'scale' && Math.abs(value) < 0.000001) throw new PhysError('Drawing scale magnitude is too small', field);
      }
    }
  }
  if (item.layer !== undefined) { number(item.layer, path + '.layer', -1024, 1024); if (!Number.isInteger(item.layer)) throw new PhysError('Drawing layer must be an integer', path); }
  if (item.screen !== undefined && typeof item.screen !== 'boolean') throw new PhysError('Screen space must be boolean', path);
  if (item.screen && item.parent) throw new PhysError('Screen-space nodes cannot have a physical parent', path);
  if (item.clip !== undefined && !bodies.has(item.clip)) throw new PhysError('Unknown clipping body', path);
}
export function validateText(shape, path) {
  compileTemplate(shape.text);
  if (shape.font !== undefined && !['small', 'body', 'title', 'metric'].includes(shape.font)) throw new PhysError('Unknown presentation text role', path);
  if (shape.baseline !== undefined && !['middle', 'alphabetic'].includes(shape.baseline)) throw new PhysError('Unknown text baseline', path);
  if (shape.align !== undefined && !['start', 'middle', 'end'].includes(shape.align)) throw new PhysError('Unknown text alignment', path);
}
