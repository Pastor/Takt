// Подсветка прогона: что горит на листе схемы по адресам экземпляров.
//
// # Правило сопоставления
//
// Эталон отдаёт активные состояния с адресом экземпляра: путь от корня
// сегментами `{ owner, step, model }` - состояние-владелец реализации, номер
// листа её выражения слева направо (с единицы) и модель этого листа; `model` и
// `state` - узел, `done` - шаг завершён.
//
// - **Лист модели** `M` горит состоянием `S`, если есть адрес с моделью `M` и
//   состоянием `S`; число экземпляров - число таких адресов. Корневой лист - по
//   адресам с пустым путём.
// - **Лист композиции** состояния `owner` модели `M` горит шагом `k`, если в пути
//   адреса стоит сегмент `{ owner, step: k }`, а экземпляр до него - модели `M`
//   (у корневого листа сегмент первый). Номер листа переводится в узел листа по
//   порядку обхода выражения - тот же порядок, что у эталона. Модель в сверке
//   нужна: одно имя состояния-владельца бывает у разных моделей. Если при
//   входе выбран экземпляр владельца, сверяется весь префикс до этого сегмента.
// - **Следующий шаг** ожидается, когда все шаги, откуда в него ведут рёбра,
//   горят и завершены: у цепочки это предыдущий шаг, у параллели - все её ветви.
// - Достижимые - цели рёбер из горящих узлов, как у листа модели.
//
// Правило одно на страницу и на экспорт проекта; знания о языке здесь нет.

/** Место листа: чей он и где стоит. */
export function placeOf(sheet, graph) {
  const path = sheet.path ?? sheet.ownerPath;
  return {
    root: path === "/",
    model: sheet.instancePath?.at(-1)?.model ?? graph?.sheets?.find((s) => s.path === path)?.name ?? null,
    owner: sheet.path === null ? sheet.owner : null,
    ...(sheet.instancePath ? { instancePath: sheet.instancePath } : {}),
  };
}

/**
 * Экземпляры листов выражения владельца: номер листа -> адреса под ним.
 *
 * `own` - адреса самого экземпляра листа (его узел), `all` - все адреса под ним,
 * включая вложенные реализации.
 *
 * @param {object[]} active адреса такта
 * @param {{root: boolean, model: string|null, instancePath?: object[]}} place чей владелец
 * @param {string} owner состояние-владелец
 * @returns {Map<number, {own: object[], all: object[]}>}
 */
export function stepsOf(active, place, owner) {
  const out = new Map();
  const prefix = place.instancePath;
  for (const address of active ?? []) {
    const path = address.path ?? [];
    const at = prefix ? prefix.length : path.findIndex((segment, i) =>
      segment.owner === owner && (place.root ? i === 0 : i > 0 && path[i - 1].model === place.model),
    );
    if (prefix && (path[at]?.owner !== owner || !prefix.every((segment, i) => {
      const actual = path[i];
      return segment.owner === actual.owner && segment.step === actual.step && segment.model === actual.model;
    }))) continue;
    if (at < 0) continue;
    const step = path[at].step;
    if (!out.has(step)) out.set(step, { own: [], all: [] });
    const group = out.get(step);
    group.all.push(address);
    if (path.length === at + 1) group.own.push(address);
  }
  return out;
}

/** Состояния экземпляра листа: его узла, а у свёрнутой модели - вложенных. */
export function statesOf(group) {
  const from = group?.own.length ? group.own : (group?.all ?? []);
  return new Set(from.map((a) => a.state));
}

/** Завершён ли экземпляр листа. */
function doneOf(group) {
  const from = group.own.length ? group.own : group.all;
  return from.length > 0 && from.every((a) => a.done);
}

/**
 * Что горит на листе.
 *
 * @param {{path: string|null, nodes: object[], edges: object[]}} sheet лист холста
 * @param {{active: object[], next: string[][]}} run последний такт
 * @param {{root: boolean, model: string|null, owner: string|null}} place `placeOf`
 * @returns {{running: Set<string>, expected: Set<string>, reachable: Set<string>,
 *   nextEdges: Set<string>, counts: Map<string, number>}}
 */
export function sheetRun(sheet, run, place) {
  const active = run?.active ?? [];
  const counts = new Map();
  let expected = new Set();
  let nextEdges = new Set();
  if (sheet.path === null) {
    const steps = stepsOf(active, place, place.owner);
    const done = new Set();
    for (const [step, group] of steps) {
      const node = sheet.nodes[step - 1];
      if (!node) continue;
      counts.set(node.name, Math.max(1, group.own.length));
      if (doneOf(group)) done.add(node.name);
    }
    for (const node of sheet.nodes) {
      if (counts.has(node.name)) continue;
      const into = sheet.edges.filter((e) => e.to === node.name);
      if (into.length > 0 && into.every((e) => counts.has(e.from) && done.has(e.from))) {
        expected.add(node.name);
        for (const edge of into) nextEdges.add(edge.key);
      }
    }
  } else {
    for (const address of active) {
      const mine = place.root ? (address.path ?? []).length === 0 : address.model === place.model;
      if (mine && (!place.instancePath || samePath(address.path ?? [], place.instancePath))) counts.set(address.state, (counts.get(address.state) ?? 0) + 1);
    }
    const pairs = (run?.next ?? []).filter((pair) => counts.has(pair[0]));
    expected = new Set(pairs.map((pair) => pair[1]).filter((name) => !counts.has(name)));
    const keyed = new Set(pairs.map((pair) => `${pair[0]}\u0000${pair[1]}`));
    nextEdges = new Set(sheet.edges.filter((e) => keyed.has(`${e.from}\u0000${e.to}`)).map((e) => e.key));
  }
  const taken = (run?.transitions ?? []).filter(event =>
    (place.root ? event.path.length === 0 : event.model === place.model) &&
    (!place.instancePath || samePath(event.path, place.instancePath)));
  const firedEdges = new Set(sheet.path === null ? [] : sheet.edges.filter(edge =>
    taken.some(event => event.from === edge.from && event.to === edge.to)).map(edge => edge.key));
  const checked = (run?.checks ?? []).filter(check => check.result === true &&
    (place.root ? check.path.length === 0 : check.model === place.model) &&
    (!place.instancePath || samePath(check.path, place.instancePath)));
  const checkedEdges = new Set(sheet.path === null ? [] : sheet.edges.filter(edge =>
    checked.some(check => check.from === edge.from && check.to === edge.to && (edge.members ?? [edge]).some(member => !member.cond || check.guard === member.cond))).map(edge => edge.key));
  const running = new Set(counts.keys());
  const reachable = new Set(
    sheet.edges
      .filter((e) => running.has(e.from))
      .map((e) => e.to)
      .filter((name) => !running.has(name) && !expected.has(name)),
  );
  return { running, expected, reachable, nextEdges, firedEdges, checkedEdges, counts };
}

/**
 * Экземпляр за квадратом узла, реализованным одной моделью: его адреса.
 *
 * На листе композиции квадрат - шаг выражения, и номер листа - его место в
 * списке узлов; на листе модели - состояние, реализованное моделью, то есть
 * единственный лист своего выражения.
 */
export function squareInstance(sheet, node, active, place) {
  if (sheet.path === null) {
    const step = sheet.nodes.findIndex((n) => n.name === node.name) + 1;
    return stepsOf(active, place, place.owner).get(step) ?? null;
  }
  return stepsOf(active, place, node.name).get(1) ?? null;
}

/**
 * Текст плашки: активные внутренние состояния подписью автора, если она есть,
 * иначе именем (у шага композиции - именем его модели); у параллели их несколько,
 * через запятую.
 *
 * @param {{name: string, alias?: string, model?: string}[]} nodes узлы внутреннего листа
 * @param {Set<string>} running какие из них горят
 */
export function innerLabel(nodes, running) {
  return nodes
    .filter((node) => running.has(node.name))
    .map((node) => node.alias || node.model || node.name)
    .join(", ");
}

/**
 * Плашка квадрата композиции: каждый идущий шаг со своим состоянием -
 * `Engine#2: Idle, Engine#3: Moving`; один идущий шаг - одно состояние, без имени
 * шага.
 *
 * @param {{name: string, alias?: string}[]} steps узлы листа композиции по порядку
 * @param {Map<number, object>} groups `stepsOf` владельца квадрата
 * @param {(step: object, group: object) => string} stateLabel текст состояния шага
 */
export function stepsLabel(steps, groups, stateLabel) {
  const shown = [...groups.keys()]
    .sort((a, b) => a - b)
    .filter((step) => steps[step - 1])
    .map((step) => ({ node: steps[step - 1], text: stateLabel(steps[step - 1], groups.get(step)) }))
    .filter((item) => item.text !== "");
  if (shown.length === 1) return shown[0].text;
  return shown.map((item) => `${item.node.alias || item.node.name}: ${item.text}`).join(", ");
}

function samePath(a, b) {
  return a.length === b.length && a.every((segment, i) =>
    segment.owner === b[i].owner && segment.step === b[i].step && segment.model === b[i].model);
}
