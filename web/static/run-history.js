// История хранит снимки эталона отдельно от живой сессии и записи сценария.
export const HISTORY_LIMITS = Object.freeze({ frames: 500, bytes: 16 * 1024 * 1024 });

/**
 * @typedef {object} HistoryFrame
 * @property {number} tick Номер выполненного такта сессии, с единицы.
 * @property {object[]} active Адресованные активные состояния эталона.
 * @property {object[]} transitions Сработавшие переходы: path, model, from, to, predicate.
 * @property {object[]} checks Реально проверенные guard с сохранёнными значениями.
 * @property {string[][]} next Ожидаемые переходы живого режима.
 * @property {Object<string, string>} values Отображаемые значения портов.
 * @property {object} signals Входы, выходы и переменные с ID экземпляров.
 * @property {object} previous_signals Снимок перед тактом для отметки изменения.
 */

/** Неизменяемые кадры; выбор не возвращается в Worker и не меняет прогон. */
export class RunHistory {
  constructor({ frames = HISTORY_LIMITS.frames, bytes = HISTORY_LIMITS.bytes } = {}) {
    if (!Number.isInteger(frames) || frames < 1 || !Number.isFinite(bytes) || bytes < 1) throw new RangeError("Invalid history limits");
    this.limits = { frames, bytes };
    this.clear();
  }

  clear(epoch = this.epoch) {
    this.epoch = epoch;
    this.frames = [];
    this.bytes = 0;
    this.selectedTick = null;
    this.latest = null;
    this.dropped = 0;
  }

  /**
   * Новый кадр с номером такта сессии. Устаревшие ответы отбрасываются.
   * @param {HistoryFrame} frame
   */
  append(frame, epoch = this.epoch) {
    if (epoch !== this.epoch) return false;
    const snapshot = freeze(structuredClone(frame));
    const bytes = JSON.stringify(snapshot).length * 2;
    this.latest = snapshot;
    this.frames.push({ frame: snapshot, bytes });
    this.bytes += bytes;
    while (this.frames.length > this.limits.frames || this.bytes > this.limits.bytes) {
      this.bytes -= this.frames.shift().bytes;
      this.dropped++;
    }
    if (this.selectedTick !== null && !this.get(this.selectedTick)) this.live();
    return true;
  }

  get(tick) { return this.frames.find(item => item.frame.tick === tick)?.frame ?? null; }
  list() { return this.frames.map(item => item.frame); }
  select(tick) {
    if (!this.get(tick)) return false;
    this.selectedTick = tick;
    return true;
  }
  live() { this.selectedTick = null; }
  get historical() { return this.selectedTick !== null; }
  get current() { return this.get(this.selectedTick) ?? this.latest; }
}

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

/** Панель использует те же контролы и пару выбора, что журнал и панели схемы. */
export class HistoryPanel {
  constructor(dom, { history, t, onChange }) {
    this.dom = dom;
    this.history = history;
    this.t = t;
    this.onChange = onChange;
    dom.select.addEventListener("change", () => {
      if (dom.select.value === "live") history.live();
      else history.select(Number(dom.select.value));
      onChange();
    });
    dom.live.addEventListener("click", () => { history.live(); onChange(); });
    this.render();
  }

  render() {
    const { history, dom, t } = this;
    const option = (value, text) => {
      const node = document.createElement("option");
      node.value = value;
      node.textContent = text;
      return node;
    };
    dom.select.replaceChildren(option("live", t("history.live")), ...history.list().map(frame => option(String(frame.tick), t("history.tick", { tick: frame.tick }))));
    dom.select.value = history.historical ? String(history.selectedTick) : "live";
    dom.live.disabled = !history.historical;
    dom.root.dataset.history = String(history.historical);
    dom.status.textContent = history.historical
      ? t("history.viewing", { tick: history.selectedTick }) : t("history.live");
    if (dom.events) {
      dom.events.hidden = !history.historical;
      const transitions = history.current?.transitions ?? [];
      dom.events.textContent = transitions.length ? transitions.map(event => {
        const address = event.path.map(segment => `${segment.owner}/${segment.model}#${segment.step}`).join(" / ") || event.model || "/";
        return `${address}: ${event.from} → ${event.to}${event.predicate ? ` (${event.predicate})` : ""}`;
      }).join("; ") : t("history.noTransitions");
    }
    dom.limit.textContent = t("history.retained", { count: history.frames.length, dropped: history.dropped });
  }
}
