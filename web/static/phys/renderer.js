// Physical poses and presentation coordinates meet only at this SVG boundary.
import { PhysError, PhysPorts, evaluate, scalar } from './values.js';
import { presentationTemplates, observationSymbols } from './observations.js';
import { renderTemplate } from './templates.js';
import { drawingColor } from './presentation.js';

const WIDTH = 1008, HEIGHT = 713, MARGIN = 24;
const NS = 'http://www.w3.org/2000/svg';
let rendererNumber = 0;
function element(name, attributes = {}) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}
function globalPose(id, definitions, poses, cache) {
  if (cache.has(id)) return cache.get(id);
  const definition = definitions.get(id), own = poses[id];
  if (!definition || !own) throw new PhysError('Body pose is absent', id);
  const drawing = definition.drawing;
  const local = drawing ? { ...own, x: own.x * (drawing.scale?.x ?? 1) + (drawing.offset?.x ?? 0), y: own.y * (drawing.scale?.y ?? 1) + (drawing.offset?.y ?? 0) } : own;
  let result = local;
  if (definition.parent) {
    const parent = globalPose(definition.parent, definitions, poses, cache), angle = parent.angle * Math.PI / 180;
    result = { x: parent.x + local.x * Math.cos(angle) - local.y * Math.sin(angle), y: parent.y + local.x * Math.sin(angle) + local.y * Math.cos(angle), angle: parent.angle + local.angle };
  }
  cache.set(id, result); return result;
}
export class PhysRenderer {
  constructor(root, plan, fields) {
    this.root = root; this.plan = plan; this.fields = fields; this.prefix = 'phys-' + (++rendererNumber) + '-'; this.centerGeneration = 0;
    this.scale = Math.min((WIDTH - 2 * MARGIN) / plan.space.width, (HEIGHT - 2 * MARGIN) / plan.space.height);
    this.origin = { x: (WIDTH - plan.space.width * this.scale) / 2, y: (HEIGHT - plan.space.height * this.scale) / 2 };
    if (plan.presentation?.camera) {
      this.scale = plan.presentation.camera.scale;
      this.origin = { x: plan.presentation.camera.origin.x, y: HEIGHT - plan.presentation.camera.origin.y };
    }
    this.templates = presentationTemplates(plan);
    this.svg = element('svg', { viewBox: '0 0 ' + WIDTH + ' ' + HEIGHT, role: 'img', 'aria-label': plan.name, class: 'phys-canvas' });
    if (plan.presentation?.background) this.svg.style.setProperty('--phys-background', plan.presentation.background);
    if (plan.presentation?.ink) this.svg.style.setProperty('--phys-ink', plan.presentation.ink);
    root.replaceChildren(this.svg);
  }
  position(pose, screen = false) {
    return screen ? { x: pose.x, y: pose.y, angle: pose.angle } : { x: this.origin.x + pose.x * this.scale, y: HEIGHT - this.origin.y - pose.y * this.scale, angle: -pose.angle };
  }
  shape(item, pose, className, symbols, ports) {
    const shape = item.drawing?.shape ?? item.shape, point = this.position(pose, item.screen), scale = item.screen ? 1 : this.scale;
    const group = element('g', { transform: 'translate(' + point.x + ' ' + point.y + ') rotate(' + point.angle + ')', class: className, 'data-id': item.id });
    let node;
    if (shape.kind === 'rect') node = element('rect', { x: -shape.width * scale / 2, y: -shape.height * scale / 2, width: shape.width * scale, height: shape.height * scale });
    else if (shape.kind === 'circle') node = element('circle', { r: shape.radius * scale });
    else if (shape.kind === 'arrow') {
      const w = shape.width * scale, h = shape.height * scale, half = w / 10, head = Math.min(w / 2, h / 2);
      const points = [[-half, h / 2], [half, h / 2], [half, -h / 2 + head], [w / 2, -h / 2 + head], [0, -h / 2], [-w / 2, -h / 2 + head], [-half, -h / 2 + head]];
      node = element('polygon', { points: points.map(point => point.join(',')).join(' '), transform: 'rotate(' + ({ up: 0, right: 90, down: 180, left: 270 })[shape.direction] + ')' });
    }
    else if (shape.kind === 'line') node = element('line', Object.fromEntries(['x1', 'y1', 'x2', 'y2'].map(key => [key, scalar(shape[key] ?? 0, item.id, ports) * scale * (key.startsWith('y') && !item.screen ? -1 : 1)])));
    else {
      node = element('text', { 'text-anchor': shape.align ?? 'middle', 'dominant-baseline': shape.baseline ?? 'middle', class: 'phys-text-' + (shape.font ?? 'body') });
      node.textContent = renderTemplate(this.templates.get(item.id), symbols, this.plan.presentation?.formats);
    }
    if (shape.fill) node.style.setProperty('--phys-fill', drawingColor(shape.fill, ports));
    if (shape.stroke) node.style.setProperty('--phys-stroke', drawingColor(shape.stroke, ports));
    if (shape.strokeWidth !== undefined) node.style.strokeWidth = String(shape.strokeWidth);
    group.append(node);
    if (shape.kind !== 'text' && shape.text !== undefined) {
      const label = element('text', { 'text-anchor': 'start', 'dominant-baseline': 'alphabetic', 'data-phys-centered': '', class: 'phys-text-' + (shape.font ?? 'body') });
      label.textContent = renderTemplate(this.templates.get(item.id), symbols, this.plan.presentation?.formats); group.append(label);
    }
    if (item.description !== undefined) {
      const description = renderTemplate(this.templates.get(item.id + ':description'), symbols, this.plan.presentation?.formats);
      group.setAttribute('role', 'img'); group.setAttribute('aria-label', description);
      const title = element('title'); title.textContent = description; group.append(title);
    }
    if (!item.clip) return group;
    const wrapper = element('g', { 'clip-path': 'url(#' + this.prefix + item.clip + ')' });
    wrapper.append(group); return wrapper;
  }
  draw(frame) {
    const ports = new PhysPorts(this.fields, {}); ports.values = new Map(Object.entries(frame.ports));
    const symbols = observationSymbols(frame.observations);
    const cache = new Map(), definitions = new Map(this.plan.bodies.map(body => [body.id, body]));
    const fragment = document.createDocumentFragment(), defs = element('defs'), drawings = [];
    const active = id => frame.world.bodies[id]?.active !== false && (!definitions.get(id)?.parent || active(definitions.get(id).parent));
    const poseOf = id => globalPose(id, definitions, frame.world.bodies, cache);
    const clipDefinitions = new Map((this.plan.presentation?.clips ?? []).map(clip => [clip.id, clip]));
    for (const id of new Set([...this.plan.bodies, ...this.plan.nodes].map(item => item.clip).filter(Boolean))) {
      const clip = element('clipPath', { id: this.prefix + id, clipPathUnits: 'userSpaceOnUse' });
      const description = clipDefinitions.get(id), parent = description?.parent;
      if ((description && (!parent || active(parent))) || (!description && active(id))) {
        const definition = description ?? definitions.get(id);
        const geometry = definition.drawing?.shape ?? definition.shape;
        let pose;
        if (description) {
          const base = parent ? poseOf(parent) : { x: 0, y: 0, angle: 0 }, local = description.pose, angle = base.angle * Math.PI / 180;
          pose = { x: base.x + (local.x ?? 0) * Math.cos(angle) - (local.y ?? 0) * Math.sin(angle), y: base.y + (local.x ?? 0) * Math.sin(angle) + (local.y ?? 0) * Math.cos(angle), angle: base.angle + (local.angle ?? 0) };
        } else pose = poseOf(id);
        const point = this.position(pose);
        const shape = geometry.kind === 'circle' ? element('circle', { cx: point.x, cy: point.y, r: geometry.radius * this.scale }) : element('rect', { x: point.x - geometry.width * this.scale / 2, y: point.y - geometry.height * this.scale / 2, width: geometry.width * this.scale, height: geometry.height * this.scale });
        shape.setAttribute('transform', 'rotate(' + point.angle + ' ' + point.x + ' ' + point.y + ')'); clip.append(shape);
      }
      defs.append(clip);
    }
    fragment.append(defs);
    const queue = (item, pose, className, layer, index) => {
      const node = this.shape(item, pose, className, symbols, ports);
      if (index !== undefined) node.setAttribute('data-index', String(index));
      drawings.push({ layer: item.layer ?? ((item.drawing?.shape ?? item.shape).kind === 'text' ? this.plan.presentation?.textLayer ?? layer : layer), order: drawings.length, node });
    };
    for (const node of this.plan.nodes) {
      if (node.parent && !active(node.parent)) continue;
      if (node.visible !== undefined && !evaluate(node.visible, ports, frame.world)) continue;
      const parent = node.parent ? poseOf(node.parent) : { x: 0, y: 0, angle: 0 };
      const repeat = node.repeat, count = repeat ? scalar(repeat.count, node.id, ports) : 1;
      if (!Number.isInteger(count) || count < 0 || count > (repeat?.limit ?? 1)) throw new PhysError('Repeat count outside the declared limit', node.id);
      const shown = Math.min(count, repeat?.maxVisible ?? count);
      for (let index = 0; index < shown; index++) {
        const local = { x: (node.pose.x ?? 0) + (index % (repeat?.columns ?? 1)) * (repeat?.dx ?? 0), y: (node.pose.y ?? 0) + Math.floor(index / (repeat?.columns ?? 1)) * (repeat?.dy ?? 0), angle: node.pose.angle ?? 0 };
        const angle = parent.angle * Math.PI / 180;
        queue(node, { x: parent.x + local.x * Math.cos(angle) - local.y * Math.sin(angle), y: parent.y + local.x * Math.sin(angle) + local.y * Math.cos(angle), angle: parent.angle + local.angle }, 'phys-node', node.parent ? 200 : 0, repeat ? index : undefined);
      }
    }
    const depth = body => body.parent ? depth(definitions.get(body.parent)) + 1 : 0;
    for (const body of this.plan.bodies) {
      if (!active(body.id)) continue;
      const fault = this.plan.drives.some(drive => drive.body === body.id && frame.world.faults.some(item => item.target === drive.id));
      queue(body, poseOf(body.id), fault ? 'phys-body phys-fault' : 'phys-body', 100 + depth(body));
      const title = element('title'); title.textContent = body.name ?? body.id; drawings.at(-1).node.append(title);
    }
    for (const drawing of drawings.sort((a, b) => a.layer - b.layer || a.order - b.order)) fragment.append(drawing.node);
    this.svg.replaceChildren(fragment);
    const generation = ++this.centerGeneration;
    this.centerLabels();
    document.fonts?.ready.then(() => { if (generation === this.centerGeneration && this.svg.isConnected) this.centerLabels(); });
  }
  centerLabels() {
    if (!this.svg.isConnected) return;
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return;
    context.textAlign = 'left'; context.textBaseline = 'alphabetic';
    for (const text of this.svg.querySelectorAll('text[data-phys-centered]')) {
      const style = getComputedStyle(text);
      context.font = [style.fontStyle, style.fontVariant, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
      const box = context.measureText(text.textContent);
      if (!(box.actualBoundingBoxLeft + box.actualBoundingBoxRight > 0)) continue;
      const x = (box.actualBoundingBoxLeft - box.actualBoundingBoxRight) / 2;
      const y = (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
      text.setAttribute('x', String(Math.round(x * 1e6) / 1e6));
      text.setAttribute('y', String(Math.round(y * 1e6) / 1e6));
    }
  }
}
