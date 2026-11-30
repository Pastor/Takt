// Условный останов по снимку после такта. Никакого eval и вызовов модели.
import { fieldValue } from "./sim-panel.js";

export function pathKey(path) {
  return JSON.stringify((path ?? []).map(({ owner, step, model }) => [owner, step, model]));
}
export function signalsOf(snapshot) {
  const all = [...(snapshot?.inputs ?? []), ...(snapshot?.outputs ?? []), ...(snapshot?.variables ?? [])];
  return [...new Map(all.map((signal) => [signal.id, signal])).values()];
}
function typed(field, text) {
  if (String(text).length > 256) throw new Error("debugStop.invalid");
  const got = fieldValue(field, text);
  if ("key" in got) throw new Error(got.key);
  const value = got.value;
  if (typeof value === "boolean") return value;
  if (field.kind === "float") return Number(value);
  if (typeof value === "object") return BigInt(value.fixed_repr ?? value.duration_ns);
  return BigInt(value);
}
/** Компиляция ограниченной формы: точный экземпляр/состояние И одно scalar-сравнение. */
export function compileStop(spec, instances, signals) {
  if (!spec) return null;
  const instance = instances.find((item) => pathKey(item.path) === spec.instance);
  if (!instance || (spec.state && !instance.states.includes(spec.state))) throw new Error("debugStop.invalid");
  if (!spec.state && !spec.signal) throw new Error("debugStop.invalid");
  if (!["=", "!=", "<", "<=", ">", ">="].includes(spec.op)) throw new Error("debugStop.invalid");
  const signal = spec.signal ? signals.find((item) => item.id === spec.signal) : null;
  if (spec.signal && (!signal?.condition_field || signal.edit_value == null)) throw new Error("debugStop.invalid");
  const field = signal?.condition_field;
  if (["bool", "bit", "enum"].includes(field?.kind) && !["=", "!="].includes(spec.op)) throw new Error("debugStop.invalid");
  const expected = field ? typed(field, spec.literal) : null;
  return { ...spec, field, expected };
}
/** Только чтение уже готового снимка. Точные целые/fixed/duration сравниваются BigInt. */
export function matchesStop(stop, active, signals) {
  if (!stop) return false;
  if (stop.state && !active.some((item) => pathKey(item.path) === stop.instance && item.state === stop.state)) return false;
  if (!stop.signal) return true;
  const signal = signals.find((item) => item.id === stop.signal);
  if (!signal || signal.edit_value == null) throw new Error("debugStop.invalid");
  const actual = typed(stop.field, signal.edit_value);
  const expected = stop.expected;
  switch (stop.op) {
    case "=": return actual === expected;
    case "!=": return actual !== expected;
    case "<": return actual < expected;
    case "<=": return actual <= expected;
    case ">": return actual > expected;
    case ">=": return actual >= expected;
    default: return false;
  }
}

/** Отдельный виджет внутри принятой панели входов и выходов. */
export class DebugStop {
  constructor(root, { t }) {
    this.root = root; this.t = t; this.instances = []; this.signals = []; this.armed = null; this.epoch = 0;
    const make = (tag, name) => { const node = document.createElement(tag); node.dataset.debug = name; return node; };
    const summary = make("summary", "title"); summary.dataset.debugLabel = "debugStop.title"; summary.textContent = t("debugStop.title"); root.append(summary);
    this.form = make("form", "form"); this.form.className = "debug-stop-form"; root.append(this.form);
    for (const [name, text] of [["instance", t("debugStop.instance")], ["state", t("debugStop.state")], ["signal", t("debugStop.signal")], ["op", t("debugStop.op")], ["literal", t("debugStop.literal")]]) {
      const label = document.createElement("label");
      const caption = document.createElement("span"); caption.dataset.debugLabel = `debugStop.${name}`; caption.textContent = text; label.append(caption);
      const node = make(name === "literal" ? "input" : "select", name);
      node.className = "sim-io-field"; label.append(node); this.form.append(label); this[name] = node;
    }
    this.literal.maxLength = 256;
    for (const op of ["=", "!=", "<", "<=", ">", ">="]) this.op.add(new Option(op, op));
    this.button = make("button", "arm"); this.button.type = "submit"; this.button.dataset.debugLabel = "debugStop.arm"; this.button.textContent = t("debugStop.arm"); this.form.append(this.button);
    this.clear = make("button", "clear"); this.clear.type = "button"; this.clear.dataset.debugLabel = "debugStop.clear"; this.clear.textContent = t("debugStop.clear"); this.clear.onclick = () => this.disarm(); this.form.append(this.clear);
    this.status = make("output", "status"); this.status.setAttribute("role", "status"); this.status.className = "sim-io-note"; root.append(this.status);
    const note = make("p", "timing"); note.className = "sim-io-note"; note.dataset.debugLabel = "debugStop.timing"; note.textContent = t("debugStop.timing"); root.append(note);
    this.explanation = make("div", "explanation"); this.explanation.className = "sim-io-note"; root.append(this.explanation);
    this.instance.onchange = () => this.states();
    this.form.addEventListener("change", () => this.disarm());
    this.form.onsubmit = (event) => {
      event.preventDefault();
      try {
        const spec = Object.fromEntries(["instance", "state", "signal", "op", "literal"].map((name) => [name, this[name].value]));
        compileStop(spec, this.instances, this.signals); this.armed = spec; this.report("debugStop.armed");
      } catch { this.disarm("debugStop.invalid"); }
    };
  }
  report(key, params) {
    this.statusKey = key; this.statusParams = params;
    const messages = { "debugStop.armed": this.t("debugStop.armed"), "debugStop.off": this.t("debugStop.off"), "debugStop.invalidated": this.t("debugStop.invalidated") };
    this.status.textContent = messages[key] ?? this.t(key, params);
  }
  disarm(key) { this.armed = null; this.report(key ?? "debugStop.off"); }
  render() {
    for (const node of this.root.querySelectorAll("[data-debug-label]")) node.textContent = this.t(node.dataset.debugLabel);
    this.setData(this.instances, this.snapshot);
    this.explain(this.lastChecks);
    if (this.statusKey) this.report(this.statusKey, this.statusParams);
  }
  invalidate(key) {
    const changed = this.key !== undefined && this.key !== key;
    if (changed) { this.epoch += 1; this.disarm("debugStop.invalidated"); this.explain([]); this.setData([], {}); }
    this.key = key;
    return changed;
  }
  setBusy(busy) {
    for (const control of this.form.querySelectorAll("input, select, button")) control.disabled = busy;
  }
  states() {
    const previous = this.state.value;
    this.state.replaceChildren(new Option(this.t("debugStop.any"), ""));
    for (const name of this.instances.find((item) => pathKey(item.path) === this.instance.value)?.states ?? []) this.state.add(new Option(name, name));
    if ([...this.state.options].some((o) => o.value === previous)) this.state.value = previous;
  }
  setData(instances, snapshot) {
    this.snapshot = snapshot;
    const previous = this.instance.value; this.instances = instances; this.signals = signalsOf(snapshot);
    this.instance.replaceChildren();
    for (const item of instances) this.instance.add(new Option(item.path.length ? item.path.map((s) => `${s.owner}[${s.step}]:${s.model}`).join(" / ") : this.t("debugStop.root"), pathKey(item.path)));
    if ([...this.instance.options].some((o) => o.value === previous)) this.instance.value = previous;
    this.states();
    const selected = this.signal.value;
    this.signal.replaceChildren(new Option(this.t("debugStop.any"), ""));
    for (const signal of this.signals.filter((s) => s.edit_value != null && s.condition_field && ["bit", "bool", "integer", "duration", "fixed", "float", "enum"].includes(s.condition_field.kind))) this.signal.add(new Option(`${signal.name}: ${signal.condition_field.type}`, signal.id));
    if ([...this.signal.options].some((o) => o.value === selected)) this.signal.value = selected;
  }
  explain(checks) {
    this.lastChecks = checks;
    this.explanation.replaceChildren();
    for (const check of checks ?? []) {
      const line = document.createElement("div");
      const path = check.path.length ? check.path.map((s) => `${s.owner}[${s.step}]:${s.model}`).join(" / ") : this.t("debugStop.root");
      line.textContent = `${path}: ${check.from} → ${check.to}: ${check.guard || "true"} = ${check.result ?? "?"}. ${check.result ? this.t("debugStop.first") : this.t("debugStop.false")}`;
      this.explanation.append(line);
      const values = document.createElement("div"); values.textContent = (check.values ?? []).map((v) => `${v.expression} = ${v.value}`).join("; "); this.explanation.append(values);
      if (check.truncated) { const note = document.createElement("div"); note.textContent = this.t("debugStop.truncated"); this.explanation.append(note); }
    }
  }
}
