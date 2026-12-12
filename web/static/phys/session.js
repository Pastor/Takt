// A physical session owns its world and an isolated reference-model session.
import { PhysError, PhysPorts, clone, same, inputPort, scalar, physicalInputValue } from "./values.js";
import { PHYS_LIMITS } from "./schema.js";
import { PhysWorld } from "./world.js";
import { PhysProgram } from "./scenario.js";
import { PhysHistory } from "./history.js";
import { PhysObservations } from "./observations.js";
import { bindDrawingColours } from "./presentation.js";

export class BridgeModel {
  constructor(bridge, request) { this.bridge = bridge; this.request = request; this.id = null; }
  open() {
    this.close();
    const { source, files, scenario, frequency, steps } = this.request;
    const reply = this.bridge.simOpen(source, scenario ?? "", 0, files ?? {}, steps, frequency);
    if (!reply.ok) throw new PhysError(reply.error?.message ?? "Model session did not open");
    this.id = reply.id; this.inputFields = new Map(reply.ports.map(field => [field.name, field])); return reply;
  }
  tick(inputs) {
    const inbound = {}, shared = {};
    for (const [name, value] of Object.entries(inputs)) {
      const field = this.inputFields.get(name);
      if (!field || !["in", "inout"].includes(field.direction)) throw new PhysError("Physical input is absent or not writable", name);
      Object.defineProperty(field.direction === "inout" ? shared : inbound, name, { value: physicalInputValue(field, value), enumerable: true });
    }
    const set = this.bridge.simInputsExact(this.id, inbound, shared);
    if (!set.ok) throw new PhysError(set.error?.message ?? "Model refused physical inputs");
    const reply = this.bridge.simTick(this.id, 1);
    if (!reply.ok || reply.failure || reply.errors?.length) throw new PhysError(reply.error?.message ?? reply.failure ?? reply.errors.join("; "));
    return reply;
  }
  close() { if (this.id !== null) this.bridge.simClose(this.id); this.id = null; }
}

export class PhysSession {
  constructor(plan, scenario, model, { frequency = plan.frequency, historyBytes = PHYS_LIMITS.historyBytes, yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)) } = {}) {
    if (!Number.isInteger(frequency) || frequency < 1 || frequency > 10000) throw new PhysError("Invalid physical frequency");
    this.plan = plan; this.scenario = scenario; this.model = model; this.frequency = frequency;
    this.period = Math.floor(1e9 / frequency) / 1e9;
    this.yieldControl = yieldControl; this.history = new PhysHistory(historyBytes);
    this.world = new PhysWorld(plan); this.program = new PhysProgram(scenario);
    this.cursor = 0; this.failed = null;
  }
  open() {
    const opened = this.model.open(); this.ports = new PhysPorts(opened.ports, opened.signals);
    this.observations = new PhysObservations(this.plan, opened.signals);
    bindDrawingColours(this.plan, this.ports);
    this.world.bind(this.ports);
    this.world.observe(this.ports);
    const owned = new Set([...this.plan.sensors.map(sensor => sensor.input), ...this.plan.telemetry.map(item => item.input), ...this.plan.drives.flatMap(drive => [drive.runningInput, drive.directionInput, ...Object.values(drive.faultInputs ?? {})].filter(Boolean))].map(inputPort));
    this.program.bind(this.ports, owned);
    this.history.append(this.frame({}, [], this.scenario.legacySteps === 0)); return this.current();
  }
  frame(inputs, active, done) { return { index: this.cursor, time: this.world.time, world: this.world.snapshot(), program: this.program.snapshot(), ports: this.ports.snapshot(), observations: this.observations.snapshot(), inputs: clone(inputs), modelTime: this.plan.modelTime ? { value: scalar(this.plan.modelTime.source, "modelTime", this.ports), unit: this.plan.modelTime.unit } : null, active: clone(active), done }; }
  current() { return this.history.get(this.cursor); }
  get finished() { return this.current().done; }
  forward() {
    if (this.failed) throw new PhysError(this.failed);
    if (this.finished) return this.current();
    const before = this.current();
    try {
      const period = this.cursor === 0 ? 0 : this.scenario.periods?.[this.cursor] ?? this.period;
      const target = this.world.time + period;
      if (target > 1e6) throw new PhysError("Physical duration limit reached");
      this.program.applied = [];
      this.world.consumed();
      this.program.boundary(this.world.time, this.ports, this.world);
      let eventTime;
      while ((eventTime = this.program.nextTimed(this.world.time, target)) !== null) {
        this.world.integrate(eventTime, this.ports);
        this.program.boundary(eventTime, this.ports, this.world, true);
      }
      this.world.integrate(target, this.ports);
      this.program.boundary(target, this.ports, this.world);
      const inputs = { ...this.program.inputs, ...this.world.inputs(this.ports) };
      const reply = this.model.tick(inputs);
      if (!reply.frames?.length) throw new PhysError("The model produced no valid physical frame");
      this.ports.observe(reply.signals);
      this.observations.capture(reply.signals);
      this.world.observe(this.ports);
      this.cursor++;
      const done = Boolean(reply.done || this.program.finished(this.world.time) || this.cursor >= Math.min(this.plan.steps, this.scenario.legacySteps ?? this.plan.steps));
      const frame = this.frame(inputs, reply.active?.at(-1) ?? [], done);
      if (this.cursor < this.history.length) {
        if (!same(frame, this.history.get(this.cursor))) throw new PhysError("Replayed physical state differs from history");
      } else this.history.append(frame);
      return frame;
    } catch (error) {
      this.cursor = before.index; this.world.restore(before.world); this.program.restore(before.program);
      this.ports.values = new Map(Object.entries(before.ports));
      this.observations.values = clone(before.observations);
      this.failed = error.message; this.model.close(); throw error;
    }
  }
  /** Rebuild the actual model state; selecting an old image alone is insufficient. */
  async restore(index, cancelled = () => false) {
    if (!Number.isInteger(index) || index < 0 || index >= this.history.length) throw new PhysError("Physical history position is unavailable");
    const opened = this.model.open();
    const ports = new PhysPorts(opened.ports, opened.signals);
    const observations = new PhysObservations(this.plan, opened.signals);
    try {
      if (!same(ports.snapshot(), this.history.get(0).ports) || !same(observations.snapshot(), this.history.get(0).observations)) throw new PhysError("Initial model state differs from physical history");
      for (let step = 1; step <= index; step++) {
        if (cancelled()) throw new PhysError("Physical rewind cancelled");
        const expected = this.history.get(step), reply = this.model.tick(expected.inputs);
        ports.observe(reply.signals);
        observations.capture(reply.signals);
        if (!same(ports.snapshot(), expected.ports) || !same(observations.snapshot(), expected.observations) || !same(reply.active?.at(-1) ?? [], expected.active)) throw new PhysError("Reference replay differs from physical history");
        if (step % 32 === 0) await this.yieldControl();
      }
      const frame = this.history.get(index);
      this.world.restore(frame.world); this.program.restore(frame.program); this.ports = ports; this.observations = observations;
      this.cursor = index; this.failed = null; return frame;
    } catch (error) { this.model.close(); this.failed = error.message; throw error; }
  }
  close() { this.model.close(); }
}
