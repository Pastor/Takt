// Текущие результаты проверок и ограниченная история принадлежат разным наборам.
// Запрос хранит контекст до начала работы: поздний ответ попадает только в историю.

export function sameDiagnostic(a, b) {
  return a.code === b.code && a.message === b.message &&
    (a.severity ?? "error") === (b.severity ?? "error") &&
    a.range?.start_line === b.range?.start_line &&
    a.range?.start_character === b.range?.start_character;
}

export class Diagnostics {
  constructor() {
    this.context = null;
    this.revision = 0;
    this.sequence = 0;
    this.latest = new Map();
    this.completed = new Map();
    this.pending = new Set();
    this.history = [];
    this.keep = 500;
    this.cleared = false;
  }

  /** files входят в ревизию: изменение импортированной модели меняет результат. */
  activate({ model, kind, source, files, target, args }) {
    const sourceKey = JSON.stringify([model, kind, source, Object.entries(files).sort()]);
    const key = JSON.stringify([sourceKey, target, args]);
    if (this.context?.key === key) return false;
    if (this.context?.sourceKey !== sourceKey) this.revision++;
    this.context = Object.freeze({ key, sourceKey, model, kind, target, args, revision: this.revision });
    this.latest.clear();
    this.completed.clear();
    this.cleared = false;
    return true;
  }

  begin(kind) {
    const request = Object.freeze({ id: ++this.sequence, kind, context: this.context });
    this.latest.set(kind, request);
    this.pending.add(request);
    return request;
  }

  complete(request, items, time = new Date().toISOString()) {
    // Повторная доставка не должна удваивать историю или восстанавливать очищенное.
    if (!this.pending.delete(request)) return false;
    const record = Object.freeze({ ...request, items: structuredClone(items), time });
    this.history.push(record);
    this.trim();
    if (request.context !== this.context || this.latest.get(request.kind) !== request) return false;
    this.completed.set(request.kind, record);
    this.cleared = false;
    return true;
  }

  current() {
    const items = [];
    for (const record of this.completed.values()) {
      for (const item of record.items) {
        if (!items.some(shown => sameDiagnostic(shown, item))) items.push(item);
      }
    }
    return items;
  }

  last() {
    return [...this.completed.values()].sort((a, b) => b.id - a.id)[0] ?? null;
  }

  stale(record) {
    return record.context !== this.context || this.latest.get(record.kind)?.id !== record.id;
  }

  clear() {
    this.completed.clear();
    this.latest.clear();
    this.cleared = true;
  }

  trim() {
    // Единица лимита - запись проверки (с её диагностическими кодами и метаданными).
    this.history.splice(0, Math.max(0, this.history.length - this.keep));
  }
}
