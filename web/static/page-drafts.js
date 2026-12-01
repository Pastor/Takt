// Аварийные снимки живут только в этой странице: reload их уничтожает.
// Личность передаётся явно: во время storage-event API уже принадлежит B.
export class PageDrafts {
  #owners = new Map();

  keep(owner, record) {
    if (!owner) return;
    let files = this.#owners.get(owner);
    if (!files) this.#owners.set(owner, files = new Map());
    files.set(JSON.stringify([record.project, record.file]), structuredClone({
      ...record, savedAt: Date.now(),
    }));
  }

  load(owner, project, file) {
    const record = this.#owners.get(owner)?.get(JSON.stringify([project, file]));
    return record ? structuredClone(record) : null;
  }

  list(owner) {
    return [...(this.#owners.get(owner)?.values() ?? [])].map(record => structuredClone(record));
  }

  forget(owner, project, file) {
    const files = this.#owners.get(owner);
    files?.delete(JSON.stringify([project, file]));
    if (files?.size === 0) this.#owners.delete(owner);
  }

  get pending() { return this.#owners.size > 0; }
}
