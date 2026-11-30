// Порядок и зависимости композиции. Данные считает компилятор, не геометрия.
// Имена автора вставляются только текстовыми узлами.

/** Адрес, совпадающий с сегментами реальной трассы. */
export function instanceAddress(path = []) {
  return path.length ? path.map(s => `${s.owner}[${s.step}]:${s.model}`).join("/") : "/";
}

/** Экземпляры под выбранным владельцем, включая вложенные композиции. */
export function instancesOf(execution, sheet) {
  const prefix = sheet.instancePath ?? [];
  return (execution?.instances ?? []).filter(instance =>
    prefix.every((part, i) => instance.path[i]?.owner === part.owner && instance.path[i]?.step === part.step && instance.path[i]?.model === part.model)
    && instance.path[prefix.length]?.owner === sheet.owner);
}

function text(tag, value, cls = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = value;
  return node;
}

/** Доступная таблица в легенде, с переносами по ширине её полки/колонки. */
export function paintExecution(container, { t, sheet, execution }) {
  if (!sheet.owner) return;
  const section = document.createElement("section");
  section.className = "execution";
  section.setAttribute("aria-label", t("execution.title"));
  section.appendChild(text("div", t("execution.title"), "legend-title"));
  if (!execution || execution.unavailable) {
    section.appendChild(text("p", t("execution.unavailable", { code: execution?.unavailable ?? "?" })));
    container.appendChild(section);
    return;
  }
  section.appendChild(text("p", t("execution.explain")));
  const instances = instancesOf(execution, sheet);
  const table = document.createElement("table");
  table.setAttribute("aria-label", t("execution.title"));
  const header = document.createElement("thead");
  const head = document.createElement("tr");
  for (const [index, label] of [t("execution.number"), t("execution.address"), t("execution.access")].entries()) {
    const th = text("th", label); th.scope = "col";
    if (index === 0) th.setAttribute("aria-label", t("execution.order"));
    head.appendChild(th);
  }
  header.appendChild(head); table.appendChild(header);
  const body = document.createElement("tbody");
  for (const [index, instance] of instances.entries()) {
    const row = document.createElement("tr");
    row.dataset.instance = instance.id;
    row.appendChild(text("td", String(index + 1)));
    const address = document.createElement("td");
    address.appendChild(text("code", instanceAddress(instance.path)));
    for (const gate of instance.when) address.appendChild(text("div", gate.kind === "state" ? t("execution.gate.state", gate) : t("execution.gate.chain", gate), "execution-gate"));
    row.appendChild(address);
    const access = document.createElement("td");
    for (const [values, label] of [
      [instance.reads, t("execution.reads", {names: instance.reads.join(", ")})],
      [instance.writes, t("execution.writes", {names: instance.writes.join(", ")})],
      [instance.observes, t("execution.observes", {names: instance.observes.join(", ")})],
    ]) if (values.length) access.appendChild(text("div", label));
    const links = execution.dependencies.filter(d => d.to === instance.id);
    for (const link of links) {
      const writer = execution.instances.find(i => i.id === link.from);
      const readerIndex = execution.instances.indexOf(instance);
      const writerIndex = execution.instances.indexOf(writer);
      const nested = link.from === "/" || instance.id === "/" || link.from.startsWith(instance.id + "/") || instance.id.startsWith(link.from + "/");
      const params = { from: link.from, resource: link.resource };
      const relation = link.kind === "read" ? t("execution.link.read", params) : t("execution.link.state", params);
      const timing = nested ? t("execution.timing.nested") : writerIndex < readerIndex ? t("execution.timing.before") : t("execution.timing.after");
      access.appendChild(text("div", `${relation} ${timing}`));
    }
    for (const reason of instance.unknown) {
      const [kind, ...name] = reason.split(":");
      const params = {name: name.join(":")};
      const label = {
        assembly: t("execution.reason.assembly"), extern: t("execution.reason.extern", params),
        state: t("execution.reason.state", params), unresolved: t("execution.reason.unresolved"),
        "address-alias": t("execution.reason.addressAlias"),
      }[kind] ?? reason;
      access.appendChild(text("div", t("execution.unknown", { reason: label }), "execution-unknown"));
    }
    if (!access.childNodes.length) access.appendChild(text("div", t("execution.none")));
    row.appendChild(access); body.appendChild(row);
  }
  table.appendChild(body); section.appendChild(table);
  section.appendChild(text("p", t("execution.scope")));
  if (!instances.length) section.appendChild(text("p", t("execution.empty")));
  container.appendChild(section);
}
