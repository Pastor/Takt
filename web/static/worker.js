// Прогон модели в отдельном потоке.

import { compileStop, matchesStop, signalsOf } from "./debug-stop.js";
import { Bridge } from "./bridge.js";

let bridge = null;
// Модуль экспорта: грузится по первой команде экспорта и держится до конца жизни
// потока. Ядру растеризатор и кодировщики не нужны - прогон его не ждёт.
let exporter = null;
let session = null;
// Ключ открытой сессии: текст, сценарий и период такта. Шаг и прогон продолжают
// открытую сессию, пока эти трое не изменились; изменились - сессия открывается
// заново, и страница узнаёт об этом сообщением `opened`.
let sessionKey = null;
// Сделано тактов с открытия сессии: бюджет прогона считается от него.
let done = 0;
let stopped = false;
let scenarioText = null;
let debugInstances = [];
let debugSignals = [];

self.onmessage = async (event) => {
  const message = event.data ?? {};
  try {
    switch (message.type) {
      case "run":
        await run(message);
        break;
      case "step":
        await step(message);
        break;
      case "open":
        // Открытие без такта: панель входов строится по портам до пуска.
        await ensure(message);
        break;
      case "inputs":
        await inputs(message);
        break;
      case "reset":
        // Сброс - не останов: сессия закрывается, и следующий пуск открывает её
        // заново, то есть автомат начинает с первого такта. Трассу сброс не трогает:
        // её показывает страница, и старый прогон рядом с новым - её решение.
        stopped = true;
        close_();
        post({ type: "reset" });
        break;
      case "export":
        // Экспорт идёт здесь, а не в главном потоке: кодирование видео занимает
        // секунды, и страница всё это время оставалась бы мёртвой.
        post({ type: "exported", id: message.id, reply: await exportProject(message) });
        break;
      case "stop":
        // Останов - не ошибка прогона: автор попросил, и прогон обязан прекратиться на
        // ближайшей границе порции.
        stopped = true;
        break;
      default:
        post({ type: "failed", key: "trace.unknownCommand", params: { type: message.type } });
    }
  } catch (error) {
    // Отказ среды исполнения - не строка словаря: он приходит от браузера.
    post({ type: "failed", message: String(error?.message ?? error) });
  }
};

/**
 * Открывает сессию прогона либо продолжает открытую.
 *
 * @returns {Promise<boolean>} сессия готова к тактам
 */
async function ensure({ wasmUrl, source, scenario, tickMs, tickHz, files, steps, lang, editScenario, recordId, signalEpoch, debugEpoch }) {
  let physicalScenario = false;
  try { physicalScenario = JSON.parse(scenario || "null")?.format === "takt-phys-scenario"; }
  catch { /* The reference reports malformed regular scenarios. */ }
  if (physicalScenario) {
    stopped = true; close_();
    post({ type: "failed", key: "phys.graphScenario" });
    return false;
  }
  if (!bridge) bridge = await Bridge.load(wasmUrl);
  // Язык - не часть ключа сессии: модель от него не меняется, а каждый такт несёт
  // язык сам.
  bridge.lang = lang ?? null;
  // Состав проекта входит в ключ: правка подключаемого файла меняет модель так же,
  // как правка её самой, и прогон по старому тексту был бы прогоном чужой модели.
  // Длина прогона - тоже: эталон заканчивает прогон по ней, и сессия, открытая под
  // другое число шагов, остановилась бы не там, где просит автор. Частота часов -
  // тоже: выдержка по времени считается от неё, и старая сессия шла бы в чужом темпе.
  const key = JSON.stringify([source, editScenario ? null : scenario ?? "", tickMs ?? 0, tickHz ?? 0, files ?? {}, editScenario ? null : steps ?? null, editScenario, recordId]);
  if (session !== null && sessionKey === key) return true;
  close_();
  const opened = bridge.simOpen(source, scenario ?? "", tickMs ?? 0, files ?? {}, editScenario ? null : steps ?? null, tickHz ?? 0);
  if (!opened.ok) {
    post({ type: "failed", message: opened.error?.message, key: "trace.notOpened", error: opened.error });
    return false;
  }
  scenarioText = scenario;
  debugInstances = opened.instances ?? [];
  debugSignals = signalsOf(opened.signals);
  session = opened.id;
  sessionKey = key;
  done = 0;
  post({ type: "opened", debugEpoch, signalEpoch, editScenario, recordId, tickHz, instances: debugInstances, ports: opened.ports ?? [], values: opened.values ?? {}, signals: opened.signals ?? {} });
  if (opened.warnings?.length) post({ type: "warnings", items: opened.warnings });
  return true;
}

/**
 * Делает такты открытой сессии и отправляет их странице.
 *
 * @returns {{ok: boolean, finished: boolean}} исход порции
 */
function advance(count, message) {
  let stop;
  try { stop = compileStop(message.breakpoint, debugInstances, debugSignals); }
  catch {
    post({ type: "halted", key: "debugStop.invalid" });
    return { ok: false, finished: false };
  }
  // Условие проверяется на каждой границе, поэтому ни одна скрытая порция не перескакивает совпадение.
  if (stop) count = 1;
  const scenario = message.editScenario && message.scenario !== scenarioText
    ? message.scenario
    : undefined;
  const ticked = bridge.simTick(session, count, { record: message.record, scenario });
  if (!ticked.ok) {
    post({ type: "failed", message: ticked.error?.message, key: "trace.tickFailed", error: ticked.error });
    close_();
    return { ok: false, finished: false };
  }
  if (scenario !== undefined) scenarioText = scenario;
  done += ticked.lines.length;
  // Предупреждения такта и вывод модели отправляются до строк трассы своей
  // порции: место сообщения в потоке совпадает с тем, что даёт эталон в консоли.
  if (ticked.warnings?.length) post({ type: "warnings", items: ticked.warnings });
  if (ticked.output?.length) post({ type: "output", lines: ticked.output });
  post({
    type: "lines",
    debugEpoch: message.debugEpoch,
    signalEpoch: message.signalEpoch,
    lines: ticked.lines,
    frames: ticked.frames ?? [],
    states: ticked.states ?? [],
    next: ticked.next ?? [],
    checks: ticked.checks ?? [],
    active: ticked.active ?? [],
    manual: ticked.manual ?? [],
    recorded: ticked.recorded ?? [],
    recordId: message.recordId,
    editScenario: message.editScenario,
    values: ticked.values ?? {},
    signals: ticked.signals ?? {}, previousSignals: ticked.previous_signals ?? {},
    done,
  });
  debugSignals = signalsOf(ticked.signals);
  if (stop && ticked.lines.length && matchesStop(stop, ticked.active?.at(-1) ?? [], debugSignals)) {
    const signal = debugSignals.find((s) => s.id === stop.signal);
    const instance = debugInstances.find((s) => JSON.stringify(s.path.map(({owner,step,model}) => [owner,step,model])) === stop.instance);
    const path = instance.path.map((s) => `${s.owner}[${s.step}]:${s.model}`).join(" / ") || "/";
    const reason = [stop.state ? `${path}: ${stop.state}` : "", signal ? `${signal.name} ${stop.op} ${stop.literal} (${signal.edit_value})` : ""].filter(Boolean).join("; ");
    post({ type: "halted", debugEpoch: message.debugEpoch, key: "debugStop.hit", params: { step: done, reason }, steps: done });
    return { ok: true, finished: true };
  }
  if (ticked.failure) {
    post({ type: "failed", message: ticked.failure, key: "trace.tickFailed" });
    close_();
    return { ok: false, finished: false };
  }
  if (ticked.done) {
    post({ type: "finished", info: ticked.info, errors: ticked.errors, steps: done });
    close_();
    return { ok: true, finished: true };
  }
  return { ok: true, finished: false };
}

async function run(message) {
  stopped = false;
  if (!(await ensure(message))) return;
  // Бюджет всего прогона - свойство прогона, а не модели: автор просит столько тактов,
  // сколько готов ждать, и остановка называется словами. Такты, сделанные шагами до
  // прогона, в бюджет входят: сессия одна.
  const limit = message.steps ?? 10_000;
  // Задержка между тактами - темп показа: прогон идёт такт за тактом с паузой, и
  // схема успевает за автоматом. Без неё такты идут порциями - так быстрее всего.
  const delay = Math.max(0, Number(message.delay) || 0);
  const portion = delay > 0 ? 1 : Math.max(1, Math.min(message.chunk ?? 256, limit));
  while (!stopped && done < limit) {
    const outcome = advance(Math.min(portion, limit - done), message);
    if (!outcome.ok || outcome.finished) return;
    // Отдаём поток: пришедшая команда "стоп" разбирается между порциями и во время
    // паузы.
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay * 1000));
    else await new Promise((resolve) => setTimeout(resolve, 0));
  }
  // Остановленная сессия остаётся открытой: автор вправе продолжить её шагами.
  post({
    type: "halted",
    key: stopped ? "trace.stoppedByAuthor" : "trace.budgetSpent",
    params: { steps: limit },
    steps: done,
  });
}

/** Один такт: сессия открывается по нужде и остаётся открытой для следующего шага. */
async function step(message) {
  stopped = false;
  if (!(await ensure(message))) return;
  if (message.editScenario && done >= message.steps) {
    post({ type: "halted", key: "trace.budgetSpent", params: { steps: message.steps }, steps: done });
    return;
  }
  const outcome = advance(1, message);
  if (outcome.ok && !outcome.finished) post({ type: "stepped", steps: done });
}

/**
 * Ручной ввод: значения ложатся перед следующим тактом открытой сессии.
 *
 * Отказ эталона сессию не закрывает: негодное значение в поле - не ошибка
 * прогона, и начинать автомат заново из-за опечатки несоразмерно.
 */
async function inputs(message) {
  if (!(await ensure(message))) return;
  const set = bridge.simInputs(session, message.in_ports, message.inout);
  if (!set.ok) {
    post({ type: "inputsRefused", message: set.error?.message, inputId: message.inputId, signalEpoch: message.signalEpoch });
    return;
  }
  post({ type: "inputsSet", in_ports: message.in_ports ?? {}, inout: message.inout ?? {}, inputId: message.inputId, signalEpoch: message.signalEpoch });
}

/** Экспорт: отказ среды исполнения становится отказом ответа - страница его ждёт. */
async function exportProject(message) {
  try {
    if (!exporter) {
      // Первая загрузка идёт по сети: страница говорит об этом словами, иначе
      // первый экспорт выглядел бы зависшим.
      post({ type: "exportLoading" });
      exporter = await Bridge.load(message.exportUrl);
    }
    exporter.lang = message.lang ?? null;
    return exporter.exportProject(message.request);
  } catch (error) {
    return { ok: false, error: { message: String(error?.message ?? error) } };
  }
}

function close_() {
  if (session !== null) {
    bridge.simClose(session);
    session = null;
    sessionKey = null;
    done = 0;
  }
}

function post(message) {
  self.postMessage(message);
}
