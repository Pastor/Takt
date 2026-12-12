// The physical description is data, with bounded geometry and no executable code.
import { PhysError, binding, inputBinding, inputPort, clone, fileName, identifier, keys, list, number, validateExpression } from "./values.js";

export const PHYS_LIMITS = Object.freeze({ bytes: 65536, bodies: 256, nodes: 1024, drives: 256, sensors: 256, events: 4096, steps: 100000, historyBytes: 128 * 1024 * 1024 });
const AXES = ["x", "y", "angle"];
const FAULTS = ["jam", "power_loss", "speed_factor", "stuck", "delay"];

function text(value, path, max = 128) {
  if (typeof value !== "string" || value.length > max) throw new PhysError("Invalid text", path);
}
function scalarOrBinding(value, path) {
  if (typeof value === "number") number(value, path);
  else binding(value, path);
}
function pose(value, path) {
  keys(value, AXES, path);
  for (const axis of AXES) if (value[axis] !== undefined) number(value[axis], `${path}.${axis}`);
}
function shape(value, path) {
  keys(value, ["kind", "width", "height", "radius", "text", "fill", "stroke"], path);
  if (!["rect", "circle", "text"].includes(value.kind)) throw new PhysError("Unsupported shape", path);
  if (value.kind === "rect") { number(value.width, path, 0.000001, 1e6); number(value.height, path, 0.000001, 1e6); }
  if (value.kind === "circle") number(value.radius, path, 0.000001, 1e6);
  if (value.kind === "text") text(value.text, path);
  for (const color of [value.fill, value.stroke]) if (color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new PhysError("Expected an RGB colour", path);
}
function unique(items, path) {
  const found = new Set();
  for (const item of items) { identifier(item.id, `${path}.id`); if (found.has(item.id)) throw new PhysError("Duplicate identifier", `${path}.${item.id}`); found.add(item.id); }
  return found;
}
function inputName(value, path) {
  const ref = inputBinding(value); binding(ref, path);
  if (ref.scale !== undefined || ref.offset !== undefined) throw new PhysError("Feedback binding cannot scale a value", path);
}

export function readPhys(textBody) {
  if (typeof textBody !== "string" || new TextEncoder().encode(textBody).length > PHYS_LIMITS.bytes) throw new PhysError("Physical description size limit");
  const plan = clone(JSON.parse(textBody));
  keys(plan, ["format", "version", "name", "model", "scenarios", "space", "bodies", "nodes", "drives", "sensors", "telemetry", "steps", "frequency", "modelTime"], "phys");
  if (plan.format !== "takt-phys" || plan.version !== 1) throw new PhysError("Unsupported physical description version");
  if (plan.modelTime !== undefined) { keys(plan.modelTime, ["source", "unit"], "phys.modelTime"); binding(plan.modelTime.source, "phys.modelTime.source"); text(plan.modelTime.unit, "phys.modelTime.unit", 16); }
  text(plan.name, "phys.name"); fileName(plan.model, ".takt", "phys.model");
  keys(plan.space, ["width", "height", "unit"], "phys.space");
  number(plan.space.width, "phys.space.width", 0.001, 1e6); number(plan.space.height, "phys.space.height", 0.001, 1e6);
  text(plan.space.unit, "phys.space.unit", 16);
  plan.steps ??= 10000; number(plan.steps, "phys.steps", 1, PHYS_LIMITS.steps);
  plan.frequency ??= 20; number(plan.frequency, "phys.frequency", 1, 10000);
  if (!Number.isInteger(plan.steps) || !Number.isInteger(plan.frequency)) throw new PhysError("Steps and frequency must be integers");
  list(plan.scenarios, "phys.scenarios", 256, 1).forEach((item, index) => { keys(item, ["name", "file"], `phys.scenarios[${index}]`); text(item.name, "scenario.name"); fileName(item.file, ".json", "scenario.file"); });
  plan.bodies ??= []; plan.nodes ??= []; plan.drives ??= []; plan.sensors ??= []; plan.telemetry ??= [];
  const bodies = unique(list(plan.bodies, "phys.bodies", PHYS_LIMITS.bodies), "bodies");
  const nodes = unique(list(plan.nodes, "phys.nodes", PHYS_LIMITS.nodes), "nodes");
  for (const id of nodes) if (bodies.has(id)) throw new PhysError("Body and node identifiers overlap", id);
  for (const body of plan.bodies) {
    keys(body, ["id", "name", "parent", "initial", "active", "observe", "shape"], `body.${body.id}`);
    if (body.name !== undefined) text(body.name, "body.name");
    if (body.active !== undefined && typeof body.active !== "boolean") throw new PhysError("Body activity must be boolean", body.id);
    body.initial ??= {}; pose(body.initial, `body.${body.id}.initial`); shape(body.shape, `body.${body.id}.shape`);
    if (body.parent !== undefined && !bodies.has(body.parent)) throw new PhysError("Unknown parent body", body.id);
    if (body.observe) { keys(body.observe, AXES, `body.${body.id}.observe`); for (const [axis, value] of Object.entries(body.observe)) binding(value, `body.${body.id}.observe.${axis}`); }
    const chain = new Set([body.id]); let parent = body.parent;
    while (parent) { if (chain.has(parent)) throw new PhysError("Cyclic body parents", body.id); chain.add(parent); parent = plan.bodies.find(item => item.id === parent)?.parent; }
  }
  for (const node of plan.nodes) {
    keys(node, ["id", "parent", "pose", "shape", "repeat", "visible"], `node.${node.id}`);
    node.pose ??= {}; pose(node.pose, `node.${node.id}.pose`); shape(node.shape, `node.${node.id}.shape`);
    if (node.parent && !bodies.has(node.parent)) throw new PhysError("Unknown parent body", node.id);
    if (node.visible !== undefined) validateExpression(node.visible, `node.${node.id}.visible`);
    if (node.repeat) {
      keys(node.repeat, ["count", "limit", "columns", "dx", "dy"], `node.${node.id}.repeat`);
      scalarOrBinding(node.repeat.count, "repeat.count"); number(node.repeat.limit, "repeat.limit", 1, 4096);
      node.repeat.columns ??= node.repeat.limit; number(node.repeat.columns, "repeat.columns", 1, 4096);
      number(node.repeat.dx ?? 0, "repeat.dx"); number(node.repeat.dy ?? 0, "repeat.dy");
      if (!Number.isInteger(node.repeat.limit) || !Number.isInteger(node.repeat.columns)) throw new PhysError("Repeat sizes must be integers", node.id);
    }
  }
  if (plan.nodes.reduce((sum, node) => sum + (node.repeat?.limit ?? 1), plan.bodies.length) > 8192) throw new PhysError("Rendered node limit");
  unique(list(plan.drives, "phys.drives", PHYS_LIMITS.drives), "drives");
  const driven = new Set();
  for (const drive of plan.drives) {
    keys(drive, ["id", "name", "body", "axis", "command", "positive", "negative", "speed", "min", "max", "runningInput", "directionInput", "faultInputs"], `drive.${drive.id}`);
    if (drive.name !== undefined) text(drive.name, "drive.name");
    if (!bodies.has(drive.body) || !AXES.includes(drive.axis)) throw new PhysError("Unknown drive body or axis", drive.id);
    if (plan.bodies.find(body => body.id === drive.body)?.observe) throw new PhysError("A body cannot be observed and integrated", drive.id);
    const address = `${drive.body}.${drive.axis}`;
    if (driven.has(address)) throw new PhysError("Two drives own one coordinate", drive.id); driven.add(address);
    binding(drive.command, `drive.${drive.id}.command`);
    number(drive.positive, "drive.positive"); number(drive.negative, "drive.negative");
    if (drive.positive === drive.negative || drive.positive === 0 || drive.negative === 0) throw new PhysError("Drive directions must differ", drive.id);
    number(drive.speed, "drive.speed", 0, 1e6); number(drive.min, "drive.min"); number(drive.max, "drive.max");
    const initial = plan.bodies.find(body => body.id === drive.body).initial[drive.axis] ?? 0;
    if (initial < drive.min || initial > drive.max) throw new PhysError("Initial coordinate outside the drive travel", drive.id);
    if (drive.min >= drive.max) throw new PhysError("Drive travel limits are reversed", drive.id);
    for (const name of [drive.runningInput, drive.directionInput]) if (name !== undefined) inputName(name, drive.id);
    if (drive.faultInputs) { keys(drive.faultInputs, ["jam", "power_loss", "speed_factor"], drive.id); for (const name of Object.values(drive.faultInputs)) inputName(name, drive.id); }
  }
  const sensorIds = unique(list(plan.sensors, "phys.sensors", PHYS_LIMITS.sensors), "sensors");
  for (const drive of plan.drives) if (sensorIds.has(drive.id)) throw new PhysError("Device identifiers overlap", drive.id);
  for (const sensor of plan.sensors) {
    keys(sensor, ["id", "name", "body", "axis", "min", "max", "mode", "input", "delay"], `sensor.${sensor.id}`);
    if (sensor.name !== undefined) text(sensor.name, "sensor.name");
    if (!bodies.has(sensor.body) || !AXES.includes(sensor.axis)) throw new PhysError("Unknown sensor body or axis", sensor.id);
    if (plan.bodies.find(body => body.id === sensor.body)?.observe) throw new PhysError("Physical feedback cannot be derived from an observed body", sensor.id);
    number(sensor.min, "sensor.min"); number(sensor.max, "sensor.max");
    if (sensor.min > sensor.max) throw new PhysError("Sensor zone limits are reversed", sensor.id);
    if (!["level", "pulse"].includes(sensor.mode)) throw new PhysError("Unknown sensor mode", sensor.id);
    inputName(sensor.input, "sensor.input"); number(sensor.delay ?? 0, "sensor.delay", 0, 1e6);
  }
  const owners = [];
  const own = input => {
    const ref = inputBinding(input), path = ref.index ?? [];
    for (const previous of owners) {
      if (previous.port !== ref.port) continue;
      const other = previous.index ?? [], shared = Math.min(path.length, other.length);
      if (path.slice(0, shared).some((index, position) => index !== other[position])) continue;
      if (path.length !== other.length || ref.bit === undefined || previous.bit === undefined || ref.bit === previous.bit) throw new PhysError("Two devices own overlapping input cells", inputPort(input));
    }
    owners.push(ref);
  };
  for (const sensor of plan.sensors) own(sensor.input);
  for (const drive of plan.drives) for (const input of [drive.runningInput, drive.directionInput, ...Object.values(drive.faultInputs ?? {})].filter(Boolean)) own(input);
  list(plan.telemetry, "phys.telemetry", 256).forEach(item => {
    keys(item, ["body", "field", "input", "scale", "offset", "round"], "telemetry");
    if (!bodies.has(item.body) || !AXES.includes(item.field)) throw new PhysError("Unknown telemetry coordinate");
    inputName(item.input, "telemetry.input"); number(item.scale ?? 1, "telemetry.scale"); number(item.offset ?? 0, "telemetry.offset");
    if (![undefined, "nearest", "floor"].includes(item.round)) throw new PhysError("Unknown rounding policy");
    own(item.input);
  });
  if (plan.modelTime && plan.drives.length) throw new PhysError("A separate model clock is only supported for observed scenes");
  return plan;
}

export function validateFault(value, path) {
  keys(value, ["id", "target", "type", "value", "clear"], path);
  identifier(value.id, `${path}.id`);
  if (value.clear !== undefined && value.clear !== true) throw new PhysError("Clear must be true", path);
  if (value.clear === true) { if (Object.keys(value).some(key => !["id", "clear"].includes(key))) throw new PhysError("Clear names one fault only", path); return; }
  identifier(value.target, `${path}.target`);
  if (!FAULTS.includes(value.type)) throw new PhysError("Unknown equipment fault", path);
  if (value.type === "speed_factor") number(value.value, path, 0, 1);
  else if (value.type === "delay") number(value.value, path, 0, 1e6);
  else if (value.type === "stuck" && typeof value.value !== "boolean") throw new PhysError("A stuck sensor needs a boolean value", path);
  else if (["jam", "power_loss"].includes(value.type) && value.value !== undefined) throw new PhysError("This fault does not take a value", path);
}

/** Only predeclared bodies may be renewed; scripts cannot allocate an unbounded world. */
export function validateBodyAction(value, path) {
  keys(value, ["id", "action", "pose"], path); identifier(value.id, path);
  if (!["appear", "remove", "reset"].includes(value.action)) throw new PhysError("Unknown body action", path);
  if (value.pose !== undefined) { if (value.action === "remove") throw new PhysError("Removal cannot change coordinates", path); pose(value.pose, path); }
}
