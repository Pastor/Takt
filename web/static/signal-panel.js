import { editable, fieldValue, inputRequest } from "./sim-panel.js";
import { normalizeSignalHeight, remember, setting, UI_KEYS } from "./shell.js";
import { SignalExplorer } from "./signal-explorer.js";

// Наблюдение сигналов: ячейка адресуется ID экземпляра, а не подписью.
const GROUPS = ["inputs", "outputs", "variables"];

function inputType(port, t) {
  return port.kind === "duration" ? `${port.type} (${t("simPanel.millis")})` : port.type;
}

/** Изменения только соседнего такта, стабильный порядок внутри обеих групп. */
export function signalRows(current = [], previous = [], changedFirst = false) {
  const before = new Map(previous.map((signal) => [signal.id, signal.value]));
  const rows = current.map((signal) => ({
    ...signal,
    changed: before.has(signal.id) && before.get(signal.id) !== signal.value,
  }));
  return changedFirst ? [...rows.filter((s) => s.changed), ...rows.filter((s) => !s.changed)] : rows;
}

/** Блоки сигналов: наблюдение и ввод в отдельный входной экземпляр. */
export class SignalPanel {
  constructor(dom, { t, height = 16, storage, send, history, onSelect }) {
    this.dom = dom;
    if (dom.root && dom.area && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        dom.root.style.maxHeight = `${Math.max(144, dom.area.clientHeight - 56)}px`;
        dom.root.style.maxWidth = `min(100%, ${Math.max(0, dom.area.clientWidth - 16)}px)`;
      }).observe(dom.area);
    }
    this.t = t;
    this.send = send;
    this.editing = null;
    this.inputSeq = 0;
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
        if (group === "inputs") this.closeInput(false);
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
    if (history && dom.root) this.explorer = new SignalExplorer(this, { history, onSelect });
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
    this.closeInput(false);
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
    if (this.editing && !(current.inputs ?? []).some(signal => signal.id === this.editing.signal.id)) this.closeInput(false);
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
      // Такты не пересоздают поле под руками: текст и фокус принадлежат вводу.
      if (group === "inputs" && this.editing) {
        count += this.current.inputs?.length ?? 0;
        continue;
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
        if (group === "inputs") {
          button.addEventListener("dblclick", () => this.openInput(signal, button));
          button.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === "F2") {
              event.preventDefault();
              this.openInput(signal, button);
            }
          });
        }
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
    this.dom.detail.textContent = this.editing?.error || (this.editing
      ? this.t("signals.editing", { name: this.editing.signal.name, type: inputType(this.editing.signal.field, this.t) })
      : selected ?? this.t("signals.inspect"));
    this.explorer?.render();
  }

  /** Двойной щелчок либо Enter открывает ввод внутри блока входного сигнала. */
  openInput(signal, button) {
    if (this.readOnly) return;
    if (!this.send || !signal.field || !editable(signal.field)) {
      this.dom.detail.textContent = this.t("simPanel.notEditable", { name: signal.name });
      return;
    }
    this.closeInput(false);
    const input = document.createElement("input");
    input.type = "text";
    input.className = "signal-input sim-io-field";
    input.value = signal.edit_value ?? signal.value;
    input.dataset.signalId = signal.id;
    input.setAttribute("aria-label", this.t("signals.editValue", { name: signal.name, type: inputType(signal.field, this.t) }));
    input.setAttribute("aria-describedby", this.dom.detail.id);
    input.setAttribute("aria-invalid", "false");
    const edit = { signal, input, error: "", lastRequest: 0, lastValue: input.value };
    this.editing = edit;
    this.dom.root?.classList.add("signal-editing");
    const commit = () => {
      const unchanged = input.value === edit.lastValue;
      if (unchanged) {
        edit.error = "";
        input.setAttribute("aria-invalid", "false");
        this.dom.detail.textContent = this.t("signals.editing", { name: signal.name, type: inputType(signal.field, this.t) });
        return true;
      }
      const parsed = fieldValue({ ...signal.field, label: signal.name }, input.value.trim());
      if ("key" in parsed) {
        edit.error = this.t(parsed.key, parsed.params);
        input.setAttribute("aria-invalid", "true");
        this.dom.detail.textContent = edit.error;
        return false;
      }
      edit.error = "";
      input.setAttribute("aria-invalid", "false");
      edit.lastValue = input.value;
      edit.lastRequest = ++this.inputSeq;
      this.send(inputRequest(signal.field, parsed.value), edit.lastRequest);
      this.dom.detail.textContent = this.t("signals.editing", { name: signal.name, type: inputType(signal.field, this.t) });
      return true;
    };
    input.addEventListener("input", commit);
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (commit()) this.closeInput();
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.closeInput();
      }
      event.stopPropagation();
    });
    input.addEventListener("blur", () => {
      if (this.editing === edit) this.closeInput(false);
    });
    input.addEventListener("pointerdown", event => event.stopPropagation());
    button.replaceWith(input);
    input.focus({ preventScroll: true });
    input.select();
    this.dom.detail.textContent = this.t("signals.editing", { name: signal.name, type: inputType(signal.field, this.t) });
  }

  /** Уже принятый live-ввод не откатывается закрытием поля. */
  closeInput(focus = true) {
    const edit = this.editing;
    if (!edit) return;
    this.editing = null;
    this.dom.root?.classList.remove("signal-editing");
    this.render();
    if (focus) {
      const target = [...this.dom.inputs.querySelectorAll("button")].find(node => node.dataset.signalId === edit.signal.id);
      target?.focus({ preventScroll: true });
    }
  }

  /** Отказ относится к последней отправке, старый ответ новый текст не портит. */
  inputResult(message) {
    const edit = this.editing;
    if (!edit || message.inputId !== edit.lastRequest || message.signalEpoch !== this.epoch) return;
    if (message.type === "inputsRefused") {
      edit.lastValue = null;
      edit.error = message.message || this.t("simPanel.notEditable", { name: edit.signal.name });
      edit.input.setAttribute("aria-invalid", "true");
      this.dom.detail.textContent = edit.error;
    }
  }

}
