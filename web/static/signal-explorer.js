import { remember, setting, UI_KEYS } from "./shell.js";

const GROUPS = ["inputs", "outputs", "variables"];
const VIEWS = ["compact", "table", "waves"];

/** Строки дерева эталона: адрес члена не зависит от его текущего значения. */
export function namedSignals(signals = {}) {
  const rows = [];
  for (const group of GROUPS) for (const signal of signals[group] ?? []) {
    const visit = (node, path, depth) => {
      const key = JSON.stringify([group, signal.id, signal.name, path]);
      rows.push({ key, group, id: signal.id, name: signal.name + path.map(part => part.startsWith("[") ? part : `.${part}`).join(""),
        instance: signal.name.includes("::") ? signal.name.split("::")[0] : "/", value: node.value, depth,
        parent: path.length ? JSON.stringify([group, signal.id, signal.name, path.slice(0, -1)]) : null,
        aggregate: Boolean(node.members?.length),
        digital: ["bit", "bool"].includes((signal.condition_field ?? signal.field)?.kind) && depth === 0 });
      for (const member of node.members ?? []) visit(member, [...path, member.name], depth + 1);
    };
    visit(signal.observation ?? { value: signal.edit_value ?? signal.value }, [], 0);
  }
  return rows;
}

/** Старые, неизвестные и повреждённые настройки не ломают наблюдение. */
export function explorerSettings(storage) {
  const view = setting(storage, UI_KEYS.signalView, "compact");
  let selected = [];
  try {
    const saved = JSON.parse(setting(storage, UI_KEYS.signalSelection, "[]"));
    if (Array.isArray(saved)) selected = saved.filter(key => typeof key === "string");
  } catch { /* Пустой выбор при повреждённой записи. */ }
  return { view: VIEWS.includes(view) ? view : "compact", selected: new Set(selected) };
}

/** Читатель снимков без доступа к Worker: даже выбор точки лишь выбирает кадр. */
export class SignalExplorer {
  constructor(panel, { history, onSelect }) {
    this.panel = panel;
    this.history = history;
    this.onSelect = onSelect;
    Object.assign(this, explorerSettings(panel.storage));
    this.expanded = new Set();
    this.query = "";
    this.groupBy = "kind";
    const root = panel.dom.root;
    this.mode = document.createElement("select");
    this.mode.className = "signal-view";
    this.mode.addEventListener("change", () => {
      panel.closeInput(false);
      this.view = this.mode.value;
      remember(panel.storage, UI_KEYS.signalView, this.view);
      panel.render();
    });
    root.querySelector(".signal-column-toggles").before(this.mode);
    this.tools = document.createElement("div");
    this.tools.className = "signal-explorer-tools";
    this.filter = document.createElement("input");
    this.filter.type = "search";
    this.filter.addEventListener("input", () => { this.query = this.filter.value; this.renderBody(); });
    this.grouping = document.createElement("select");
    this.grouping.addEventListener("change", () => { this.groupBy = this.grouping.value; this.renderBody(); });
    this.tools.append(this.filter, this.grouping);
    this.body = document.createElement("div");
    this.body.className = "signal-explorer";
    this.body.tabIndex = 0;
    root.querySelector(".signal-columns").after(this.tools, this.body);
    this.compact = [...root.querySelectorAll(".signal-columns, .signal-all-hidden, #signals-empty, #signals-detail")];
  }

  render() {
    const { t, dom } = this.panel;
    const option = (value, key) => {
      const node = document.createElement("option");
      node.value = value; node.textContent = key; return node;
    };
    this.mode.setAttribute("aria-label", t("signals.view"));
    const labels = { compact: t("signals.view.compact"), table: t("signals.view.table"), waves: t("signals.view.waves") };
    this.mode.replaceChildren(...VIEWS.map(view => option(view, labels[view])));
    this.mode.value = this.view;
    this.grouping.setAttribute("aria-label", t("signals.groupBy"));
    this.grouping.replaceChildren(option("kind", t("signals.byKind")), option("instance", t("signals.byInstance")));
    this.grouping.value = this.groupBy;
    this.filter.placeholder = t("signals.filter");
    this.filter.setAttribute("aria-label", t("signals.filter"));
    this.body.setAttribute("aria-label", labels[this.view]);
    const compact = this.view === "compact";
    dom.root.dataset.signalView = this.view;
    this.tools.hidden = this.body.hidden = compact;
    if (!compact) for (const node of this.compact) node.hidden = true;
    dom.sort.hidden = !compact;
    this.renderBody();
  }

  renderBody() {
    if (this.view === "compact") return;
    const { panel, history } = this;
    const { t } = panel;
    const top = this.body.scrollTop, left = this.body.scrollLeft;
    const focused = this.body.contains(document.activeElement) ? document.activeElement?.dataset.focusKey : null;
    const rows = namedSignals(panel.current);
    const previous = new Map(namedSignals(panel.previous).map(row => [row.key, row.value]));
    const query = this.query.trim().toLocaleLowerCase();
    const matched = rows.filter(row => panel.visible[row.group] && (!query || row.name.toLocaleLowerCase().includes(query)));
    const visible = this.view === "waves" ? matched.filter(row => this.selected.has(row.key)) : matched.filter(row => {
      let parent = row.parent;
      while (parent) {
        if (!query && !this.expanded.has(parent)) return false;
        parent = rows.find(candidate => candidate.key === parent)?.parent;
      }
      return true;
    });
    const table = document.createElement("table");
    table.className = "signal-named-table";
    const head = table.createTHead().insertRow();
    const heading = (text) => { const cell = document.createElement("th"); cell.scope = "col"; cell.textContent = text; head.append(cell); };
    heading(t("signals.name"));
    if (this.view === "table") heading(t("signals.value"));
    const frames = this.view === "waves" ? history.list() : [];
    // Один обход кадра на столбец вместо обхода всех сигналов для каждой ячейки.
    const values = frames.map(frame => new Map(namedSignals(frame.signals).map(row => [row.key, row.value])));
    if (this.view === "waves") for (const frame of frames) {
      const cell = document.createElement("th"); cell.scope = "col";
      cell.append(this.tickButton(frame.tick, t("history.tick", { tick: frame.tick })));
      head.append(cell);
    }
    const tbody = table.createTBody();
    const groupLabels = { inputs: t("signals.group.inputs"), outputs: t("signals.group.outputs"), variables: t("signals.group.variables") };
    const groups = new Map();
    for (const row of visible) {
      const key = this.groupBy === "kind" ? groupLabels[row.group] : row.instance;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const [name, entries] of groups) {
      const group = tbody.insertRow();
      const title = document.createElement("th"); title.colSpan = Math.max(2, frames.length + 1); title.scope = "rowgroup";
      title.textContent = name; group.append(title);
      for (const row of entries) {
        const tr = tbody.insertRow(); tr.dataset.signalKey = row.key;
        const label = tr.insertCell();
        label.style.paddingInlineStart = `calc(var(--gap-half) + ${row.depth} * var(--gap))`;
        if (this.view === "table") {
          const check = document.createElement("input"); check.type = "checkbox";
          check.checked = this.selected.has(row.key); check.dataset.focusKey = row.key;
          check.setAttribute("aria-label", t("signals.track", { name: row.name }));
          check.addEventListener("change", () => {
            if (check.checked) this.selected.add(row.key); else this.selected.delete(row.key);
            remember(panel.storage, UI_KEYS.signalSelection, JSON.stringify([...this.selected]));
          });
          label.append(check);
          if (row.aggregate) {
            const expand = document.createElement("button"); expand.type = "button";
            expand.textContent = this.expanded.has(row.key) ? "−" : "+";
            expand.setAttribute("aria-label", t("signals.expand", { name: row.name }));
            expand.setAttribute("aria-expanded", String(this.expanded.has(row.key)));
            expand.dataset.focusKey = `expand:${row.key}`;
            expand.addEventListener("click", () => {
              if (this.expanded.has(row.key)) this.expanded.delete(row.key); else this.expanded.add(row.key);
              this.renderBody();
            }); label.append(expand);
          }
        }
        label.append(document.createTextNode(row.name));
        if (this.view === "table") {
          const value = tr.insertCell(); value.textContent = row.value;
          if (previous.has(row.key) && previous.get(row.key) !== row.value) value.dataset.changed = "true";
        } else for (const [index, frame] of frames.entries()) {
          const value = values[index].get(row.key);
          const cell = tr.insertCell(); cell.dataset.selected = String(history.selectedTick === frame.tick);
          if (value === undefined) { cell.textContent = "—"; continue; }
          const button = this.tickButton(frame.tick, `${t("history.tick", { tick: frame.tick })}: ${row.name} = ${value}`);
          button.textContent = value;
          button.className = "signal-wave-value";
          button.dataset.level = row.digital ? (["true", "1"].includes(value) ? "high" : "low") : "bus";
          button.dataset.changed = String(index > 0 && values[index - 1].get(row.key) !== value);
          cell.append(button);
        }
      }
    }
    const note = document.createElement("p"); note.className = "sim-io-note";
    note.textContent = this.view === "waves" && !frames.length ? t("signals.noFrames") : !visible.length ? t(this.view === "waves" ? "signals.choose" : "signals.noMatches") : "";
    this.body.replaceChildren(note, table);
    if (focused) [...this.body.querySelectorAll("[data-focus-key]")].find(node => node.dataset.focusKey === focused)?.focus({ preventScroll: true });
    this.body.scrollTop = top; this.body.scrollLeft = left;
  }

  tickButton(tick, label) {
    const button = document.createElement("button"); button.type = "button";
    button.textContent = String(tick); button.setAttribute("aria-label", label);
    button.dataset.focusKey = `tick:${tick}:${label}`;
    button.setAttribute("aria-pressed", String(this.history.selectedTick === tick));
    button.addEventListener("click", () => { if (this.history.select(tick)) this.onSelect(); });
    return button;
  }
}
