import { normalizeSignalHeight, remember, setting, UI_KEYS } from "./shell.js";

// Наблюдение сигналов: ячейка адресуется ID экземпляра, а не подписью.
const GROUPS = ["inputs", "outputs", "variables"];

/** Изменения только соседнего такта, стабильный порядок внутри обеих групп. */
export function signalRows(current = [], previous = [], changedFirst = false) {
  const before = new Map(previous.map((signal) => [signal.id, signal.value]));
  const rows = current.map((signal) => ({
    ...signal,
    changed: before.has(signal.id) && before.get(signal.id) !== signal.value,
  }));
  return changedFirst ? [...rows.filter((s) => s.changed), ...rows.filter((s) => !s.changed)] : rows;
}

/** Отдельная панель графических блоков, поля ручного ввода остаются в своей панели. */
export class SignalPanel {
  constructor(dom, { t, height = 16, storage }) {
    this.dom = dom;
    if (dom.root && dom.area && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        dom.root.style.maxHeight = `${Math.max(144, dom.area.clientHeight - 56)}px`;
        dom.root.style.maxWidth = `${Math.max(0, dom.area.clientWidth - 16)}px`;
      }).observe(dom.area);
    }
    this.t = t;
    this.storage = storage;
    this.visible = Object.fromEntries(GROUPS.map((group) => [group, true]));
    try {
      const saved = JSON.parse(setting(storage, UI_KEYS.signalColumns, "{}"));
      for (const group of GROUPS) if (typeof saved?.[group] === "boolean") this.visible[group] = saved[group];
    } catch { /* Повреждённая запись не скрывает столбцы. */ }
    this.setHeight(height);
    for (const toggle of dom.root?.querySelectorAll("[data-signal-column]") ?? []) {
      toggle.addEventListener("click", () => {
        const group = toggle.dataset.signalColumn;
        this.visible[group] = !this.visible[group];
        remember(storage, UI_KEYS.signalColumns, JSON.stringify(this.visible));
        this.render();
      });
    }
    this.current = {};
    this.previous = {};
    this.changedFirst = false;
    this.selected = null;
    this.inspected = null;
    this.epoch = 0;
    dom.sort.addEventListener("click", () => {
      this.changedFirst = !this.changedFirst;
      dom.sort.setAttribute("aria-pressed", String(this.changedFirst));
      this.render();
    });
    this.clear();
  }

  setHeight(value) {
    this.dom.root?.style.setProperty("--signal-block-height", `${normalizeSignalHeight(value)}px`);
  }

  clear() {
    this.selected = null;
    this.inspected = null;
    this.setSnapshot({});
  }

  invalidate(key) {
    if (key !== undefined && this.sourceKey === key) return;
    this.sourceKey = key;
    this.epoch += 1;
    this.clear();
  }

  receive(message, opened = false) {
    if (message.signalEpoch !== this.epoch) return false;
    this.setSnapshot(message.signals, opened ? {} : message.previousSignals);
    return true;
  }

  setSnapshot(current = {}, previous = {}) {
    this.current = current;
    this.previous = previous;
    this.render();
  }

  render() {
    const active = document.activeElement;
    const focused = active?.dataset?.signalId;
    const focusGroup = GROUPS.find((group) => this.dom[group].contains(active));
    const scroll = this.dom.root?.querySelector(".signal-columns");
    const scrollTop = scroll?.scrollTop ?? 0;
    let focusTarget;
    let selected;
    let count = 0;
    for (const group of GROUPS) {
      const list = this.dom[group];
      const visible = this.visible[group];
      list.hidden = !visible;
      const toggle = this.dom.root?.querySelector(`[data-signal-column="${group}"]`);
      if (toggle) {
        toggle.setAttribute("aria-pressed", String(visible));
        const key = group === "inputs"
          ? (visible ? "signals.inputs.hide" : "signals.inputs.show")
          : group === "outputs"
            ? (visible ? "signals.outputs.hide" : "signals.outputs.show")
            : (visible ? "signals.variables.hide" : "signals.variables.show");
        toggle.dataset.i18nAttr = `aria-label:${key};data-tip:${key}`;
        const label = this.t(key);
        toggle.setAttribute("aria-label", label);
        toggle.dataset.tip = label;
        if (!visible && group === focusGroup) toggle.focus({ preventScroll: true });
      }
      list.replaceChildren();
      for (const signal of signalRows(this.current[group], this.previous[group], this.changedFirst)) {
        count += 1;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "signal-block";
        button.dataset.signalId = signal.id;
        button.dataset.changed = String(signal.changed);
        button.dataset.filled = String(!["0", "false", ""].includes(signal.value));
        const text = `${signal.name} = ${signal.value}`;
        button.dataset.tip = text;
        button.setAttribute("aria-label", signal.changed ? this.t("signals.changed", { signal: text }) : text);
        const show = () => { this.inspected = `${group}:${signal.id}`; this.dom.detail.textContent = text; };
        button.addEventListener("pointerenter", show);
        button.addEventListener("focus", show);
        button.addEventListener("click", () => {
          this.selected = `${group}:${signal.id}`;
          show();
        });
        if ((this.inspected ?? this.selected) === `${group}:${signal.id}`) selected = text;
        list.appendChild(button);
        if (visible && group === focusGroup && focused === signal.id) focusTarget = button;
      }
    }
    focusTarget?.focus({ preventScroll: true });
    if (scroll) scroll.scrollTop = scrollTop;
    const allHidden = GROUPS.every((group) => !this.visible[group]);
    if (scroll) scroll.hidden = allHidden;
    const note = this.dom.root?.querySelector(".signal-all-hidden");
    if (note) note.hidden = !allHidden;
    this.dom.empty.hidden = count > 0 || allHidden;
    this.dom.detail.textContent = selected ?? this.t("signals.inspect");
  }
}
