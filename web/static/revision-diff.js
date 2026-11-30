// Сравнение текста: локальная версия слева (-), прочитанная серверная справа (+).
// Концы строк сохраняются, поэтому отсутствие последнего LF тоже видно.
const lines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Построчный diff с ограниченной памятью; большие замены показываются целиком. */
export function diffLines(local, server) {
  const a = lines(local), b = lines(server);
  let first = 0, endA = a.length, endB = b.length;
  while (first < endA && first < endB && a[first] === b[first]) first++;
  while (endA > first && endB > first && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const result = a.slice(0, first).map(text => ({ kind: "same", text }));
  const n = endA - first, m = endB - first;
  if ((n + 1) * (m + 1) > 250000) {
    for (let i = first; i < endA; i++) result.push({ kind: "local", text: a[i] });
    for (let j = first; j < endB; j++) result.push({ kind: "server", text: b[j] });
  } else {
    const width = m + 1, table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = a[first + i] === b[first + j]
        ? 1 + table[(i + 1) * width + j + 1]
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[first + i] === b[first + j]) {
        result.push({ kind: "same", text: a[first + i++] }); j++;
      } else if (i < n && (j === m || table[(i + 1) * width + j] >= table[i * width + j + 1])) {
        result.push({ kind: "local", text: a[first + i++] });
      } else result.push({ kind: "server", text: b[first + j++] });
    }
  }
  return result.concat(a.slice(endA).map(text => ({ kind: "same", text })));
}

/** Владеет снимком сравнения и игнорирует ответы закрытого/сменённого конфликта. */
export class RevisionComparison {
  constructor(root, { read, t, download }) {
    this.root = root; this.read = read; this.t = t; this.download = download;
    this.current = null;
  }

  clear() {
    this.current = null;
    this.root.replaceChildren();
  }

  async open(snapshot) {
    const current = { ...snapshot, status: "loading" };
    this.current = current;
    this.render();
    try {
      const server = await this.read(current.project, current.file);
      if (this.current !== current) return;
      if (typeof server.text !== "string" || !Number.isSafeInteger(server.revision)) throw new Error("invalid file response");
      Object.assign(current, { status: "ready", server: server.text, actual: server.revision });
    } catch {
      if (this.current !== current) return;
      current.status = "failed";
    }
    this.render();
  }

  exportLocal() {
    if (this.current) this.download(this.current.file, this.current.local, "text/plain;charset=utf-8");
  }

  render() {
    const s = this.current, t = this.t, doc = this.root.ownerDocument;
    this.root.replaceChildren();
    const add = (parent, tag, text, className) => {
      const node = doc.createElement(tag);
      node.textContent = text;
      if (className) node.className = className;
      parent.append(node); return node;
    };
    add(this.root, "p", `${s.file} · ${t("account.compareLocal", { revision: s.seen ?? "?" })}`);
    const columns = add(this.root, "div", "", "revision-columns");
    const mine = add(columns, "section", "");
    add(mine, "h3", t("account.compareLocal", { revision: s.seen ?? "?" }));
    add(mine, "pre", s.local, "revision-local");
    const theirs = add(columns, "section", "");
    add(theirs, "h3", s.status === "ready" ? t("account.compareServer", { revision: s.actual }) : (s.status === "loading" ? t("account.compareLoading") : t("account.compareFailed")));
    if (s.status !== "ready") return;
    add(theirs, "pre", s.server, "revision-server");
    add(this.root, "h3", t("account.compareDiff"));
    const diff = add(this.root, "pre", "", "revision-lines");
    if (s.local === s.server) add(diff, "span", t("account.compareEqual"));
    else for (const line of diffLines(s.local, s.server)) {
      const prefix = { same: "  ", local: "- ", server: "+ " }[line.kind];
      add(diff, "span", prefix + line.text + (line.text.endsWith("\n") ? "" : `\n\\ ${t("account.compareNoLF")}\n`), `revision-${line.kind}`);
    }
  }
}
