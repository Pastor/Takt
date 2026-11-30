// Формы входов хранят JSON-срезы: целые никогда не проходят через Number.
import { fieldValue } from "./sim-panel.js";
import { readFields, readItems, writeFields } from "./scenario-steps.js";

function scalar(port, raw) {
  if (port.kind === "integer" || port.kind === "enum") {
    const text = raw.startsWith('"') ? JSON.parse(raw) : raw;
    if (!/^-?\d+$/.test(String(text))) return {key:"simPanel.notInteger", params:{name:port.label ?? port.name}};
    return fieldValue({ ...port, name: `@${port.name}` }, String(text));
  }
  return fieldValue(port, JSON.parse(raw));
}

/** Проверяет JSON входа по метаданным эталона, не округляя целые. */
export function validateValue(port, raw, t) {
  JSON.parse(raw);
  if (port.kind === "composite") {
    if (port.array_len !== undefined) {
      if (!raw.trim().startsWith("[")) throw new Error(t("scenarioValue.shape"));
      const items = readItems(raw);
      if (items.length !== port.array_len) throw new Error(t("scenarioValue.shape"));
      port.children.forEach((child, index) => validateValue(child, items[index], t));
    } else {
      if (!raw.trim().startsWith("{")) throw new Error(t("scenarioValue.shape"));
      const fields = readFields(raw.trim());
      if (fields.size !== port.children?.length) throw new Error(t("scenarioValue.shape"));
      for (const child of port.children ?? []) validateValue(child, fields.get(child.name) ?? "null", t);
    }
    return;
  }
  const value = scalar(port, raw.trim());
  if ("key" in value) throw new Error(t(value.key, value.params));
}

function node(tag, text, className) {
  const result = document.createElement(tag);
  if (text) result.textContent = text;
  if (className) result.className = className;
  return result;
}

/** Один набор форм для входов шага; отсутствующие входы остаются отсутствующими. */
export class ScenarioValues {
  constructor(container, t) { this.root = container; this.t = t; }

  render(text, ports, disabled = false) {
    this.root.replaceChildren();
    this.readers = [];
    this.original = text;
    this.values = new Map();
    try {
      if (text && text.trim() !== "null") {
        if (!text.trim().startsWith("{")) throw new Error(this.t("scenarioValue.named"));
        this.values = readFields(text.trim());
      }
    } catch (error) {
      this.root.append(node("p", error.message, "scenario-value-error"));
      this.unavailable = true;
      return;
    }
    this.unavailable = false;
    if (!ports.length) this.root.append(node("p", this.t("scenarioValue.open"), "sim-io-note"));
    for (const port of ports) {
      const row = node("fieldset", "", "scenario-value");
      row.disabled = disabled;
      row.dataset.port = port.name;
      const legend = node("legend");
      const enabled = node("input"); enabled.type = "checkbox";
      enabled.checked = this.values.has(port.name);
      enabled.setAttribute("aria-label", this.t("scenarioValue.use", {name:port.label ?? port.name}));
      legend.append(enabled, document.createTextNode(` ${port.label ?? port.name} · ${port.type}`));
      row.append(legend);
      const body = node("div"); row.append(body);
      const read = this.control(body, port, this.values.get(port.name));
      const error = node("output", "", "scenario-value-error"); row.append(error);
      const check = () => {
        body.hidden = !enabled.checked;
        try {
          const value = enabled.checked ? read() : undefined;
          if (value !== undefined) validateValue(port, value, this.t);
          error.textContent = "";
          row.setAttribute("aria-invalid", "false");
          return value;
        } catch (failure) {
          error.textContent = failure.message;
          row.setAttribute("aria-invalid", "true");
          throw failure;
        }
      };
      row.addEventListener("input", () => { try { check(); } catch { /* Ошибка остаётся у поля. */ } });
      body.hidden = !enabled.checked;
      this.readers.push({port, check});
      this.root.append(row);
      try { check(); } catch { /* Импортированное значение показывается без подмены. */ }
    }
  }

  control(root, port, raw) {
    if (port.kind === "composite") {
      let values = new Map();
      let items = [];
      try {
        if (raw) {
          if (port.array_len !== undefined) items = readItems(raw);
          else values = readFields(raw);
        }
      } catch { /* Исходное значение проверяется до переключения режима. */ }
      let edited = false;
      root.addEventListener("input", () => { edited = true; });
      root.addEventListener("change", () => { edited = true; });
      const readers = (port.children ?? []).map((child, index) => {
        const group = node("div", "", "scenario-value-child");
        group.append(node("span", `${child.name} · ${child.type}`)); root.append(group);
        return [child.name, this.control(group, child, port.array_len !== undefined ? items[index] : values.get(child.name))];
      });
      return () => !edited && raw !== undefined ? raw : port.array_len !== undefined
        ? `[${readers.map(([,read]) => read()).join(", ")}]`
        : writeFields(new Map(readers.map(([name,read]) => [name,read()])));
    }
    let input;
    const bit = port.kind === "bit" || port.kind === "bool";
    if (bit || port.kind === "enum") {
      input = node("select", "", "sim-io-field");
      const variants = bit ? [{name:"0",value:port.kind === "bool" ? "false" : "0"},{name:"1",value:port.kind === "bool" ? "true" : "1"}] : port.variants ?? [];
      for (const variant of variants) {
        const option = node("option", variant.name); option.value = variant.value; input.append(option);
      }
      const value = raw?.startsWith('"') ? JSON.parse(raw) : raw;
      if (raw !== undefined && !variants.some(variant => variant.value === String(value))) {
        const option = node("option", String(value)); option.value = String(value); input.append(option);
      }
      input.value = String(value ?? variants[0]?.value ?? "");
    } else {
      input = node("input", "", "sim-io-field"); input.type = "text";
      input.inputMode = port.kind === "integer" ? "numeric" : "decimal";
      input.value = raw?.startsWith('"') ? JSON.parse(raw) : raw ?? "0";
    }
    input.setAttribute("aria-label", `${port.label ?? port.name} · ${port.type}`);
    root.append(input);
    if (port.min !== undefined) root.append(node("span", `${port.min} … ${port.max}`, "sim-io-note"));
    let edited = false;
    input.addEventListener("input", () => { edited = true; });
    input.addEventListener("change", () => { edited = true; });
    return () => !edited && raw !== undefined ? raw : input.value.trim();
  }

  read() {
    if (this.unavailable) return this.original;
    const values = new Map(this.values);
    for (const {port,check} of this.readers) {
      const value = check();
      if (value === undefined) values.delete(port.name);
      else values.set(port.name, value);
    }
    if (!values.size && !this.original) return "";
    if (values.size === this.values.size && [...values].every(([key,value]) => value === this.values.get(key))) return this.original;
    return writeFields(values);
  }
}
