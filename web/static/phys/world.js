// Local coordinates belong either to the model or to one physical drive.
import { PhysError, clone, scalar, inputBinding } from "./values.js";
import { validateFault, validateBodyAction } from "./schema.js";

const EPSILON = 1e-10;
function inZone(value, sensor) { return value >= sensor.min - EPSILON && value <= sensor.max + EPSILON; }

/** Ordered entry/exit events, including a complete pass between two samples. */
export function crossings(from, to, sensor, start, duration) {
  if (Math.abs(to - from) <= EPSILON) return [];
  const first = (sensor.min - from) / (to - from);
  const second = (sensor.max - from) / (to - from);
  const enter = Math.min(first, second), leave = Math.max(first, second);
  const initiallyInside = inZone(from, sensor), finallyInside = inZone(to, sensor);
  const events = [];
  if (!initiallyInside && enter >= -EPSILON && enter <= 1 + EPSILON) events.push({ kind: "enter", time: start + Math.max(0, Math.min(1, enter)) * duration });
  if (!finallyInside && leave >= -EPSILON && leave <= 1 + EPSILON && (initiallyInside || events.length)) events.push({ kind: "leave", time: start + Math.max(0, Math.min(1, leave)) * duration });
  return events.sort((a, b) => a.time - b.time);
}

export class PhysWorld {
  constructor(plan) {
    this.plan = plan;
    this.time = 0;
    this.bodies = Object.fromEntries(plan.bodies.map(body => [body.id, { x: body.initial.x ?? 0, y: body.initial.y ?? 0, angle: body.initial.angle ?? 0, active: body.active ?? true, generation: 0 }]));
    this.drives = Object.fromEntries(plan.drives.map(drive => [drive.id, { direction: 0, velocity: 0, running: false }]));
    this.sensors = Object.fromEntries(plan.sensors.map(sensor => {
      const level = this.active(sensor.body) && inZone(this.bodies[sensor.body][sensor.axis], sensor);
      return [sensor.id, { level, output: sensor.mode === "level" && level, delayedLevel: level, pending: [], events: [], lastEvent: null, sequence: 0, deliveredSequence: 0, pulse: false }];
    }));
    this.faults = [];
  }

  bind(ports) {
    for (const body of this.plan.bodies) for (const value of Object.values(body.observe ?? {})) ports.field(value.port);
    for (const drive of this.plan.drives) {
      ports.field(drive.command.port);
      if (drive.runningInput) this.inputField(ports, drive.runningInput, true);
      if (drive.directionInput) this.inputField(ports, drive.directionInput, false);
      for (const [kind, name] of Object.entries(drive.faultInputs ?? {})) this.inputField(ports, name, kind !== "speed_factor");
    }
    for (const sensor of this.plan.sensors) this.inputField(ports, sensor.input, true);
    for (const item of this.plan.telemetry) this.inputField(ports, item.input, false);
  }
  inputField(ports, name, bit) {
    const field = ports.shape(inputBinding(name), "in");
    if (bit ? !["bool", "bit"].includes(field.kind) : !["integer", "float", "fixed", "enum"].includes(field.kind)) throw new PhysError("Physical feedback has an incompatible type", name);
  }
  snapshot() { return clone({ time: this.time, bodies: this.bodies, drives: this.drives, sensors: this.sensors, faults: this.faults }); }
  restore(snapshot) { for (const key of ["time", "bodies", "drives", "sensors", "faults"]) this[key] = clone(snapshot[key]); }
  status() { return { bodies: this.bodies, sensors: this.sensors }; }

  fault(event) {
    validateFault(event, "fault");
    const existing = this.faults.findIndex(fault => fault.id === event.id);
    if (event.clear) {
      if (existing < 0) throw new PhysError("Cannot clear an inactive fault", event.id);
      this.faults.splice(existing, 1); return;
    }
    if (existing >= 0) throw new PhysError("Fault identifier is already active", event.id);
    const drive = this.plan.drives.some(item => item.id === event.target);
    const sensor = this.plan.sensors.some(item => item.id === event.target);
    if ((!drive && !sensor) || (drive && !["jam", "power_loss", "speed_factor"].includes(event.type)) || (sensor && !["stuck", "delay"].includes(event.type))) throw new PhysError("Fault is incompatible with its target", event.target);
    this.faults.push(clone(event));
  }
  faultState(target) { return this.faults.filter(fault => fault.target === target); }

  active(id) {
    const definition = this.plan.bodies.find(body => body.id === id);
    return Boolean(this.bodies[id]?.active && (!definition.parent || this.active(definition.parent)));
  }
  bodyAction(action) {
    validateBodyAction(action, "body action");
    const definition = this.plan.bodies.find(body => body.id === action.id);
    if (!definition || definition.observe) throw new PhysError("Body action needs an integrated body", action.id);
    const body = this.bodies[action.id];
    const previous = Object.fromEntries(this.plan.sensors.map(sensor => [sensor.id, this.active(sensor.body) && inZone(this.bodies[sensor.body][sensor.axis], sensor)]));
    if (action.action === "remove") body.active = false;
    else {
      const pose = { x: definition.initial.x ?? 0, y: definition.initial.y ?? 0, angle: definition.initial.angle ?? 0, ...action.pose };
      for (const drive of this.plan.drives.filter(item => item.body === action.id)) if (pose[drive.axis] < drive.min || pose[drive.axis] > drive.max) throw new PhysError("Renewed body is outside its travel", action.id);
      Object.assign(body, pose, { active: true, generation: body.generation + 1 });
    }
    for (const sensor of this.plan.sensors) {
      const state = this.sensors[sensor.id], level = this.active(sensor.body) && inZone(this.bodies[sensor.body][sensor.axis], sensor);
      if (level !== previous[sensor.id]) this.enqueue(sensor, [{ kind: level ? "enter" : "leave", time: this.time }]);
      state.level = level;
    }
  }
  enqueue(sensor, events) {
    const state = this.sensors[sensor.id];
    const delay = (sensor.delay ?? 0) + this.faultState(sensor.id).filter(fault => fault.type === "delay").reduce((sum, fault) => sum + fault.value, 0);
    for (const event of events) { state.events.push(event); state.lastEvent = clone(event); state.pending.push({ time: event.time + delay, kind: event.kind, sequence: ++state.sequence }); }
  }
  driveState(drive, ports) {
    const command = ports.read(drive.command);
    if (![0, drive.positive, drive.negative].includes(command)) throw new PhysError("Unknown drive command", drive.id);
    const direction = command === drive.positive ? 1 : command === drive.negative ? -1 : 0;
    const faults = this.faultState(drive.id);
    const blocked = faults.some(fault => ["jam", "power_loss"].includes(fault.type));
    const factor = faults.filter(fault => fault.type === "speed_factor").reduce((value, fault) => value * fault.value, 1);
    const position = this.bodies[drive.body][drive.axis];
    const atLimit = direction < 0 ? position <= drive.min + EPSILON : direction > 0 && position >= drive.max - EPSILON;
    const velocity = blocked || atLimit || !this.active(drive.body) ? 0 : direction * drive.speed * factor;
    return { direction: velocity === 0 ? 0 : direction, velocity, running: velocity !== 0 };
  }

  /** A time event may split one controller interval into several exact pieces. */
  integrate(end, ports) {
    if (!Number.isFinite(end) || end < this.time - EPSILON) throw new PhysError("Physical time cannot move backwards");
    const start = this.time, duration = Math.max(0, end - start);
    const before = clone(this.bodies);
    const motion = new Map();
    for (const drive of this.plan.drives) {
      const state = this.driveState(drive, ports);
      const body = this.bodies[drive.body];
      const from = body[drive.axis];
      body[drive.axis] = Math.max(drive.min, Math.min(drive.max, from + state.velocity * duration));
      if (Math.abs(body[drive.axis] - drive.min) <= EPSILON) body[drive.axis] = drive.min;
      if (Math.abs(body[drive.axis] - drive.max) <= EPSILON) body[drive.axis] = drive.max;
      const movingDuration = state.velocity === 0 ? 0 : Math.abs((body[drive.axis] - from) / state.velocity);
      motion.set(`${drive.body}.${drive.axis}`, movingDuration);
      this.drives[drive.id] = this.driveState(drive, ports);
    }
    for (const sensor of this.plan.sensors) {
      const state = this.sensors[sensor.id];
      const from = before[sensor.body][sensor.axis], to = this.bodies[sensor.body][sensor.axis];
      const events = this.active(sensor.body) ? crossings(from, to, sensor, start, motion.get(`${sensor.body}.${sensor.axis}`) ?? duration) : [];
      this.enqueue(sensor, events);
      state.level = this.active(sensor.body) && inZone(to, sensor);
    }
    this.time = end;
    this.sample();
  }

  sample() {
    for (const sensor of this.plan.sensors) {
      const state = this.sensors[sensor.id];
      const ready = state.pending.filter(event => event.time <= this.time + EPSILON).sort((a, b) => a.time - b.time);
      state.pending = state.pending.filter(event => event.time > this.time + EPSILON);
      for (const event of ready) {
        // Recovery can let a newer sample overtake an older delayed sample.
        if (event.sequence > state.deliveredSequence) { state.delayedLevel = event.kind === "enter"; state.deliveredSequence = event.sequence; }
        state.pulse ||= event.kind === "enter";
      }
      let output = sensor.mode === "pulse" ? state.pulse : state.delayedLevel;
      const stuck = this.faultState(sensor.id).filter(fault => fault.type === "stuck").at(-1);
      if (stuck) output = stuck.value;
      state.output = output;
    }
  }
  consumed() {
    for (const sensor of this.plan.sensors) {
      const state = this.sensors[sensor.id];
      state.pulse = false; state.events = [];
    }
  }
  observe(ports) {
    for (const body of this.plan.bodies) for (const [axis, value] of Object.entries(body.observe ?? {})) this.bodies[body.id][axis] = scalar(value, body.id, ports);
    for (const drive of this.plan.drives) this.drives[drive.id] = this.driveState(drive, ports);
  }
  inputs(ports) {
    this.sample();
    const values = {};
    const write = (name, value) => ports.write(values, name, value);
    const bit = (name, value) => write(name, ports.shape(inputBinding(name)).kind === "bool" ? value : Number(value));
    for (const sensor of this.plan.sensors) bit(sensor.input, this.sensors[sensor.id].output);
    for (const drive of this.plan.drives) {
      const actual = this.driveState(drive, ports); this.drives[drive.id] = actual;
      if (drive.runningInput) bit(drive.runningInput, actual.running);
      if (drive.directionInput) write(drive.directionInput, actual.direction > 0 ? drive.positive : actual.direction < 0 ? drive.negative : 0);
      for (const [kind, name] of Object.entries(drive.faultInputs ?? {})) {
        const faults = this.faultState(drive.id).filter(fault => fault.type === kind);
        const value = kind === "speed_factor" ? faults.reduce((factor, fault) => factor * fault.value, 1) : faults.length > 0;
        if (kind === "speed_factor") write(name, value); else bit(name, value);
      }
    }
    for (const item of this.plan.telemetry) {
      let value = this.bodies[item.body][item.field] * (item.scale ?? 1) + (item.offset ?? 0);
      if (item.round === "nearest") value = Math.round(value);
      if (item.round === "floor") value = Math.floor(value);
      if (!Number.isFinite(value)) throw new PhysError("Non-finite physical feedback", item.input);
      write(item.input, value);
    }
    return values;
  }
}
