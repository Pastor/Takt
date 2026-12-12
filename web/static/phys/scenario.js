// Physical scenarios schedule bounded data operations, never executable source.
import { PhysError, clone, evaluate, keys, list, number, validateExpression } from "./values.js";
import { PHYS_LIMITS, validateFault, validateBodyAction } from "./schema.js";
import { readFields, readSteps } from "../scenario-steps.js";

const EPSILON = 1e-10;
function inputValue(value, path, depth = 0) {
  if (depth > 8) throw new PhysError("Input nesting limit", path);
  if (typeof value === "boolean") return;
  if (typeof value === "string" && /^-?\d+$/.test(value)) return;
  if (typeof value === "number" && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))) return;
  if (Array.isArray(value) && value.length <= 4096) { value.forEach((item, index) => inputValue(item, `${path}[${index}]`, depth + 1)); return; }
  throw new PhysError("Expected an exact input value", path);
}

export function readPhysScenario(text) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > PHYS_LIMITS.bytes) throw new PhysError("Scenario size limit");
  if (text.trim().startsWith("[")) {
    const steps = readSteps(text);
    return { legacy: text, legacySteps: steps.length, periods: steps.map(step => {
      const raw = readFields(step).get("time_ms");
      if (raw === undefined) return null;
      return number(JSON.parse(raw), "time_ms", 0, 1e9) / 1000;
    }) };
  }
  const scenario = clone(JSON.parse(text));
  keys(scenario, ["format", "version", "duration", "events"], "scenario");
  if (scenario.format !== "takt-phys-scenario" || scenario.version !== 1) throw new PhysError("Unsupported physical scenario version");
  if (scenario.duration !== undefined) number(scenario.duration, "scenario.duration", 0, 1e6);
  list(scenario.events, "scenario.events", PHYS_LIMITS.events).forEach((event, index) => {
    const path = `scenario.events[${index}]`;
    keys(event, ["name", "at", "after", "when", "timeout", "inputs", "faults", "bodies", "assert"], path);
    if (event.at !== undefined) number(event.at, `${path}.at`, 0, 1e6);
    if (event.after !== undefined) number(event.after, `${path}.after`, 0, 1e6);
    if (event.at !== undefined && event.after !== undefined) throw new PhysError("Choose absolute or relative time", path);
    if (event.when !== undefined) { validateExpression(event.when, `${path}.when`); number(event.timeout, `${path}.timeout`, 0.000001, 1e6); }
    else if (event.timeout !== undefined) throw new PhysError("Timeout needs a condition", path);
    if (event.name !== undefined && (typeof event.name !== "string" || event.name.length > 128)) throw new PhysError("Invalid event name", path);
    if (event.inputs) {
      if (Array.isArray(event.inputs) || typeof event.inputs !== "object") throw new PhysError("Inputs need named ports", path);
      for (const [name, value] of Object.entries(event.inputs)) {
        if (!name || name.startsWith("@") || name.length > 256) throw new PhysError("Expected a stable input name", path);
        inputValue(value, `${path}.inputs.${name}`);
      }
    }
    if (event.faults) list(event.faults, `${path}.faults`, 256).forEach((fault, n) => validateFault(fault, `${path}.faults[${n}]`));
    if (event.bodies) list(event.bodies, `${path}.bodies`, PHYS_LIMITS.bodies).forEach((action, n) => validateBodyAction(action, `${path}.bodies[${n}]`));
    if (event.assert !== undefined) validateExpression(event.assert, `${path}.assert`);
  });
  return scenario;
}

export class PhysProgram {
  constructor(scenario) { this.scenario = scenario; this.cursor = 0; this.lastTime = 0; this.inputs = {}; this.applied = []; }
  bind(ports, ownedInputs) {
    if (this.scenario.legacy) for (const step of readSteps(this.scenario.legacy)) {
      const fields = readFields(step);
      for (const group of ["in_ports", "inout"]) {
        const raw = fields.get(group); if (raw === undefined) continue;
        const inputs = JSON.parse(raw);
        if (Array.isArray(inputs) && ownedInputs.size) throw new PhysError("Physical feedback requires named legacy inputs");
        for (const name of Object.keys(inputs ?? {})) if (ownedInputs.has(name)) throw new PhysError("A scenario cannot overwrite physical feedback", name);
      }
    }
    for (const event of this.scenario.events ?? []) for (const name of Object.keys(event.inputs ?? {})) {
      ports.field(name, "in");
      if (ownedInputs.has(name)) throw new PhysError("A scenario cannot overwrite a physical sensor", name);
    }
  }
  snapshot() { return clone({ cursor: this.cursor, lastTime: this.lastTime, inputs: this.inputs, applied: this.applied }); }
  restore(snapshot) { for (const key of ["cursor", "lastTime", "inputs", "applied"]) this[key] = clone(snapshot[key]); }
  due(event) { return Math.max(this.lastTime, event.at ?? this.lastTime + (event.after ?? 0)); }
  /** Model conditions are sampled at controller boundaries; timed faults are exact. */
  nextTimed(after, through) {
    const event = this.scenario.events?.[this.cursor];
    if (!event || event.when !== undefined) return null;
    const due = this.due(event);
    return due > after + EPSILON && due < through - EPSILON ? due : null;
  }
  boundary(time, ports, world, timedOnly = false) {
    let count = 0;
    while (this.cursor < (this.scenario.events?.length ?? 0)) {
      const event = this.scenario.events[this.cursor], due = this.due(event);
      if (due > time + EPSILON || (timedOnly && event.when !== undefined)) break;
      if (event.when !== undefined && !evaluate(event.when, ports, world.status())) {
        if (time >= due + event.timeout - EPSILON) throw new PhysError("Condition wait timed out", `scenario.events[${this.cursor}]`);
        break;
      }
      if (event.assert !== undefined && !evaluate(event.assert, ports, world.status())) throw new PhysError("Scenario assertion failed", `scenario.events[${this.cursor}]`);
      for (const fault of event.faults ?? []) world.fault(fault);
      for (const action of event.bodies ?? []) world.bodyAction(action);
      this.inputs = { ...this.inputs, ...(event.inputs ?? {}) };
      this.applied.push({ index: this.cursor, time, name: event.name ?? "" });
      this.cursor++; this.lastTime = time;
      if (++count > PHYS_LIMITS.events) throw new PhysError("Event budget exceeded");
    }
    world.sample();
  }
  finished(time) { return this.scenario.duration !== undefined && time >= this.scenario.duration - EPSILON; }
}
