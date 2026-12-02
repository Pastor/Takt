// Разговор страницы с сервером проектов.
//
// # Что здесь есть и чего нет
//
// Только транспорт: пара токенов, их обновление и вызовы ручек. Правил доступа здесь
// нет ни строки - кому что можно, решает сервер, и ответ он называет словом (`level`).
// Заведи проверку здесь - правило стало бы жить в двух местах и разошлось бы при первой
// правке.
//
// # Токены
//
// Access живёт час, refresh - непрозрачная строка, одноразовая. Оба лежат в
// `localStorage`: страница переживает перезагрузку, и заново входить после каждого
// обновления сборки автор не должен.
//
// Обновление пары идёт **один раз на несколько запросов сразу**: refresh одноразовый, и
// две параллельные попытки погасили бы семейство - то есть выкинули бы автора из сессии
// ровно в тот момент, когда он сохраняет работу.

/** Ключ хранилища пары. Версия в имени: форма записи ещё может измениться. */
const KEY = "takt.session.v1";

/** Кто вошёл и с какой парой. */
let session = null;
let sessionEpoch = 0;
const sessionListeners = new Set();

/** Уведомляет настройку аккаунта при входе, выходе и смене сессии. */
export function onSessionChange(listener) {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

function changedSession() {
  sessionEpoch += 1;
  refreshing = null;
  for (const listener of sessionListeners) listener();
}

/** Личная палитра; id пользователя задаёт только сервер по токену. */
export function syntaxPalette() { return call("me/syntax-palette"); }
export function saveSyntaxPalette(syntax_palette) {
  return call("me/syntax-palette", { method: "PUT", body: { syntax_palette } });
}

/** Обновление пары, если оно уже идёт: второго не заводим. */
let refreshing = null;

/** Корень API. Ставится страницей: за прокси он с префиксом. */
let root = "/";

/** Способ сходить на сервер. Подменяется проверками. */
let get = (...args) => fetch(...args);

/** Хранилище пары. Подменяется проверками. */
let store = null;

/**
 * Настраивает клиента.
 *
 * @param {{root?: string, fetch?: typeof fetch, storage?: Storage}} options
 */
export function configure(options = {}) {
  if (options.root) root = options.root;
  if (options.fetch) get = options.fetch;
  store = options.storage ?? null;
  const next = read();
  if (JSON.stringify(next) === JSON.stringify(session)) return;
  session = next;
  changedSession();
}

/** Проверка исходной сессии для локальной асинхронной работы до запроса. */
export function sessionGuard() {
  const owner = sessionEpoch;
  return () => owner === sessionEpoch;
}

/** Кто вошёл; `null` - никто. */
export function who() {
  return session
    ? { login: session.login, role: session.role, has_password: session.has_password ?? true }
    : null;
}

/** Обновляет сведения о себе - после того, как они могли измениться. */
export async function refreshMe() {
  if (!session) return null;
  const owner = sessionEpoch;
  const me = await call("me");
  if (sessionEpoch !== owner) return null;
  session.login = me.login;
  session.role = me.role;
  session.has_password = me.has_password ?? true;
  remember(session);
  // Занятое место в сеанс не кладётся: оно меняется каждой записью, и хранимое
  // число врало бы до следующего вопроса.
  return { ...who(), used_bytes: me.used_bytes, quota_bytes: me.quota_bytes };
}

/** Вошли ли мы. */
export function signed() {
  return session !== null;
}

/**
 * Заводит учётную запись и входит ею же.
 *
 * @returns {Promise<{login: string, role: string}>}
 */
export async function register(login, password) {
  return await enter("register", { login, password });
}

/** Входит существующей записью. */
export async function signIn(login, password) {
  return await enter("token", { grant_type: "password", login, password });
}

/**
 * Выходит: гасит refresh на сервере и забывает пару здесь.
 *
 * Пара забывается **в любом случае**, даже если сервер не ответил: иначе
 * "выйти" на неработающей сети оставляло бы автора внутри.
 */
export async function signOut() {
  const token = session?.refresh;
  session = null;
  remember(null);
  changedSession();
  if (!token) return;
  try {
    await call("revoke", { method: "POST", body: { refresh_token: token } }, false);
  } catch {
    // Сервер недоступен - пара всё равно забыта здесь.
  }
}

/**
 * Настроенные площадки входа.
 *
 * Страница рисует кнопки **только по этому ответу**: своего списка площадок
 * у неё нет и быть не должно - второй список разошёлся бы с первым молча (тот
 * же приём, что "нет списка ключевых слов Takt в вебе").
 */
export async function oauthProviders() {
  return await call("oauth/providers", {}, false);
}

/** Меняет ticket площадки на пару токенов. */
export async function oauthComplete(ticket, login) {
  const owner = sessionEpoch;
  const pair = await call(
    "oauth/complete",
    { method: "POST", body: login ? { ticket, login } : { ticket } },
    false,
  );
  if (owner !== sessionEpoch) throw named({ key: "api.sessionChanged" });
  session = {
    access: pair.access_token,
    refresh: pair.refresh_token,
    login: pair.login ?? "",
    role: "user",
  };
  remember(session);
  changedSession();
  return pair;
}

/** Связанные со мной площадки. */
export async function oauthIdentities() {
  return await call("oauth/identities");
}

/** Отвязывает площадку. */
export async function oauthUnlink(provider) {
  return await call(`me/identities/${encodeURIComponent(provider)}`, { method: "DELETE" });
}

/** Задаёт пароль записи, у которой его не было. */
export async function setPassword(password) {
  return await call("me/password", { method: "PUT", body: { password } });
}

/** Корень API - страница строит по нему адрес перехода на площадку. */
export function apiRoot() {
  return root;
}

/**
 * Витрина открытых проектов: список и поиск.
 *
 * Токен не нужен: открытый проект открыт и для того, у кого учётной записи
 * нет вовсе. Курсор приходит от сервера и уходит обратно как есть: своей
 * арифметики страниц у страницы нет - где остановиться, помнит `showcase.js`.
 */
export async function showcase(query, cursor) {
  const search = new URLSearchParams();
  if (query) search.set("q", query);
  if (cursor) search.set("cursor", cursor);
  const tail = search.toString();
  return await call(`public${tail ? `?${tail}` : ""}`, {}, false);
}

/**
 * Забирает архив проекта.
 *
 * Не ссылкой, а запросом: у закрытого проекта архив требует токена, а
 * обычная ссылка заголовков не несёт. Возвращаются байты - страница сама
 * отдаёт их как файл.
 */
export async function archive(id, target) {
  const epoch = sessionEpoch;
  const search = target ? `?target=${encodeURIComponent(target)}` : "";
  const headers = {};
  if (session?.access) headers.authorization = `Bearer ${session.access}`;
  const response = await get(`${root}api/projects/${encodeURIComponent(id)}/archive${search}`, {
    method: "GET",
    headers,
  });
  if (!response.ok) {
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    throw sessionFailure(epoch, response.status, body);
  }
  const bytes = await response.arrayBuffer();
  requireSession(epoch);
  return bytes;
}

/** Загружает проект из архива. */
export async function importArchive(bytes) {
  const epoch = sessionEpoch;
  const headers = { "content-type": "application/zip" };
  if (session?.access) headers.authorization = `Bearer ${session.access}`;
  const response = await get(`${root}api/projects/import`, {
    method: "POST",
    headers,
    body: bytes,
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) throw sessionFailure(epoch, response.status, body);
  requireSession(epoch);
  return body;
}

/** Мои проекты и выданные мне, каждый со своим уровнем. */
export async function projects() {
  return await call("projects");
}

/** Заводит проект. */
export async function create(name, description = "") {
  return await call("projects", { method: "POST", body: { name, description } });
}

/** Читает проект: метаданные, состав файлов, мой уровень. */
export async function project(id) {
  return await call(`projects/${encodeURIComponent(id)}`);
}

/**
 * Удаляет проект целиком.
 *
 * Состав и права уходят каскадом, копии остаются: у копии своя жизнь. Ответа с
 * телом у ручки нет - удалять нечего дважды.
 */
export async function remove(id) {
  return await call(`projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Правит метаданные проекта. */
export async function patch(id, fields) {
  return await call(`projects/${encodeURIComponent(id)}`, { method: "PATCH", body: fields });
}

/** Читает файл: текст и ревизию проекта на момент чтения. */
export async function file(id, name) {
  return await call(`projects/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`);
}

/** Удаляет файл проекта. */
export async function removeFile(id, name) {
  return await call(
    `projects/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`,
    { method: "DELETE" }
  );
}

/**
 * Переименовывает файл проекта.
 *
 * Ручка своя, а не пара "записать под новым именем и удалить старое": пара из двух
 * рейсов рвётся посередине, и проект остаётся либо с двумя копиями файла, либо без
 * него вовсе.
 */
export async function renameFile(id, name, to) {
  return await call(
    `projects/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}/rename`,
    { method: "POST", body: { to } }
  );
}

/**
 * Пишет файл.
 *
 * @param {number|null} revision ревизия, которую видел автор; `null` - файл новый
 */
export async function write(id, name, text, revision) {
  return await call(`projects/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`, {
    method: "PUT",
    body: { text, ...(revision === null || revision === undefined ? {} : { revision }), ...(name.endsWith(".gif") ? { encoding: "base64" } : {}) },
  });
}

const mediaPath = (id, name) => `projects/${encodeURIComponent(id)}/media${name ? `/${encodeURIComponent(name)}` : ""}`;
export const media = (id) => call(mediaPath(id));
export const mediaBlob = (id, name) => call(mediaPath(id, name), { blob: true });
export const writeMedia = (id, name, file, version = 0) => call(`${mediaPath(id, name)}?version=${version}`, { method: "PUT", raw: file, contentType: "image/gif" });
export const removeMedia = (id, name, version) => call(`${mediaPath(id, name)}?version=${version}`, { method: "DELETE" });

/** Вход: обе ручки отвечают парой. */
async function enter(path, body) {
  const started = sessionEpoch;
  const pair = await call(path, { method: "POST", body }, false);
  if (started !== sessionEpoch) throw named({ key: "api.sessionChanged" });
  session = {
    access: pair.access_token,
    refresh: pair.refresh_token,
    login: "",
    role: "user",
  };
  changedSession();
  const owner = sessionEpoch;
  const me = await call("me");
  if (sessionEpoch !== owner) throw named({ key: "api.sessionChanged" });
  session.login = me.login;
  session.role = me.role;
  session.has_password = me.has_password ?? true;
  remember(session);
  changedSession();
  return { login: session.login, role: session.role };
}

/**
 * Зовёт ручку API.
 *
 * Один просроченный access-токен обновляет пару и **повторяет запрос** - но
 * ровно один раз: второй отказ означает, что вошли заново, и молчаливый цикл
 * повторов скрыл бы это от автора.
 */
async function call(path, options = {}, retry = true) {
  const epoch = sessionEpoch;
  const headers = { accept: "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.raw !== undefined) headers["content-type"] = options.contentType;
  if (session?.access) headers.authorization = `Bearer ${session.access}`;
  let response;
  try {
    response = await get(`${root}api/${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
  } catch (error) {
    throw named({ key: "api.offline", params: { error: error?.message ?? String(error) } });
  }
  if (response.status === 401 && retry && session?.refresh && epoch === sessionEpoch) {
    if (await renew() && epoch === sessionEpoch) return await call(path, options, false);
  }
  if (response.status === 204) {
    requireSession(epoch);
    return null;
  }
  if (response.ok && options.blob) {
    const blob = await response.blob();
    requireSession(epoch);
    return blob;
  }
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) throw sessionFailure(epoch, response.status, body);
  requireSession(epoch);
  return body;
}

/** Сохраняет статус ошибки, но не даёт старому 401 сбросить новый UI. */
function sessionFailure(epoch, status, body) {
  const error = failure(status, body);
  if (epoch !== sessionEpoch) {
    error.key = "api.sessionChanged";
    error.code = "session_changed";
  }
  return error;
}

/** Поздний успешный ответ не продолжает операции прежнего аккаунта. */
function requireSession(epoch) {
  if (epoch !== sessionEpoch) throw named({ key: "api.sessionChanged" });
}

/**
 * Обновляет пару. `false` - не вышло, и войти придётся заново.
 *
 * Обновление одно на все запросы сразу: refresh одноразовый, и две
 * параллельные попытки гасят семейство - автора выкинуло бы из сессии ровно
 * тогда, когда он сохраняет работу.
 */
async function renew() {
  if (!refreshing) {
    const epoch = sessionEpoch;
    refreshing = (async () => {
      try {
        const pair = await call(
          "token",
          {
            method: "POST",
            body: { grant_type: "refresh_token", refresh_token: session.refresh },
          },
          false,
        );
        if (epoch !== sessionEpoch) return false;
        session = { ...session, access: pair.access_token, refresh: pair.refresh_token };
        remember(session);
        return true;
      } catch {
        if (epoch !== sessionEpoch) return false;
        session = null;
        remember(null);
        changedSession();
        return false;
      } finally {
        if (epoch === sessionEpoch) refreshing = null;
      }
    })();
  }
  return await refreshing;
}

/**
 * Превращает отказ сервера в отказ страницы.
 *
 * Машинный код (`error`) - для страницы, текст - для человека, а числа
 * ревизии едут **полями**: разбирать их из сообщения значило бы сделать текст
 * отказа частью протокола.
 */
function failure(status, body) {
  // Ключ один, а не `api.<код>`: текст отказа сервер пишет сам, и он, как диагностики
  // инструментов, пока только по-русски (граница названа a, снимает её ). Заведи здесь
  // ключ на каждый код - половина словаря повторяла бы сообщения сервера и расходилась
  // бы с ними молча.
  const error = named({
    key: "api.failed",
    params: { message: body?.message ?? String(status) },
  });
  error.status = status;
  error.code = body?.error ?? "failed";
  error.message_text = body?.message ?? "";
  if (typeof body?.revision === "number") error.revision = body.revision;
  if (typeof body?.seen === "number") error.seen = body.seen;
  return error;
}

/** Отказ с ключом словаря: текст строит страница. */
function named(problem) {
  const error = new Error(problem.key);
  error.key = problem.key;
  error.params = problem.params;
  return error;
}

function read() {
  try {
    const text = store?.getItem(KEY);
    if (!text) return null;
    const parsed = JSON.parse(text);
    return parsed?.access && parsed?.refresh ? parsed : null;
  } catch {
    return null;
  }
}

function remember(value) {
  try {
    if (value) store?.setItem(KEY, JSON.stringify(value));
    else store?.removeItem(KEY);
  } catch {
    // Приватный режим либо переполненное хранилище: сессия живёт до перезагрузки, и это
    // лучше, чем отказ входа.
  }
}

export const actions = (id) => call(`projects/${encodeURIComponent(id)}/actions`);
export const writeActions = (id, metadata, version = 0) => call(`projects/${encodeURIComponent(id)}/actions?version=${version}`, { method: "PUT", body: metadata });

const resourcesPath = (id, name) => `projects/${encodeURIComponent(id)}/resources${name ? `/${encodeURIComponent(name)}` : ""}`;
export const resources = id => call(resourcesPath(id));
export const resourceBlob = (id, name) => call(resourcesPath(id, name), {blob:true});
export const writeResource = (id, name, file, version = 0) => call(`${resourcesPath(id,name)}?version=${version}`, {method:"PUT",raw:file,contentType:name.endsWith(".svg")?"image/svg+xml":"image/png"});
export const removeResource = (id, name, version) => call(`${resourcesPath(id,name)}?version=${version}`, {method:"DELETE"});
