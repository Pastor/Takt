// SVG primitives stay sharp at the same viewport used by the existing player.
import { PhysError, PhysPorts, evaluate, scalar } from "./values.js";

const WIDTH = 1008, HEIGHT = 713, MARGIN = 24;
const NS = "http://www.w3.org/2000/svg";
function element(name, attributes = {}) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}
function globalPose(id, definitions, poses, cache) {
  if (cache.has(id)) return cache.get(id);
  const definition = definitions.get(id), own = poses[id];
  if (!definition || !own) throw new PhysError("Body pose is absent", id);
  let result = own;
  if (definition.parent) {
    const parent = globalPose(definition.parent, definitions, poses, cache), angle = parent.angle * Math.PI / 180;
    result = { x: parent.x + own.x * Math.cos(angle) - own.y * Math.sin(angle), y: parent.y + own.x * Math.sin(angle) + own.y * Math.cos(angle), angle: parent.angle + own.angle };
  }
  cache.set(id, result); return result;
}

export class PhysRenderer {
  constructor(root, plan, fields) {
    this.root = root; this.plan = plan; this.fields = fields;
    this.scale = Math.min((WIDTH - 2 * MARGIN) / plan.space.width, (HEIGHT - 2 * MARGIN) / plan.space.height);
    this.origin = { x: (WIDTH - plan.space.width * this.scale) / 2, y: (HEIGHT - plan.space.height * this.scale) / 2 };
    this.svg = element("svg", { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: "img", "aria-label": plan.name, class: "phys-canvas" });
    root.replaceChildren(this.svg);
  }
  shape(shape, pose, className) {
    const x = this.origin.x + pose.x * this.scale, y = HEIGHT - this.origin.y - pose.y * this.scale;
    const group = element("g", { transform: `translate(${x} ${y}) rotate(${-pose.angle})`, class: className });
    let node;
    if (shape.kind === "rect") node = element("rect", { x: -shape.width * this.scale / 2, y: -shape.height * this.scale / 2, width: shape.width * this.scale, height: shape.height * this.scale });
    else if (shape.kind === "circle") node = element("circle", { r: shape.radius * this.scale });
    else { node = element("text", { "text-anchor": "middle", "dominant-baseline": "middle" }); node.textContent = shape.text; }
    if (shape.fill) node.style.setProperty("--phys-fill", shape.fill);
    if (shape.stroke) node.style.setProperty("--phys-stroke", shape.stroke);
    group.append(node); return group;
  }
  draw(frame) {
    const ports = new PhysPorts(this.fields, {}); ports.values = new Map(Object.entries(frame.ports));
    const cache = new Map(), definitions = new Map(this.plan.bodies.map(body => [body.id, body]));
    const fragment = document.createDocumentFragment();
    const active = id => frame.world.bodies[id]?.active !== false && (!definitions.get(id)?.parent || active(definitions.get(id).parent));
    const drawNode = node => {
      if (node.parent && !active(node.parent)) return;
      if (node.visible !== undefined && !evaluate(node.visible, ports, frame.world)) return;
      const parent = node.parent ? globalPose(node.parent, definitions, frame.world.bodies, cache) : { x: 0, y: 0, angle: 0 };
      const repeat = node.repeat, count = repeat ? scalar(repeat.count, node.id, ports) : 1;
      if (!Number.isInteger(count) || count < 0 || count > (repeat?.limit ?? 1)) throw new PhysError("Repeat count outside the declared limit", node.id);
      for (let index = 0; index < count; index++) {
        const local = { x: (node.pose.x ?? 0) + (index % (repeat?.columns ?? 1)) * (repeat?.dx ?? 0), y: (node.pose.y ?? 0) + Math.floor(index / (repeat?.columns ?? 1)) * (repeat?.dy ?? 0), angle: node.pose.angle ?? 0 };
        const angle = parent.angle * Math.PI / 180;
        fragment.append(this.shape(node.shape, { x: parent.x + local.x * Math.cos(angle) - local.y * Math.sin(angle), y: parent.y + local.x * Math.sin(angle) + local.y * Math.cos(angle), angle: parent.angle + local.angle }, "phys-node"));
      }
    };
    for (const node of this.plan.nodes.filter(item => !item.parent)) drawNode(node);
    const depth = body => body.parent ? depth(definitions.get(body.parent)) + 1 : 0;
    for (const body of [...this.plan.bodies].sort((left, right) => depth(left) - depth(right))) {
      if (!active(body.id)) continue;
      const fault = this.plan.drives.some(drive => drive.body === body.id && frame.world.faults.some(item => item.target === drive.id));
      const node = this.shape(body.shape, globalPose(body.id, definitions, frame.world.bodies, cache), fault ? "phys-body phys-fault" : "phys-body");
      const title = element("title"); title.textContent = body.name ?? body.id; node.append(title); fragment.append(node);
    }
    for (const node of this.plan.nodes.filter(item => item.parent)) drawNode(node);
    this.svg.replaceChildren(fragment);
  }
}
