import { DocImages } from "./doc-images.js";
// Страница онлайн-редактора Takt.
//
// Связывает четыре вещи: редактор (`editor.js`), модуль (`bridge.js`), прогон в
// отдельном потоке (`worker.js`) и ссылку с черновиком (`share.js`, `draft.js`). Своей
// логики языка здесь нет - только показ ответов модуля.

import { Diagnostics } from "./diagnostics.js";
import { Bridge, spans } from "./bridge.js";
import { Editor, paintCode, positionToOffset } from "./editor.js";
import * as draft from "./draft.js";
import { encodeState, decodeState } from "./share.js";
import * as i18n from "./i18n.js";
import { t } from "./i18n.js";
import { GifViewer } from "./gif-viewer.js";
import { enhance } from "./pick.js";
import { SyntaxPalette } from "./syntax-palette.js";
import { attachBuildSettings } from "./build-settings.js";
import { attachHelp } from "./help.js";
import { attachExport } from "./export.js";
import * as build from "./build.js";
import * as shell from "./shell.js";
import * as tip from "./tip.js";
import * as jsonSpans from "./json.js";
import * as md from "./md.js";
import * as flags from "./flags.js";
import * as project from "./project.js";
import * as layoutFile from "./layout.js";
import { Scheme } from "./scheme.js";
import { VerifyPanel } from "./verify-panel.js";
import { SignalPanel } from "./signal-panel.js";
import { DebugStop } from "./debug-stop.js";
import { RunHistory, HistoryPanel } from "./run-history.js";
import { SimPanel } from "./sim-panel.js";
import { NAME_CHARS } from "./file-kinds.js";
import { ScenarioPanel } from "./scenario-panel.js";
import { readSteps, writeSteps } from "./scenario-steps.js";
import * as api from "./api.js";
import * as account from "./account.js";
import * as alerts from "./alerts.js";

/**
 * Адрес модуля, если описи сборки нет.
 *
 * Обычно адрес берётся из `version.json` - там он с версией в пути, и ссылка
 * открывается своим модулем и через год. Умолчание нужно для случая "страницу
 * открыли без собранной статики".
 */
const WASM_DEFAULT = "takt.wasm";

/** Адрес модуля экспорта, если описи сборки нет (см. [`WASM_DEFAULT`]). */
const EXPORT_WASM_DEFAULT = "takt-export.wasm";

/**
 * Порог, за которым вывод цели показывается без подсветки.
 *
 * Подсветка стоит разметки: у файла в сотни тысяч символов узлов-строк со
 * span-ами становится столько, что вкладка перестаёт открываться мгновенно.
 * Предел назван словами в шапке файла, а не молчаливо снят: "почему тут нет
 * цвета" - вопрос, на который автор должен получать ответ.
 */
const HIGHLIGHT_LIMIT = 200_000;

/**
 * Надстройки выпадающих списков (`pick.js`) по имени узла.
 *
 * Ручка нужна потому, что значение списка выставляется и молча: тихая
 * запись не рождает `change`, и надстройке некому сказать, что подпись
 * устарела. Пишет значение одна точка - [`setPick`].
 */
const picks = {};

const state = {
  bridge: null,
  /** Панель входов и выходов прогона (`sim-panel.js`). */
  simPanel: null,
  history: new RunHistory(),
  scenarioPanel: null,
  scenarioEpoch: 0,
  recording: null,
  /** Наблюдаемые выходы вне проекта: имена портов, отмеченные на вкладке выходов. */
  simWatch: [],
  /** Ручка справки (`help.js`): страница без входа держит её несъёмной. */
  help: null,
  /** Ждущие ответа экспорты по номеру запроса к потоку. */
  exports: new Map(),
  exportSeq: 0,
  editor: null,
  worker: null,
  target: "c",
  args: "",
  scenario: "",
  /** Область сценария: тот же редактор, что у модели (номера строк, перенос). */
  scenarioEditor: null,
  /**
   * Род открытого файла: `takt` либо `markdown`.
   *
   * Род решает всё, что делает страница с текстом: чем красить, что
   * показывать справа и звать ли компилятор. Пояснение не компилируется - у
   * него нет диагностик, и печатать по нему отказ значило бы врать.
   */
  kind: "takt",
  /** Актуальный документ: скрытый черновик не является выбором. */
  document: "none",
  /** Имя открытого файла проекта; пусто - безымянный буфер. */
  file: "",
  /** Холст схемы: граф от модуля, раскладка из файла рядом с моделью. */
  scheme: null,
  /** Имя файла раскладки, парного открытой модели; `null` - файла в проекте нет. */
  layoutFile: null,
  /** Открытая панель правой области: "output", "trace" либо null. */
  panel: "output",
  /** Независимый от генерации показ Markdown. */
  renderDoc: true,
  /** Вкладка внутри панели генерации. */
  tab: "output",
  diagnosticState: new Diagnostics(),
  diagnosticMode: "current",
  diagKeep: 500,
  signalHeight: shell.SIGNAL_HEIGHT_DEFAULT,
  treeSide: "right",
  crumbsShown: true,
  // Тексты моделей открытого проекта: по ним модуль разрешает `import`.
  projectTexts: {},
  // Какая из двух записей показана в области: `diagnostics` либо `trace`.
  diagTab: "diagnostics",
  wrap: false,
  // Что показано в области кода: `code`, `scenario` либо `scheme`. Род открытого
  // файла этого не говорит: сценарий и раскладку открывают, не меняя рода.
  shown: "code",
  scenarioFile: "",
  version: "",
  languageVersion: "",
  running: false,
  build: null,
  dirty: false,
};

const dom = {};

/** Точка входа страницы. */
export async function main() {
  cache();
  // Язык выбирается до модуля: он весит мегабайты, а подписи страницы обязаны быть на
  // месте с первого кадра - иначе оболочка успевает мигнуть чужим языком.
  shell.attach(dom.grip, localStorage);
  // Разделитель областей: доли внутри оболочки задаёт тот же читатель, что и её ширину, -
  // и той же ручкой правил (границы, память, клавиатура).
  shell.attachPanes(dom.split, localStorage);
  // Нижняя граница журнала диагностик - шапка и одна запись: столько, чтобы
  // последняя новость была видна.
  shell.attachRows(dom.hsplit, localStorage, { least: () => diagLeast() });
  // Схема делится так же: журнал под холстом, легенда полкой либо колонкой. Доли
  // помнит браузер читателя - это его вид, а не свойство проекта.
  shell.attachLegendRows(dom.legendrows, localStorage);
  shell.attachLegendCols(dom.legendcols, localStorage);
  // Размер структуры проекта: та же ручка правил, а ось и границы у неё свои -
  // сторону выбирает читатель, а нижнюю границу задаёт длина имён файлов.
  state.treeSplit = shell.attachTree(dom.treesplit, localStorage, {
    side: () => state.treeSide,
    least: () => measureTree() ?? 0,
  });
  // Перенос строк - одна настройка на все области кода: так человек читает код
  // вообще, а не конкретную панель. Своей кнопки у неё нет - её место в окне
  // настроек рядом с языком.
  state.wrap = shell.wrapped(localStorage, shell.WRAP_KEY);
  shell.applyWrap(wrapAreas(), state.wrap);
  // Кегль страницы: ±1 к корневому размеру, от которого считаются все ступени.
  shell.attachFontSize(dom.fontless, dom.fontmore, dom.fontsize, localStorage);
  // Прочие настройки интерфейса - оттуда же: вкладка и бюджет прогона.
  dom.budget.value = shell.setting(localStorage, shell.UI_KEYS.budget, dom.budget.value);
  // Читается только известное значение: в памяти читателя мог остаться выбор
  // области, которой больше нет, и страница открылась бы без вывода вовсе.
  const legacyPanel = shell.setting(localStorage, shell.UI_KEYS.panel, "output");
  // Однократный перенос прежнего общего выбора: затем рендер и генерация независимы.
  state.renderDoc = shell.setting(localStorage, shell.UI_KEYS.render, legacyPanel === "output" ? "1" : "0") === "1";
  shell.remember(localStorage, shell.UI_KEYS.render, state.renderDoc ? "1" : "0");
  selectPanel(legacyPanel === "output" ? "output" : null);
  showDiagnosticsPane(shell.setting(localStorage, shell.UI_KEYS.diagnostics, "1") === "1");
  showTree(shell.setting(localStorage, shell.UI_KEYS.treeShown, "1") === "1");
  showTreeSide(shell.treeSide(localStorage));
  showCrumbs(shell.setting(localStorage, shell.UI_KEYS.crumbs, "1") === "1");
  state.diagKeep = shell.diagKeep(localStorage);
  state.diagnosticState.keep = state.diagKeep;
  state.signalHeight = shell.signalHeight(localStorage);
  // Размер экрана меняется - меняется и половина, которой ограничен минимум
  // структуры: мерка привязана к окну, а не снята однажды при загрузке.
  window.addEventListener("resize", () => {
    measureTree();
    state.treeSplit?.refresh();
    markDiagnosticsMore();
  });
  // Подсказки - свои, а не нативные: `title` в разметке нет вовсе.
  tip.attach(document);
  await useLanguage(i18n.pick(i18n.stored(localStorage), navigator.languages ?? []));
  // Перехват сбоев ставится сразу за словарём: раньше о них некому было сказать
  // словами, позже - первый же отказ ушёл бы в консоль, которую автор не открывал.
  alerts.watch(window, alarm);
  fillLanguages();
  picks.lang = enhance(dom.lang);

  // Вход решает, что видно, и решает до загрузки модуля: иначе читатель без входа
  // секунды смотрел бы на рабочее поле, которое ему не покажут. Сессия читается из
  // памяти браузера, а справке модуль не нужен. Корень API берётся от пути страницы:
  // за прокси она стоит под префиксом, а на `/p/<id>` относительный адрес увёл бы
  // запрос под неё саму.
  api.configure({ root: project.apiRoot(location.pathname), storage: localStorage });
  state.syntaxPalette = new SyntaxPalette({
    signed: api.signed, read: api.syntaxPalette, write: api.saveSyntaxPalette,
    paint: (value) => {
      document.documentElement.dataset.syntaxPalette = value;
      if (state.scheme?.settings?.isOpen) state.scheme.settings.paint();
    },
    failed: (error) => say(t(error.key ?? "api.failed", error.params ?? { message: error.message }), "warning"),
  });
  api.onSessionChange(() => state.syntaxPalette.accountChanged());
  window.addEventListener("storage", (event) => {
    if (event.key === "takt.session.v1" || event.key === null) {
      api.configure({ root: project.apiRoot(location.pathname), storage: localStorage });
    }
  });
  state.syntaxPalette.accountChanged();
  state.help = attachHelp(dom);
  showSignedIn(api.who() !== null);

  // Опись сборки читается до модуля: в ней адрес модуля с версией в пути.
  state.build = await build.describe();
  state.bridge = await Bridge.load(state.build.wasm ?? WASM_DEFAULT);
  state.bridge.lang = i18n.language();
  const version = state.bridge.version();
  state.version = version.takt_lang ?? "";
  state.languageVersion = version.language ?? "";
  // Метка "загрузка модуля..." снимается вместе со своим ключом: иначе смена языка
  // перерисовала бы её поверх версии - нашлось прогоном страницы.
  dom.version.removeAttribute("data-i18n");
  showVersion();
  fillTargets(version.targets ?? []);
  // Цель и ключи выбираются окном настроек сборки; носители величин прежние - список
  // `#target` и строка `#args`, - и окно правит их тем же путём, что и смена цели в списке.
  state.buildSettings = attachBuildSettings(
    {
      modal: dom["build-modal"],
      tabs: dom["build-tabs"],
      targetPage: dom["build-target"],
      flagsPage: dom["build-flags"],
      line: dom["build-line"],
      save: dom["build-save"],
      cancel: dom["build-cancel"],
      opener: dom.buildsettings,
    },
    {
      t,
      targets: () => [...dom.target.options].map((option) => option.value),
      target: () => state.target,
      args: () => state.args,
      pick: (name) => {
        if (name === state.target) return;
        setPick("target", name);
        dom.target.dispatchEvent(new Event("change"));
      },
      restore: ({ target, args }) => {
        state.target = target;
        setPick("target", target);
        state.args = args;
        dom.args.value = args;
        drawFlags();
        compile();
        saveDraft();
      },
      tab: () => shell.setting(localStorage, shell.UI_KEYS.tab, "target"),
      rememberTab: (name) => shell.remember(localStorage, shell.UI_KEYS.tab, name),
    },
  );
  watchBuild();
  for (const node of [dom.editor, dom.output, dom.diagnostics, dom.trace]) fade(node);

  state.editor = new Editor(dom.editor, onEdit);
  // Сценарий - такая же область кода: тот же носитель строк, те же номера. Красится он
  // Своим разбором (`json.js`), а не словами компилятора: это JSON, а не Takt.
  state.scenarioEditor = new Editor(dom.scenario, () => {
    const text = state.scenarioEditor.value();
    if (text === state.scenario) return;
    state.scenarioPanel?.invalidate();
    updateScenario(text, false);
  });
  wire();
  state.verifyPanel = new VerifyPanel(dom["verify-panel"], {
    t,
    snapshot: () => ({ source: state.editor.value(), filename: state.file || PLAYGROUND, kind: state.kind, files: projectFiles() }),
    wasmUrl: () => state.build?.wasm ?? new URL(WASM_DEFAULT, location.href).href,
    lang: () => i18n.language(),
    navigate: ({ position, path, state: name, scheme }) => {
      showSource(scheme ? 'scheme' : 'code');
      if (scheme) state.scheme.showDeclaration(path, name);
      else jump(position.line, position.character);
    },
  });
  dom.showverify.addEventListener("click", event => {
    if (!state.verifyPanel.root.hidden) { state.verifyPanel.close(); return; }
    if (!dom.help.hidden) state.help.close();
    state.verifyPanel.open(event.currentTarget);
  });
  dom.showhelp.addEventListener("click", () => state.verifyPanel.close(), { capture: true });
  state.scheme = new Scheme(
    {
      scheme: dom.scheme,
      sheet: dom.sheet,
      map: dom.map,
      stage: dom.stage,
      legend: dom.legend,
      crumbs: dom.crumbs,
      crumbsUp: dom["scheme-up"],
      nav: dom.nav,
      // Кнопки холста разошлись по панелям, и слушает их сам холст: список
      // панелей иначе пришлось бы вести дважды - в разметке и в подписке.
      tools: dom.scheme,
      panels: {
        run: dom["panel-run"],
        view: dom["panel-view"],
        sheet: dom["panel-sheet"],
        io: dom["panel-io"],
        signals: dom["panel-signals"],
        // Легенда углов холста не занимает, но вопрос к ней тот же - показывать
        // или нет, - и отвечать на него читатель ходит в то же окно.
        legend: dom.legend,
        // Миникарта - не панель кнопок, но её видимость решается тем же
        // вопросом и в том же окне.
        map: dom.map,
      },
      scheme: dom.scheme,
      docks: docks(),
      legendSplits: [dom.legendrows, dom.legendcols],
      settingsOpen: dom.settings,
      empty: dom["scheme-empty"],
      notice: dom["scheme-notice"],
      noticeText: dom["scheme-notice-text"],
      noticeDrop: dom["scheme-drop"],
      zoom: dom.zoom,
      settingsModal: dom["scheme-modal"],
      settingsTabs: dom["scheme-tabs"],
      settingsBody: dom["scheme-settings"],
      settingsSave: dom["scheme-save"],
      settingsCancel: dom["scheme-cancel"],
    },
    {
      t,
      // Кто правит раскладку: логин вошедшего, а без входа - пусто (носитель
      // раскладки запишет гостя). Спрашивается на каждую правку.
      who: () => api.who()?.login ?? "",
      // Щелчок по узлу ставит курсор на имя состояния: выбор синхронен с текстом.
      onSelect: (node) => {
        if (!node.sourceFile || node.sourceFile === state.file) jump(node.nameRange.start_line, node.nameRange.start_character);
      },
      // Настройки страницы окно показывает, но держит их страница: язык живёт в
      // памяти читателя, перенос строк - в своей кнопке. Спрашиваются они у тех
      // же носителей, что и правит читатель руками.
      pageValues: () => ({
        syntaxPalette: state.syntaxPalette?.value ?? "c",
        syntaxPaletteSigned: api.signed(),
        lang: i18n.language(),
        wrap: state.wrap,
        treeSide: state.treeSide,
        diagKeep: state.diagKeep,
        signalHeight: state.signalHeight,
        crumbs: state.crumbsShown,
      }),
      onPage: (key, value) => setPageSetting(key, value),
      // Правка раскладки - такая же работа, как правка текста: черновик пишется по тем
      // же правилам и с тем же вопросом при уходе.
      onChange: () => {
        state.dirty = true;
        saveDraft();
      },
    },
  );
  // Входы и выходы прогона: поля по портам модуля, ввод уходит в поток прогона.
  state.debugStop = new DebugStop(document.getElementById("debug-stop"), { t });
  state.simPanel = new SimPanel(
    {
      root: dom["panel-io"],
      inputsTab: dom["simio-in"],
      outputsTab: dom["simio-out"],
      inputs: dom["simio-inputs"],
      outputs: dom["simio-outputs"],
      empty: dom["simio-empty"],
    },
    {
      t,
      say,
      send: (request) => { if (!state.history.historical) worker().postMessage({ type: "inputs", ...session(), ...request }); },
      onWatch: (names) => {
        state.simWatch = names;
        // Набор - свойство модели: в проект он ложится под её файлом.
        if (state.kind === "takt" && state.file) account.setWatch(state.file, names);
      },
    },
  );
  state.signalPanel = new SignalPanel({
    root: dom["panel-signals"], area: dom.scheme,
    inputs: dom["signals-inputs"], outputs: dom["signals-outputs"],
    variables: dom["signals-variables"], sort: dom["signals-sort"],
    detail: dom["signals-detail"], empty: dom["signals-empty"],
  }, { t, height: state.signalHeight, storage: localStorage,
    history: state.history, onSelect: paintHistory,
    send: (request, inputId) => { if (!state.history.historical) worker().postMessage({ type: "inputs", ...session(), ...request, inputId }); },
  });
  dom.signals.addEventListener("click", () => {
    const open = dom.signals.getAttribute("aria-pressed") !== "true";
    dom.signals.setAttribute("aria-pressed", String(open));
    state.scheme.panels?.setOpen("signals", open);
    if (open && !state.running && !state.scenarioPanel.open) worker().postMessage({ type: "open", ...session() });
  });
  dom["signals-close"].addEventListener("click", () => {
    dom.signals.setAttribute("aria-pressed", "false");
    state.scheme.panels?.setOpen("signals", false);
  });
  state.historyPanel = new HistoryPanel({
    root: document.getElementById("run-history"),
    select: document.getElementById("history-tick"),
    events: document.getElementById("history-events"),
    live: document.getElementById("history-live"),
    status: document.getElementById("history-status"),
    limit: document.getElementById("history-limit"),
  }, { history: state.history, t, onChange: paintHistory });
  dom.simio.addEventListener("click", toggleSimPanel);
  state.scenarioPanel = new ScenarioPanel(dom, {
    t,
    say,
    text: () => state.scenario,
    change: updateScenario,
    writable: () => Boolean(state.scenarioFile) && account.canWrite(),
    running: () => state.running,
    save: account.saveScenario,
    restart: resetRun,
    stopRecording: () => stopRecording(),
    modeChanged: () => {
      state.scenarioEpoch += 1;
      if (state.scenarioPanel.open) worker().postMessage({ type: "open", ...session() });
    },
  });
  dom["sim-record"].addEventListener("click", toggleRecording);
  dom["sim-record-download"].addEventListener("click", () => {
    const take = state.recording;
    download(take.name, writeSteps(take.steps), "application/json");
  });
  dom["sim-record-save"].addEventListener("click", async () => {
    const take = state.recording;
    dom["sim-record-save"].disabled = true;
    try {
      await account.saveRecording(take.name, writeSteps(take.steps), take.hz);
    } finally {
      dom["sim-record-save"].disabled = false;
    }
  });
  dom["scenario-import-open"].addEventListener("click", () => dom["scenario-import"].click());
  dom["scenario-import"].addEventListener("change", importScenario);
  // Экспорт схемы: окно на панели листа, рисует модуль в потоке прогона.
  attachExport(dom, {
    keep: keepForExport,
    context: exportContext,
    export: exportInWorker,
    download,
    say,
  });
  // Курсор в объявлении состояния подсвечивает узел: обратная половина синхронизации.
  document.addEventListener("selectionchange", syncCursor);

  // Учётная запись и проекты; клиент API настроен в начале запуска.
  const gifViewer = new GifViewer(dom.editor.parentElement, { t });
  account.attach(dom, {
    closeResource: () => gifViewer.close(),
    physRuntime: () => ({ wasmUrl: state.build?.wasm ?? new URL(WASM_DEFAULT, location.href).href, lang: i18n.language(), files: projectFiles(), file: state.file, kind: state.kind, source: state.editor.value(), scenarioFile: state.scenarioFile, scenario: state.scenario }),
    pending: () => {
      // Новый выбор заменяет снимок: старый фрагмент не должен ожить при reload.
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      state.document = "none";
      showSource("none");
      refresh();
    },
    openResource: (body) => {
      state.document = "gif";
      showSource("gif");
      refresh();
      dom.openfilename.textContent = body.name;
      gifViewer.open(body);
    },
    download,
    source: () => state.editor.value(),
    hasDocument: () => state.document === "text",
    scenario: () => state.scenario,
    // Цель и ключи берутся у проекта, а не у читателя: проект задаёт умолчание,
    // черновик автора его перекрывает. Пришло пусто - остаётся выбранное на странице: у
    // проекта прежней выгрузки пары нет вовсе.
    open: (restored) => {
      applyState({
        ...restored,
        target: restored.target || state.target,
        args: restored.args ?? state.args,
      });
      refresh();
    },
    // Черновик пишется немедленно перед уходом на площадку: отложенная запись до
    // перехода не доживёт.
    keep: () => saveDraft.now(),
    // Проект закрыт: имя файла уходит из шапки - она называла бы файл, которого
    // на странице больше нет. Работа сохранена в черновиках проекта.
    closed: () => {
      // Закрыта и адресная модель: ни /p/id, ни снимок больше не являются выбором.
      history.replaceState(null, "", project.apiRoot(location.pathname) + location.search);
      gifViewer.close();
      state.file = "";
      state.kind = "takt";
      state.document = "none";
      state.scenarioPanel.invalidate();
      stopRecording();
      dom.openfilename.textContent = "";
      // Проект закрыт - показывать нечего: ни кода, ни сценария, ни схемы.
      // Оставшийся показ говорил бы о файле, которого больше не открыто.
      showSource("none");
      dom.output.replaceChildren();
      diagnosticsContext();
      state.diagnosticState.clear();
      drawDiagnostics();
    },
    // Раскладка схемы: текст файла `.takt-ui` для записи в проект и в черновик.
    layout: () => state.scheme.text(),
    // Цель выгрузки - та, что открыта во вкладке вывода: архив "с генерацией" берёт
    // выбранную цель. Она же уходит в метаданные проекта при сохранении - вместе с
    // ключами.
    target: () => state.target,
    args: () => state.args,
    // Сценариев в проекте бывает несколько (09n): список и выбранный приходят от того,
    // кто знает состав проекта, - страница их только показывает.
    // Список сценариев показывает структура проекта: своего выбора у прогона
    // нет, и второй список разошёлся бы с деревом.
    scenarios: () => {},
    openScenario: (text, file) => {
      state.scenarioPanel.invalidate();
      state.scenario = text;
      state.scenarioFile = file ?? "";
      // Задержка и частота - свои у каждого сценария: открыт другой - и темп его.
      dom.tickdelay.value = String(account.delayOf(state.scenarioFile));
      const hz = account.frequencyOf(state.scenarioFile);
      dom.tickhz.value = hz ? String(hz) : "";
      state.scenarioEditor.setValue(text);
      paintScenario();
      // Сценарий задаёт исходный бюджет, который автор может изменить на панели.
      try {
        const count = readSteps(text).length;
        if (count) dom.budget.value = String(count);
      } catch {
        // Неполный JSON остаётся доступен для правки обычным редактором.
      }
      if (state.shown === "scenario") showSource("scenario");
    },
    // Дерево перерисовано: мерка его ширины считается по нарисованным именам.
    // Граница ширины сменилась вместе с именами: доля читателя переприменяется.
    treeChanged: () => {
      measureTree();
      state.treeSplit?.refresh();
    },
    // Тексты моделей проекта пришли либо сменились: подключения разрешаются по
    // ним, и диагностики со сборкой обязаны пересчитаться.
    projectTexts: (texts) => {
      state.projectTexts = texts;
      refresh();
    },
    showTrace: () => {
      state.document = "text";
      if (!state.file) state.kind = "scenario";
      showSource("scenario");
      refresh();
    },
    showScheme: () => { state.document = "text"; showSource("scheme"); refresh(); },
    signedIn: showSignedIn,
    // Сценарии модели называет модуль - правилом крейта проекта, тем же, что у
    // командной строки.
    scenariosOf: (model, names) => {
      const reply = state.bridge.scenarios(names);
      return reply.ok ? (reply.scenarios?.[model] ?? []) : [];
    },
    say,
  });
  // Структура проекта рисуется сразу: без входа она говорит, что проекта нет, -
  // пустая область читалась бы как поломка.
  account.paintEmptyTree();
  // Возврат с площадки разбирается до восстановления состояния: во фрагменте там
  // ticket, а не ссылка-снимок, и принять одно за другое нельзя.
  const returned = await account.handleReturn();

  // Порядок источников: адрес проекта -> последний открытый проект -> ссылка-снимок
  // -> черновик -> пусто. Живая страница сильнее снимка и черновика: читатель пришёл
  // по адресу проекта, и показать ему вместо проекта вчерашний черновик значило бы
  // ответить не на тот вопрос.
  const opened = await openProject();
  // Автор работает в проекте, и заход возвращает его туда же: спрашивать о том,
  // что уже известно, страница не должна. Проект открывает себя сам - состав
  // файлов и активный файл приходят от него.
  const last = opened ? false : await account.restoreLast();
  const snapshot = opened ?? (returned ? null : await decodeState(location.hash));
  // Старый общий черновик сохраняем для явного восстановления, но он не выбор
  // файла: иначе вчерашняя модель открывалась поверх пустого списка проектов.
  const kept = draft.load(localStorage);
  if (!last) {
    if (snapshot) applyState(snapshot);
    else {
      account.offerPersonalDraft(kept);
      state.document = "none";
      showSource("none");
    }
  }
  refresh();
}

/**
 * Показывает страницу по входу: вошедшему - целиком, без входа - верхнюю шапку и
 * справку. Признак стоит на `body`, и прячут области правила стилей: рабочее поле
 * живёт и без входа - черновик, ссылка и проект открываются обычным путём и
 * показываются, как только читатель войдёт.
 *
 * @param {boolean} on вошёл ли читатель
 */
function showSignedIn(on) {
  const auth = on ? "in" : "out";
  if (document.body.dataset.auth === auth) return;
  document.body.dataset.auth = auth;
  state.help?.pin(!on);
}

/**
 * Открывает проект, если страницу открыли по его адресу (`/p/<id>`).
 *
 * @returns {Promise<object|null>} состояние редактора либо `null`
 */
async function openProject() {
  const id = project.idInPath(location.pathname);
  if (!id) return null;
  try {
    const opened = await project.read(id, project.apiRoot(location.pathname));
    // Подпись - часть ответа: читатель обязан видеть, чей образец у него открыт, иначе
    // чужая модель выглядит его собственной работой.
    dom.project.textContent = t("project.open", {
      name: opened.name,
      owner: opened.owner,
    });
    dom.project.hidden = false;
    // Читатель вправе скачать открытый проект архивом: текст всё равно у него.
    await account.adopt({ id, name: opened.name });
    return {
      source: opened.source,
      scenario: opened.scenario,
      target: opened.target,
      args: opened.args,
      layout: opened.layout,
      layoutFile: opened.layoutFile,
    };
  } catch (error) {
    // Отказ виден строкой, а не пустой страницей: удалённый или закрытый проект -
    // обычный ответ сервиса, и он обязан быть назван.
    dom.project.textContent = t(error?.key ?? "project.failed", error?.params ?? {});
    dom.project.hidden = false;
    return null;
  }
}

/**
 * Ставит язык оболочки: словарь, разметка, строка-граница.
 *
 * Смена идёт без перезагрузки: в редакторе лежит несохранённая работа, и
 * перезагрузка ради подписи была бы худшей ценой из возможных.
 */
async function useLanguage(lang) {
  await i18n.load(lang);
  i18n.apply(document);
  if (dom.lang) setPick("lang", i18n.language());
  // Строки шагов трассы - данные прогона: на них стоят сверки, и язык их не меняет.
  // При другом языке оболочки это названо строкой, а не спрятано: читатель, увидевший
  // русскую строку шага без пояснения, решит, что перевод сломан.
  const mixed = i18n.language() !== i18n.BASE;
  if (dom["tools-lang-trace"]) dom["tools-lang-trace"].hidden = !mixed;
  redraw();
  // Диагностики строит модуль на языке запроса: смена языка спрашивает их заново.
  if (state.bridge) {
    state.bridge.lang = i18n.language();
    if (state.editor) refresh();
  }
}

/**
 * Перерисовывает то, что построено кодом, а не разметкой.
 *
 * `i18n.apply` знает только узлы с `data-i18n`; список диагностик, вывод
 * цели и строка версии собираются на ходу, и без этого шага они остались бы на
 * прежнем языке. Нашлось прогоном страницы: после переключения подписи стали
 * английскими, а "Ошибок нет" под ними - нет.
 *
 * Трасса прогона не перерисовывается: это журнал уже случившегося, и
 * переписать его задним числом значило бы соврать о том, что было напечатано.
 */
function redraw() {
  state.verifyPanel?.render();
  // Исторические сообщения остаются текстом завершённой проверки. Подписи режимов,
  // метаданные и заглушка переводятся до раннего выхода: словарь приходит раньше моста.
  state.signalPanel?.render();
  state.debugStop?.render();
  state.historyPanel?.render();
  if (dom.diagnostics && dom["diag-context"]) drawDiagnostics();
  // Зовётся и до того, как страница собрана: язык выбирается первым делом, раньше
  // модуля и редактора. Отсюда обе проверки - без них смена языка роняла бы загрузку
  // страницы, и отказ выглядел бы отказом модуля.
  if (!state.bridge) return;
  showVersion();
  if (state.editor) refresh();
  // Открытое окно настроек построено кодом: смена языка из него самого оставила
  // бы его подписи на прежнем языке, и читатель увидел бы два языка разом.
  if (state.scheme?.settings?.isOpen) state.scheme.settings.paint();
}

/**
 * Следит за выходом новой сборки - по событиям, а не по таймеру.
 *
 * Вкладка редактора живёт часами, и опрос по таймеру был бы обращением к
 * стенду каждые несколько минут ни за чем. Спрашиваем там, где ответ нужен:
 * при открытии, при возвращении вкладки на глаза и перед публикацией ссылки.
 */
function watchBuild() {
  const check = async () => {
    if (dom.update.hidden === false) return;
    if (await build.outdated(state.build)) dom.update.hidden = false;
  };
  check();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
  dom.update.addEventListener("click", () => {
    // Сначала черновик, потом перезагрузка: обновление не должно стоить автору ни
    // строки.
    saveDraft.now();
    location.reload();
  });
}

/**
 * Строка шапки: версия языка и номер сборки сервиса.
 *
 * Версии модуля здесь нет: читателю она
 * ничего не решает. Номер сборки решает - он говорит "свежее или старее"
 * одним взглядом, тогда как дата требует счёта в уме.
 *
 * Дата, коммит и ветка живут в подсказке: они нужны, когда о сборке спрашивают
 * предметно ("какой это коммит?"), и в строке шапки только шумели бы. Номера
 * нет - сборка вне git, - и тогда показывается время.
 */
function showVersion() {
  const at = build.moment(state.build?.built_at);
  const number = state.build?.build;
  // Коротко: версия языка и номер сборки в скобках; слова - в подсказке.
  dom.version.textContent = number
    ? t("bar.version", { language: state.languageVersion, number })
    : t("bar.versionAt", { language: state.languageVersion, built: at });
  dom.version.dataset.tip = t("bar.buildTip", {
    language: state.languageVersion,
    number: number || "—",
    built: at || "—",
    commit: state.build?.commit || "—",
    branch: state.build?.branch || "—",
  });
}

/** Наполняет переключатель языками выпуска. */
function fillLanguages() {
  dom.lang.replaceChildren();
  for (const [code, name] of Object.entries(i18n.LANGUAGES)) {
    const option = document.createElement("option");
    option.value = code;
    // Самоназвание: оно не переводится (см. Кнопка при этом показывает код
    // (`data-short`) - она размером с соседние значки.
    option.textContent = name;
    option.dataset.short = i18n.SHORT[code] ?? code;
    dom.lang.appendChild(option);
  }
  setPick("lang", i18n.language());
}

/**
 * Растворяющийся нижний край у прокручиваемой области.
 *
 * Полос прокрутки на странице нет вовсе, и
 * признак "внизу есть непрочитанное" несёт край: пока до конца не докрутили,
 * содержимое плавно исчезает; у конца край становится резким.
 *
 * Высота растворения ставится в `--fade` кодом, а не задана в стилях:
 * маска обязана исчезать вместе с непрочитанным, иначе последняя строка
 * списка навсегда останется полупрозрачной.
 */
function fade(node) {
  const FADE = 24;
  const update = () => {
    const rest = node.scrollHeight - node.scrollTop - node.clientHeight;
    const height = Math.max(0, Math.min(FADE, rest));
    node.style.setProperty("--fade", `${height}px`);
    node.classList.toggle("fade-bottom", height > 0);
  };
  node.addEventListener("scroll", update, { passive: true });
  // Содержимое меняется чаще, чем прокрутка: перекраска редактора, новая трасса, другой
  // вывод цели.
  new ResizeObserver(update).observe(node);
  new MutationObserver(update).observe(node, { childList: true, subtree: true });
  update();
}

/** Находит узлы страницы один раз: поиск в обработчике - лишняя работа. */
/**
 * Правка настройки страницы из окна настроек.
 *
 * Своих носителей окно не заводит: язык переключается тем же путём, что и
 * список в шапке, перенос строк - нажатием своей кнопки. Иначе у настройки
 * оказалось бы два хозяина, и они разошлись бы молча.
 */
function setPageSetting(key, value) {
  if (key === "syntaxPalette") {
    state.syntaxPalette.choose(value);
  } else if (key === "lang") {
    setPick("lang", value);
    dom.lang.dispatchEvent(new Event("change"));
  } else if (key === "wrap") {
    state.wrap = value === true;
    shell.setWrap(wrapAreas(), state.wrap, localStorage, shell.WRAP_KEY);
  } else if (key === "crumbs") {
    showCrumbs(value !== false);
  } else if (key === "treeSide") {
    showTreeSide(value);
  } else if (key === "signalHeight") {
    state.signalHeight = shell.normalizeSignalHeight(value);
    shell.remember(localStorage, shell.UI_KEYS.signalHeight, state.signalHeight);
    state.signalPanel?.setHeight(state.signalHeight);
  } else if (key === "diagKeep") {
    // Объём журнала приводится к границам тем же носителем, что читает его из
    // памяти: второе правило разошлось бы с первым молча.
    shell.remember(localStorage, shell.UI_KEYS.diagKeep, value);
    state.diagKeep = shell.diagKeep(localStorage);
    rotateDiagnostics();
    markDiagnosticsMore();
  }
}

/** Области кода, которых касается перенос строк: настройка одна на все. */
function wrapAreas() {
  return [dom.editor, dom.output, dom.scenario, dom.trace];
}

/** Места панелей холста по имени: признак стоит в разметке. */
function docks() {
  const out = {};
  for (const node of document.querySelectorAll("[data-dock]")) out[node.dataset.dock] = node;
  return out;
}

function cache() {
  for (const id of [
    "verify-panel", "showverify", "showrender", "editor", "diagnostics", "output", "trace", "version", "target", "args",
    "scenario", "budget", "tickdelay", "tickhz", "share", "format", "say", "modes",
    "gentitle", "gensummary", "gentools", "buildsettings", "copyout", "saveout", "genfiles",
    "build-modal", "build-tabs", "build-target", "build-flags", "build-line", "build-save", "build-cancel",
    "scheme-export", "export-modal", "export-format", "export-scope", "export-view", "export-background",
    "export-legend", "export-pause", "export-cancel", "export-go",
    "lang", "tools-lang-trace", "update", "showgen", "showdiag", "grip", "split", "hsplit", "fontless", "fontmore", "fontsize", "project", "flags", "flags-applies",
    "session", "icon-enter", "icon-leave",
    "save", "openfile", "panel", "signedout", "signedin", "whoami",
    "whoami-bar",
    "signin-modal", "signin-cancel", "login", "password", "signin", "signup", "signout", "newname", "newproject",
    "projects", "conflict", "conflicttext", "reread", "overwrite",
    "draft-reserve", "draft-reserve-text", "draft-choice", "draft-recover", "draft-export",
    "revision-comparison", "conflict-export", "conflict-cancel", "conflict-retry",
    "oauth", "pick", "picklogin", "pickok", "profile", "usage", "links", "newpass",
    "setpass", "download", "upload", "doc", "sourcetitle", "openfilename",
    "scheme-notice", "scheme-notice-text", "scheme-drop",
    "tree", "treesplit", "diagnostics-head", "diag-modes", "diag-current", "diag-history", "diag-context", "diagclear", "showtree",
    "openproject", "createproject", "createcancel",
    "renameproject", "dropproject", "exportproject",
    "projectname", "projectnameok", "projectnamecancel",
    "projectname-modal",
    "dropok", "dropcancel", "droptext", "fromsample", "closeproject",
    "newfile", "dropfile", "renamefile", "uploadfile", "downloadfile", "filepick",
    "importproject", "filekinds", "filename", "filepreview",
    "fileok", "filecancel", "dropfileok", "dropfilecancel", "dropfiletext",
    "renamename", "renamepreview", "renameok", "renamecancel",
    "project-modal", "drop-modal", "file-modal", "dropfile-modal",
    "rename-modal", "pickscenario", "scenario-modal", "scenarios",
    "scenarioload", "scenariocancel",
    "show-simulation", "scenario-edit", "scenario-import", "scenario-import-open", "scenario-tools", "scenario-fields",
    "scenario-prev", "scenario-next", "scenario-position", "scenario-progress", "scenario-apply",
    "scenario-insert", "scenario-delete", "scenario-save", "scenario-restart", "simio-live",
    "sim-record", "sim-record-count", "sim-record-download", "sim-record-save",
    "crumbs", "scheme-up", "stage", "scheme", "sheet", "nav", "map",
    "panel-run", "panel-view", "panel-sheet", "settings",
    "panel-signals", "signals", "signals-inputs", "signals-outputs", "signals-variables",
    "signals-sort", "signals-detail", "signals-empty", "signals-close",
    "panel-io", "simio", "simio-in", "simio-out", "simio-empty", "simio-inputs", "simio-outputs",
    "scheme-empty", "legend", "zoom", "alerts",
    "scheme-modal", "scheme-tabs", "scheme-settings", "scheme-save", "scheme-cancel",
    "showdiag-tab", "showtrace-tab", "legendrows", "legendcols",
    "showhelp", "help", "help-title", "help-search", "help-count", "help-prev", "help-next",
    "help-close", "help-toc", "help-doc", "repo",
  ]) {
    dom[id] = document.getElementById(id);
  }
}

function fillTargets(targets) {
  dom.target.replaceChildren();
  for (const target of targets) {
    const option = document.createElement("option");
    option.value = target;
    option.textContent = target;
    dom.target.appendChild(option);
  }
  setPick("target", state.target);
}

/**
 * Ставит значение списка и обновляет его надстройку.
 *
 * Точка одна на страницу: значение выставляется молча - при сборке списка
 * целей, восстановлении черновика, ссылке-снимке и открытии проекта (09p), - а
 * тихая запись не рождает `change`, и надстройка (`pick.js`) остаётся с
 * прежней подписью. Кнопка тогда показывает одну цель, а собирается другая.
 * Класс нашёлся прогоном страницы; контроль - греп в `web/tests`.
 */
function setPick(name, value) {
  dom[name].value = value;
  picks[name]?.refresh();
}

function wire() {
  dom.target.addEventListener("change", () => {
    state.target = dom.target.value;
    // Ключи перестраиваются вместе с целью: применимость - свойство цели, и ключ,
    // которого новая цель не принимает, обязан уйти из строки сразу.
    state.args = flags.line(flags.parse(state.args), state.target);
    dom.args.value = state.args;
    drawFlags();
    compile();
    saveDraft();
  });
  dom.args.addEventListener("input", () => {
    state.args = dom.args.value;
    // Конструктор перечитывает строку: величина одна, способов задать два, и своё
    // состояние у конструктора завело бы расхождение с полем.
    drawFlags();
    compile();
    saveDraft();
  });
  dom.settings.addEventListener("click", () => state.scheme.openSettings());
  dom.lang.addEventListener("change", async () => {
    // Язык - свойство читателя, а не документа: в ссылку-снимок и в черновик он не
    // входит, иначе переданная ссылка меняла бы язык у получателя.
    i18n.remember(localStorage, dom.lang.value);
    await useLanguage(dom.lang.value);
  });
  dom["show-simulation"].addEventListener("click", () => {
    showSource(state.shown === "scheme" ? "code" : "scheme");
  });
  dom.format.addEventListener("click", format);
  // Прогон, шаг и стоп живут в строке уровня схемы: прогон смотрят на схеме -
  // она показывает ход автомата подсветкой, а вкладка прогона несёт лог и
  // настройки. Кнопки узнаются признаком `data-run`, а не именами узлов:
  // список действий один, и заводить трёх имён на три кнопки незачем.
  for (const button of document.querySelectorAll("[data-run]")) {
    const act = { run, step: stepOnce, stop, reset: resetRun }[button.dataset.run];
    if (act) button.addEventListener("click", act);
  }
  dom.budget.addEventListener("change", () =>
    shell.remember(localStorage, shell.UI_KEYS.budget, dom.budget.value)
  );
  // Частоту хранит проект, по сценарию, как задержку: поле показывает число, которое
  // уйдёт в прогон.
  dom.tickhz.addEventListener("change", () => {
    const hz = project.tickHz(dom.tickhz.value);
    dom.tickhz.value = hz ? String(hz) : "";
    account.setFrequency(state.scenarioFile, hz);
  });
  // Задержку хранит проект, по сценарию: поле показывает число, которое записано.
  dom.tickdelay.addEventListener("change", () => {
    const seconds = project.runDelay(dom.tickdelay.value);
    dom.tickdelay.value = String(seconds);
    account.setDelay(state.scenarioFile, seconds);
  });
  // Панель включается своей кнопкой и выключается ею же: нажатая ещё раз кнопка
  // закрывает область - так автор освобождает экран под модель.
  dom.showgen.addEventListener("click", () => selectPanel(state.panel === "output" ? null : "output"));
  dom.showrender.addEventListener("click", () => {
    state.renderDoc = !state.renderDoc;
    shell.remember(localStorage, shell.UI_KEYS.render, state.renderDoc ? "1" : "0");
    paintResult();
  });
  // Состояние области спрашивается у страницы, а не у списка: в области две
  // записи, и список диагностик скрыт и тогда, когда показан журнал прогона.
  dom.showdiag.addEventListener("click", () => showDiagnosticsPane(document.body.dataset.diag === "off"));
  for (const mode of ["current", "history"]) {
    dom[`diag-${mode}`].addEventListener("click", () => {
      state.diagnosticMode = mode;
      drawDiagnostics();
    });
  }
  dom.diagclear.addEventListener("click", () => clearDiagnostics());
  dom.diagnostics.addEventListener("scroll", () => markDiagnosticsMore());
  dom.showtree.addEventListener("click", () => showTree(document.body.dataset.tree === "off"));
  // Запись выделяется щелчком: в длинном списке так не теряют место, к которому
  // вернулись. Выделена всегда одна - это отметка чтения, а не отбор. Правило
  // одно на журнал прогона и на список диагностик: у них одна форма записи.
  for (const list of [dom.trace, dom.diagnostics]) {
    list.addEventListener("click", (event) => {
      const line = event.target.closest(".row");
      if (line && list.contains(line) && !line.dataset.tick) markRow(list, line);
    });
  }
  // Журнал прогона убирается со схемы кнопкой: лист и журнал читают вместе, но
  // когда рисунок велик, полоса строк отнимает у него половину области.
  showDiagTab(shell.setting(localStorage, shell.UI_KEYS.diagTab, "diagnostics"));
  dom["showdiag-tab"].addEventListener("click", () => showDiagTab("diagnostics"));
  dom["showtrace-tab"].addEventListener("click", () => showDiagTab("trace"));
  dom.share.addEventListener("click", share);
  dom.buildsettings.addEventListener("click", () => state.buildSettings?.open());
  dom.copyout.addEventListener("click", copyShown);
  dom.saveout.addEventListener("click", saveShown);
  dom.modes.addEventListener("click", (event) => {
    const mode = event.target.closest("[data-mode]");
    if (mode) selectMode(mode.dataset.mode);
  });

  // Наведение: подсказка идёт в строку состояния, а не всплывающим окном. Всплывашка
  // над кодом закрывает сам код, а на устройстве без наведения её не существует вовсе
  // (правило образца: `hover` есть не везде).
  dom.editor.addEventListener("mousemove", onHover);
  dom.editor.addEventListener("mouseleave", () => say("", "ok"));

  // Alt+клик - переход к объявлению и подсветка использований: правая рука остаётся на
  // мыши, а сочетание не занято браузером.
  dom.editor.addEventListener("click", (event) => {
    if (!event.altKey) return;
    event.preventDefault();
    declarationAndUses();
  });

  // F2 - переименование, как в редакторах на машине.
  dom.editor.addEventListener("keydown", (event) => {
    if (event.key === "F2") {
      event.preventDefault();
      renameSymbol();
    }
  });

  // Несохранённая работа не теряется молча: подтверждение ухода - единственное,
  // что браузер позволяет здесь сделать.
  //
  // Спрашиваем, пока работа расходится с сохранённым, а не "пока в редакторе есть
  // текст". Текст есть всегда - с первого открытия там пример, - и безусловный вопрос
  // приучает отвечать "уйти" не читая, то есть перестаёт защищать.
  window.addEventListener("beforeunload", (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
}

const saveDraft = draft.debounce(() => {
  if (state.document !== "text") return;
  state.dirty = false;
  // Черновик открытого файла проекта ключуется проектом и файлом (`v2`), а безымянный
  // буфер остаётся под прежним ключом: им пользуется тот, кто не входил вовсе, и терять
  // его при появлении проектов незачем.
  const layout = state.scheme ? state.scheme.text() : "";
  const problem = account.editing()
    ? account.keepDraft(state.editor.value(), state.target, state.args, layout)
    : draft.save(localStorage, {
        source: state.editor.value(),
        scenario: state.scenario,
        target: state.target,
        args: state.args,
        layout,
      });
  if (problem) say(t(problem.key, problem.params), "warning");
}, 400);

function applyState(restored) {
  state.document = "text";
  state.target = restored.target || state.target;
  state.args = restored.args ?? "";
  // Сценарий не задан - остаётся прежним, а не пустеет: с появлением нескольких
  // сценариев (09n) он живёт своим файлом, и открытие модели его не касается. Прежняя
  // запись `?? ""` очищала бы область при каждом открытии.
  if (restored.scenario !== undefined) state.scenario = restored.scenario ?? "";
  // Род открытого файла (09n): пусто - модель, как было до появления пояснений.
  state.kind = restored.kind ?? "takt";
  state.file = restored.file ?? "";
  // Раскладка схемы приходит вместе с моделью (файл проекта, черновик, ссылка); не
  // пришла - лист пуст, и состояния встанут по ярусам.
  state.layoutFile = restored.layoutFile ?? null;
  if (state.scheme) {
    const read = layoutFile.parse(restored.layout ?? "");
    state.scheme.setLayout(read.layout);
    if (read.problem) say(t(read.problem.key, read.problem.params), "warning");
  }
  setPick("target", state.target);
  dom.args.value = state.args;
  drawFlags();
  state.scenarioEditor.setValue(state.scenario);
  paintScenario();
  // Текста нет - область пуста: образец на месте открытого файла читался бы как
  // чужая работа. Он остаётся у нового проекта "по шаблону", где его просят явно.
  state.editor.setValue(restored.source ?? "");
  showKind();
}

/** Что имеет канон записи (см. `format` и `canonOf`). */
const HAS_CANON = new Set(["takt", "scenario"]);

/**
 * Приводит страницу к роду открытого файла.
 *
 * Подпись области - ключ словаря, а не текст: текст оболочки строит одна
 * точка, и написанная здесь строка была бы вторым словарём.
 */
function showKind() {
  // Чем показать файл, решает его род: модель правится кодом, сценарий - своим
  // полем, раскладка показывается схемой, пояснение - разметкой. Отдельных
  // областей у них нет: это такие же файлы проекта, как модель.
  // Пояснение правится как текст - тем же редактором и с подсветкой разметки.
  showSource({ scenario: "scenario", layout: "scheme" }[state.kind] ?? "code");
  // Ключи сборки к пояснению отношения не имеют: вкладки уходят вместе с выводом цели,
  // а их место занимает показ.
  if (state.panel === "output") selectPanel("output");
}

/** Правка текста: подсветка, диагностики, вывод цели. */
/**
 * Строит вкладку ключей сборки по строке `state.args`.
 *
 * Состояние берётся из строки на каждую перерисовку: строка - единственная
 * величина, а конструктор лишь её вид. Ключ, которого опись не знает, едет
 * обратно как есть (`rest`) - страница не вправе терять то, чего не знает.
 */
function drawFlags() {
  if (!dom.flags) return;
  const parsed = flags.parse(state.args);
  const target = state.target;
  dom.flags.replaceChildren();

  const change = () => {
    state.args = flags.line(parsed, target);
    dom.args.value = state.args;
    drawFlags();
    compile();
    saveDraft();
  };

  for (const spec of flags.FLAGS) {
    const chosen = parsed.chosen.get(spec.key) ?? { on: false };
    parsed.chosen.set(spec.key, chosen);
    const usable = flags.applicable(spec, target);

    const box = document.createElement("div");
    box.className = "flag" + (chosen.on ? " on" : "") + (usable ? "" : " unusable");

    const head = document.createElement("label");
    head.className = "flag-head";
    const box_ = document.createElement("input");
    box_.type = "checkbox";
    box_.checked = Boolean(chosen.on);
    box_.disabled = !usable;
    box_.addEventListener("change", () => {
      chosen.on = box_.checked;
      if (chosen.on && spec.clash) {
        const other = parsed.chosen.get(spec.clash);
        if (other) other.on = false;
      }
      change();
    });
    const name = document.createElement("span");
    name.className = "flag-name";
    name.textContent = spec.key;
    head.append(box_, name);
    box.append(head);

    const why = document.createElement("div");
    why.className = "flag-why";
    why.textContent = t(spec.label);
    box.append(why);

    if (chosen.on && usable) box.append(flagValue(spec, chosen, target, change));
    if (!usable) box.append(notice(t("flags.notForTarget", { target })));
    else if (chosen.on && spec.choices && !flags.allows(spec, chosen.value ?? spec.fallback, target)) {
      box.append(notice(t("flags.valueNotForTarget", { value: chosen.value ?? spec.fallback })));
    }
    dom.flags.append(box);
  }

  const usable = flags.FLAGS.filter((spec) => flags.applicable(spec, target)).length;
  dom["flags-applies"].textContent = t("flags.applies", { n: usable, all: flags.FLAGS.length });
  drawGenSummary();
}

/** Выбор значения ключа: сегменты для набора, поля для чисел. */
function flagValue(spec, chosen, target, change) {
  const row = document.createElement("div");
  row.className = "flag-value";
  if (spec.choices) {
    const group = document.createElement("div");
    group.className = "seg";
    for (const value of spec.choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = value;
      button.setAttribute("aria-pressed", String((chosen.value ?? spec.fallback) === value));
      button.disabled = !flags.allows(spec, value, target);
      button.addEventListener("click", () => {
        chosen.value = value;
        change();
      });
      group.append(button);
    }
    row.append(group);
  }
  for (const number of spec.numbers ?? []) {
    const label = document.createElement("label");
    label.className = "flag-number";
    label.append(document.createTextNode(number.name));
    const input = document.createElement("input");
    input.type = "number";
    input.min = number.min;
    input.max = number.max;
    input.value = chosen[number.name] ?? number.fallback;
    input.addEventListener("change", () => {
      chosen[number.name] = Number(input.value);
      change();
    });
    label.append(input);
    row.append(label);
  }
  return row;
}

/** Строка-замечание внутри карточки ключа. */
function notice(text) {
  const node = document.createElement("div");
  node.className = "flag-note";
  node.textContent = text;
  return node;
}

/** Красит сценарий как JSON: разбор свой, раскладчик строк общий. */
function paintScenario() {
  state.scenarioEditor.highlight({ marks: jsonSpans.spans(state.scenario) }, []);
}

function onEdit() {
  // Работа разошлась с сохранённым: запись черновика отложена, и до неё уходить со
  // страницы без вопроса нельзя.
  state.dirty = true;
  refresh();
  saveDraft();
}

function refresh() {
  paintResult();
  if (state.document !== "text") {
    state.verifyPanel?.close();
    state.scenarioPanel?.invalidate();
    state.signalPanel?.invalidate("no-document");
    state.debugStop?.invalidate("no-document");
    if (state.running) state.worker?.postMessage({ type: "stop" });
    stopRecording();
    dom.output.replaceChildren();
    state.outFiles = [];
    state.diagnosticState.clear();
    drawDiagnostics();
    return;
  }
  state.verifyPanel?.observe();
  const source = state.editor.value();
  diagnosticsContext();
  const sourceKey = JSON.stringify([state.file, state.kind, source, projectFiles()]);
  const epoch = state.signalPanel?.epoch;
  state.signalPanel?.invalidate(sourceKey);
  if (state.debugStop?.invalidate(sourceKey) && state.running) state.worker?.postMessage({ type: "stop" });
  if (epoch !== state.signalPanel?.epoch) {
    clearHistory();
    state.scenarioPanel?.invalidate();
  }
  // Пояснение не компилируется и не судится: у текста нет ни диагностик, ни вывода
  // цели, и позвать компилятор значило бы напечатать отказ на том, что моделью не
  // является.
  if (state.kind === "phys") {
    state.editor.highlight({ marks: jsonSpans.spans(source) }, []);
    showDiagnostics([]);
    return;
  }
  if (state.kind === "markdown") {
    state.editor.highlight({ marks: md.spans(source) }, []);
    showDiagnostics([]);
    showDoc();
    return;
  }
  // Карта адресов - не модель: её судит компилятор, когда собирает цель с адресами
  // (`--address-map`), а своего разбора у страницы нет. Текст красится лексером
  // языка: комментарии, имена и числа у карты те же.
  if (state.kind === "address_map") {
    state.editor.highlight(state.bridge.tokens(source), []);
    showDiagnostics([]);
    return;
  }
  const diagnosticRequest = state.diagnosticState.begin("analysis");
  const diagnostics = state.bridge.diagnostics(source, projectFiles());
  const tokens = state.bridge.tokens(source);
  state.editor.highlight(tokens, diagnostics.diagnostics ?? []);
  showDiagnostics(diagnostics.diagnostics ?? [], diagnosticRequest);
  compile();
  drawScheme();
}

/**
 * Перестраивает схему по тексту, когда она показана.
 *
 * Показана ли схема, знает область кода (`state.shown`), а не область вывода:
 * схема - один из показов открытого файла, наравне с кодом и сценарием. Пока
 * признак брался у панели вывода, значение "схема" не появлялось там никогда, и
 * граф не перестраивался ни на правку модели, ни на открытие раскладки.
 *
 * Непоказанная схема не считается: граф модели на каждую правку текста - работа,
 * и печатать её в невидимую область незачем (то же правило, что у вывода цели).
 *
 * @param {boolean} opened схему только что открыли: после отрисовки лист
 *   проверяется на видимость (`Scheme.ensureVisible`).
 */
function drawScheme(opened = false) {
  if (state.shown !== "scheme" || !state.bridge || !state.scheme) return;
  if (state.kind === "markdown" || state.kind === "address_map" || state.kind === "phys") {
    state.scheme.setGraph(null);
    return;
  }
  const files = projectFiles();
  const root = state.scheme.layout.project ?? state.file;
  const source = root === state.file ? state.editor.value() : files[root];
  state.scheme.setGraph(root
    ? state.bridge.graph(source ?? "", root, files, Boolean(state.scheme.layout.project))
    : state.bridge.graph(state.editor.value()));
  if (opened) state.scheme.ensureVisible();
}

/** Курсор в объявлении состояния подсвечивает его узел на схеме. */
const syncCursor = draft.debounce(() => {
  if (state.shown !== "scheme" || !state.scheme || !dom.editor.contains(document.activeElement)) return;
  const at = state.editor.position();
  if (at) state.scheme.highlight(at.line, at.character, state.file);
}, 120);

/** Показывает разметку пояснения: узлы строит `md.js`, а не `innerHTML`. */
let docImages = null;
function showDoc() {
  if (state.kind !== "markdown") return;
  if (!docImages) {
    docImages = new DocImages(dom.doc, api.resourceBlob);
    api.onSessionChange(() => docImages.clear());
  }
  docImages.show(state.editor.value(), account.projectId(), state.file, account.resourcesVersion(), canRender() && state.renderDoc);
}

/** Контекст результата включает весь проект, файл, текст и параметры цели. */
function diagnosticsContext() {
  return state.diagnosticState.activate({
    model: JSON.stringify([account.projectId(), state.file]),
    kind: state.kind,
    source: state.editor?.value() ?? "",
    files: projectFiles(),
    target: state.target,
    args: state.args,
  });
}

function showDiagnostics(items, request) {
  diagnosticsContext();
  request ??= state.diagnosticState.begin("analysis");
  state.diagnosticState.complete(request, items);
  drawDiagnostics();
}

function showTargetDiagnostics(items, request) {
  diagnosticsContext();
  request ??= state.diagnosticState.begin("target");
  state.diagnosticState.complete(request, items);
  drawDiagnostics();
}

/** Текущие результаты заменяются целиком; история никогда не служит текущим DOM. */
function drawDiagnostics() {
  const store = state.diagnosticState;
  const history = state.diagnosticMode === "history";
  const atEnd = dom.diagnostics.scrollTop + dom.diagnostics.clientHeight >= dom.diagnostics.scrollHeight - 4;
  dom.diagnostics.replaceChildren();
  const append = (item, record) => {
    const at = item.range;
    const where = at ? `${at.start_line + 1}:${at.start_character + 1}: ` : "";
    const code = item.code ? `[${item.code}] ` : "";
    const stale = record && store.stale(record);
    const prefix = record ? `${diagnosticStamp(record)}${stale ? t("diagnostics.stale") + " · " : ""}` : "";
    const node = row(`${prefix}${where}${code}${item.message}`, item.severity ?? "error");
    if (at) {
      node.tabIndex = 0;
      node.setAttribute("role", "button");
      const navigate = () => {
        // Свежесть спрашивается в момент перехода, а не только при отрисовке.
        if (record && store.stale(record)) {
          if (record.context.model !== store.context?.model) {
            say(t("diagnostics.otherFile"), "warning");
            return;
          }
          say(t("diagnostics.staleNavigation"), "warning");
        }
        jump(at.start_line, at.start_character);
      };
      node.addEventListener("click", navigate);
      node.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); navigate(); }
      });
    }
    dom.diagnostics.append(node);
  };
  if (history) {
    for (const record of store.history) {
      if (record.items.length) for (const item of record.items) append(item, record);
      else append({ message: t("diagnostics.none"), severity: "ok" }, record);
    }
  } else {
    for (const item of store.current()) append(item);
  }
  if (!dom.diagnostics.children.length) {
    const text = history ? t("diagnostics.noHistory") : store.cleared ? t("diagnostics.cleared") :
      !store.last() ? t("diagnostics.unchecked") : t("diagnostics.none");
    const node = row(text, "ok");
    node.classList.add("row-none");
    dom.diagnostics.append(node);
  }
  const last = store.last();
  dom["diag-context"].textContent = history ? t("diagnostics.historyContext") :
    last ? diagnosticStamp(last) : t("diagnostics.unchecked");
  for (const mode of ["current", "history"]) {
    dom[`diag-${mode}`].setAttribute("aria-pressed", String(state.diagnosticMode === mode));
  }
  dom.diagclear.disabled = history && state.diagTab !== "trace";
  if (atEnd) dom.diagnostics.scrollTop = dom.diagnostics.scrollHeight;
  markDiagnosticsMore();
}

function diagnosticStamp(record) {
  const context = record.context;
  const [, file] = JSON.parse(context.model);
  return t("diagnostics.stamp", { time: record.time, file: file || t("diagnostics.buffer"),
    revision: context.revision, target: context.target,
    check: record.kind === "analysis" ? t("diagnostics.check.analysis") : t("diagnostics.check.target"), id: record.id });
}

function rotateDiagnostics() {
  state.diagnosticState.keep = state.diagKeep;
  state.diagnosticState.trim();
  drawDiagnostics();
}

/** Очистка текущего набора не удаляет историю проверок. */
function clearDiagnostics() {
  if (state.diagTab === "trace") { dom.trace.replaceChildren(); return; }
  state.diagnosticState.clear();
  drawDiagnostics();
}

/**
 * Отмечает, что записи есть и ниже видимой кромки.
 *
 * Затенение ставится по факту прокрутки, а не правилом: правило блёкло бы и на
 * последней записи, под которой ничего нет.
 */
function markDiagnosticsMore() {
  const more =
    dom.diagnostics.scrollHeight - dom.diagnostics.scrollTop - dom.diagnostics.clientHeight > 2;
  dom.diagnostics.classList.toggle("more", more);
}

function jump(line, character) {
  // Своего обхода узлов здесь нет: правило "смещение ↔ точка DOM" живёт в редакторе
  // одним носителем. Пока его считали по месту, три места считали по-разному, и
  // переводы строк не знало ни одно (см.
  state.editor.moveTo(line, character);
}

/** Подсказка при наведении: тип и объявление под курсором мыши. */
const onHover = draft.debounce((event) => {
  const at = state.editor.positionAt(event.clientX, event.clientY);
  if (!at) return;
  const reply = state.bridge.hover(state.editor.value(), at.line, at.character);
  // Пусто - не ошибка: под курсором просто нет имени, и молчание здесь верно.
  say(reply.ok ? (reply.contents ?? "") : "", "ok");
}, 120);

/** Переход к объявлению и показ использований символа под курсором. */
function declarationAndUses() {
  const at = state.editor.position();
  const source = state.editor.value();
  const uses = state.bridge.references(source, at.line, at.character);
  const target = state.bridge.goto(source, at.line, at.character);
  if (target.ok && target.range) {
    jump(target.range.start_line, target.range.start_character);
    say(
      t("editor.declaration", {
        line: target.range.start_line + 1,
        uses: uses.ranges?.length ?? 0,
      }),
      "ok"
    );
    return;
  }
  say(t("editor.noSymbol"), "warning");
}

/** Переименование символа под курсором. */
function renameSymbol() {
  const at = state.editor.position();
  const source = state.editor.value();
  const newName = prompt(t("editor.renamePrompt"));
  if (!newName) return;
  const reply = state.bridge.rename(source, at.line, at.character, newName);
  if (!reply.ok) {
    // Отказ переименования назван причиной слоя: "полнота или отказ" - его правило, и
    // прятать причину значило бы оставить автора в догадках.
    say(reply.error?.message ?? t("editor.renameUnavailable"), "warning");
    return;
  }
  // Правки применяются С конца: иначе каждая сдвигала бы координаты следующих, и текст
  // расползся бы.
  const edits = [...(reply.edits ?? [])].sort(
    (a, b) => b.range.start_line - a.range.start_line || b.range.start_character - a.range.start_character
  );
  let text = source;
  for (const edit of edits) {
    const from = positionToOffset(text, edit.range.start_line, edit.range.start_character);
    const to = positionToOffset(text, edit.range.end_line, edit.range.end_character);
    text = text.slice(0, from) + edit.new_text + text.slice(to);
  }
  state.editor.setValue(text);
  // Ключи раскладки едут за именем: иначе каждое переименование роняло бы позицию.
  const first = edits[0];
  if (first) {
    const from = positionToOffset(source, first.range.start_line, first.range.start_character);
    const to = positionToOffset(source, first.range.end_line, first.range.end_character);
    state.scheme.renamed(source.slice(from, to), newName);
  }
  say(t("editor.renamed", { count: edits.length }), "ok");
}

/** Компилирует текущей целью и показывает вывод. */
function compile() {
  if (state.document !== "text") return;
  if (state.kind !== "takt") {
    showTargetDiagnostics([]);
    return;
  }
  // Панель закрыта - генерации нет вовсе: печатать в невидимую область работа впустую.
  // Диагностика при этом идёт своим путём: её показывает область под моделью. Мост
  // может быть ещё не загружен: панель выбирается до модуля (страница помнит её с
  // прошлого раза), и без этой проверки старт падает целиком - страница показывает
  // "модуль не загрузился" при живом модуле.
  if (!state.bridge || state.panel !== "output") {
    showTargetDiagnostics([]);
    return;
  }
  // Цель с адресами собирается картой проекта: файл носит имя проекта, как и его
  // первая модель (`<проект>.takt-map`). Нет файла - отказ словами, а не сборка по
  // адресам модели. Карта, названная в ключах явно, сильнее.
  let args = state.args;
  if (project.ADDRESS_TARGETS.includes(state.target) && !project.namesAddressMap(args)) {
    const map = account.addressMap();
    if (!map?.present) {
      state.outFiles = [];
      dom.output.replaceChildren();
      drawGenFiles();
      const message = map
        ? t("output.noAddressMap", { target: state.target, file: map.name })
        : t("output.noProjectMap", { target: state.target });
      showTargetDiagnostics([refusal({ code: null, message })]);
      dom.output.appendChild(row(t("output.empty"), "ok"));
      return;
    }
    args = project.withAddressMap(args, map.name);
  }
  if (diagnosticsContext()) {
    showDiagnostics(state.kind === "takt" ? state.bridge.diagnostics(state.editor.value(), projectFiles()).diagnostics ?? [] : []);
  }
  const diagnosticRequest = state.diagnosticState.begin("target");
  const reply = state.bridge.compile(
    state.target,
    args,
    state.editor.value(),
    state.file,
    projectFiles()
  );
  dom.output.replaceChildren();
  state.outFiles = reply.ok ? reply.files ?? [] : [];
  if (!state.outFiles.some((file) => file.name === state.outFile)) state.outFile = state.outFiles[0]?.name ?? "";
  drawGenFiles();
  if (!reply.ok) {
    // Отказ цели - замечание к модели, и место у него то же, что у прочих:
    // панель диагностики. Область вывода при этом не молчит - пустая область
    // читается как поломка, - но говорит она о себе: строить нечего.
    showTargetDiagnostics([refusal(reply.error)], diagnosticRequest);
    dom.output.appendChild(row(t("output.empty"), "ok"));
    return;
  }
  // Показан один файл: какой - выбирают переключатели в полосе панели. Прочие
  // построены и спрятаны - переключение не зовёт сборку заново.
  for (const file of state.outFiles) {
    const box = document.createElement("div");
    box.className = "out-file";
    box.dataset.file = file.name;
    box.hidden = file.name !== state.outFile;
    const header = document.createElement("div");
    header.className = "file-name";
    header.textContent = file.name;
    const body = document.createElement("pre");
    body.className = "file-text";
    paintOutput(body, file.text, header);
    box.append(header, body);
    dom.output.append(box);
  }
  // Предупреждения цели - тоже её замечания к модели: они идут туда же, куда
  // отказ, и рядом с ними стоят замечания разбора.
  showTargetDiagnostics(
    (reply.warnings ?? []).map((warning) => ({
      code: warning.code,
      message: warning.message,
      severity: "warning",
    })), diagnosticRequest
  );
}

/** Переключатели файлов вывода в полосе панели; действия - над показанным файлом. */
function drawGenFiles() {
  dom.genfiles.replaceChildren();
  for (const file of state.outFiles ?? []) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.setAttribute("role", "tab");
    chip.setAttribute("aria-selected", String(file.name === state.outFile));
    chip.setAttribute("aria-pressed", String(file.name === state.outFile));
    chip.textContent = file.name;
    chip.addEventListener("click", () => showOutFile(file.name));
    dom.genfiles.append(chip);
  }
  const has = (state.outFiles ?? []).length > 0;
  dom.copyout.disabled = !has;
  dom.saveout.disabled = !has;
}

/** Показывает один файл вывода; сборку не зовёт - файлы уже построены. */
function showOutFile(name) {
  state.outFile = name;
  for (const box of dom.output.querySelectorAll(".out-file")) box.hidden = box.dataset.file !== name;
  drawGenFiles();
}

/** Показанный файл вывода: `{name, text}` либо `null`. */
function shownFile() {
  return (state.outFiles ?? []).find((file) => file.name === state.outFile) ?? null;
}

/** Копирует показанный файл в буфер обмена. */
async function copyShown() {
  const file = shownFile();
  if (!file) return;
  try {
    await navigator.clipboard.writeText(file.text);
    say(t("gen.copied"), "ok");
  } catch {
    // Буфер обмена требует разрешения и жеста; отказ называется, а не глотается.
    say(t("gen.copyFailed"), "warning");
  }
}

/** Скачивает показанный файл под его именем. */
function saveShown() {
  const file = shownFile();
  if (!file) return;
  const url = URL.createObjectURL(new Blob([file.text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Сводка сборки в шапке генерации: цель и число включённых ключей. */
function drawGenSummary() {
  if (!dom.gensummary) return;
  const on = [...flags.parse(state.args).chosen.values()].filter((chosen) => chosen.on).length;
  dom.gensummary.textContent = t("gen.summary", { target: state.target, n: on });
  state.buildSettings?.paint();
}

/**
 * Отказ цели в форме диагностики.
 *
 * Координата у цели считается от единицы (её печатает `taktc`), а список
 * диагностик - от нуля: разница снимается здесь, в одном месте. Отказ без
 * координаты остаётся без неё - выдуманное место хуже отсутствующего.
 */
function refusal(error) {
  const at = error?.line
    ? { start_line: error.line - 1, start_character: (error.column ?? 1) - 1 }
    : null;
  return {
    code: error?.code,
    message: error?.message ?? t("output.refused"),
    severity: "error",
    ...(at ? { range: at } : {}),
  };
}

/**
 * Красит порождённый файл по правилам его языка (задача,).
 *
 * Отрезки приходят от модуля (`takt_highlight`) в той же форме, что токены
 * исходника, и раскладывает их тот же `paintCode`: своего разбора C, ST, Rust,
 * SystemVerilog в браузере нет - он разошёлся бы и с целями, и с
 * подсветкой блоков кода в документе.
 */
function paintOutput(body, text, header) {
  if (text.length > HIGHLIGHT_LIMIT) {
    body.textContent = text;
    header.append(note(t("output.noHighlight", { limit: HIGHLIGHT_LIMIT })));
    return;
  }
  const reply = state.bridge.highlight(state.target, text);
  if (!reply.ok) {
    // Отказ подсветки - не отказ сборки: файл показывается как есть, а причина
    // называется. Молчаливый чёрный текст выглядел бы дефектом вёрстки.
    body.textContent = text;
    header.append(note(reply.error?.message ?? t("output.highlightFailed")));
    return;
  }
  header.append(note(reply.language));
  body.replaceChildren(paintCode(text, spans(reply)));
}

/** Приписка у имени файла: язык вывода либо причина, по которой цвета нет. */
function note(text) {
  const node = document.createElement("span");
  node.className = "file-note";
  node.textContent = text;
  return node;
}

/**
 * Приводит открытый файл к канону его языка.
 *
 * Кнопка одна, а канонов два: модель приводит к канону компилятор (`taktc fmt`
 * тем же кодом, что на диске), сценарий - печать JSON. Родов, у которых канона
 * нет (пояснение, раскладка), кнопка не касается: она гасится в `showKind`, и
 * этот отказ - защита в глубину.
 */
function format() {
  const canon = canonOf();
  if (canon === "scenario") {
    formatScenario();
    return;
  }
  if (canon !== "takt") {
    say(t("editor.formatNotForKind"), "warning");
    return;
  }
  const reply = state.bridge.format(state.editor.value());
  if (!reply.ok) {
    say(reply.error?.message ?? t("editor.formatUnavailable"), "warning");
    return;
  }
  if (reply.text === null || reply.text === undefined) {
    say(t("editor.alreadyFormatted"), "ok");
    return;
  }
  state.editor.setValue(reply.text);
  say(t("editor.formatted"), "ok");
}

/**
 * Канон сценария - печать JSON с отступом.
 *
 * Неразбираемый текст не форматируется: печать по половине разбора потеряла бы
 * недописанное, а сценарий правят на странице и почти всегда видят
 * недописанным. Отказ называет место - разбор JSON его знает.
 */
function formatScenario() {
  const done = jsonSpans.format(state.scenario);
  if (!done.ok) {
    say(t("editor.formatBadJson", { error: done.error }), "warning");
    return;
  }
  if (done.text === state.scenario) {
    say(t("editor.alreadyFormatted"), "ok");
    return;
  }
  state.scenarioPanel.invalidate();
  updateScenario(done.text);
  say(t("editor.formatted"), "ok");
}

/** Обновляет общий текст сценария и сохраняет его черновик. */
function updateScenario(text, replace = true) {
  state.scenario = text;
  if (replace) state.scenarioEditor.setValue(text);
  paintScenario();
  const problem = account.keepScenarioDraft();
  if (problem) say(t(problem.key, problem.params), "warning");
  saveDraft();
}

async function importScenario(event) {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file || state.running || account.hasProject()) return;
  const sessionCurrent = api.sessionGuard();
  const scenario = state.scenario;
  const sourceFile = state.file;
  const current = () => sessionCurrent() && !state.running && !account.hasProject() &&
    state.scenario === scenario && state.file === sourceFile && input.files[0] === file;
  try {
    const text = await file.text();
    if (!current()) return;
    const steps = readSteps(text);
    input.value = "";
    state.scenarioPanel.invalidate();
    updateScenario(text);
    if (steps.length) dom.budget.value = String(steps.length);
    resetRun();
  } catch (error) {
    if (current()) state.scenarioPanel.refuse(error);
  } finally {
    if (current()) input.value = "";
  }
}

/** Запись начинается с первого такта новой сессии, включая пустые шаги. */
function toggleRecording() {
  if (state.recording?.active) {
    stopRecording();
    return;
  }
  if (state.running) return;
  const id = Date.now();
  const stem = state.file.endsWith(".takt") ? state.file.slice(0, -5) : "model";
  const suffix = `-run-${id.toString(36)}.json`;
  state.recording = {
    id, active: true, steps: [], file: state.file, project: account.projectId(),
    name: stem.slice(0, NAME_CHARS - suffix.length) + suffix,
    hz: project.tickHz(dom.tickhz.value),
  };
  paintRecording();
}

function stopRecording() {
  if (state.recording) state.recording.active = false;
  paintRecording();
}

function paintRecording() {
  const take = state.recording;
  const count = take?.steps.length ?? 0;
  dom["sim-record"].setAttribute("aria-pressed", String(Boolean(take?.active)));
  dom["sim-record"].disabled = state.running && !take?.active;
  dom["sim-record-count"].textContent = !take ? "" : take.hz
    ? t("simRecord.countHz", { n: count, hz: take.hz })
    : t("simRecord.count", { n: count });
  dom["sim-record-download"].hidden = count === 0;
  dom["sim-record-save"].hidden = count === 0 || take?.active || !account.canWrite()
    || account.projectId() !== take?.project || state.file !== take?.file;
  dom["scenario-import-open"].hidden = account.hasProject();
}

/**
 * Поток прогона: один на страницу, сессия в нём живёт между шагами и прогонами.
 *
 * Адрес - от этого модуля: собранная страница лежит в каталоге бандла, и адрес от
 * документа увёл бы запрос в корень.
 */
function worker() {
  if (!state.worker) {
    state.worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
    state.worker.onmessage = (event) => onWorker(event.data ?? {});
  }
  return state.worker;
}

/** Что нужно потоку, чтобы открыть либо продолжить сессию. */
function session() {
  const editor = state.scenarioPanel;
  const take = state.recording;
  if (take?.active && (take.project !== account.projectId() || take.file !== state.file)) {
    stopRecording();
  }
  return {
    signalEpoch: state.signalPanel?.epoch ?? 0,
    editScenario: editor?.open ? state.scenarioEpoch : null,
    recordId: take?.id ?? null,
    record: Boolean(state.recording?.active),
    breakpoint: state.debugStop?.armed ?? null,
    debugEpoch: state.debugStop?.epoch ?? 0,

    wasmUrl: state.build?.wasm ?? new URL(WASM_DEFAULT, location.href).href,
    source: state.editor.value(),
    scenario: editor?.open ? editor.playText : state.scenario,
    tickMs: 0,
    // Частота модельных часов - как `clock` модели; пусто - часы модели.
    tickHz: project.tickHz(dom.tickhz.value),
    files: projectFiles(),
    // Язык ответов прогона: сводку и отказы модуль строит на языке запроса.
    lang: i18n.language(),
    // Длина прогона - ключ `-n`: сценарий задаёт входы, а не число тактов, и после
    // его последнего шага прогон идёт дальше с удержанными значениями.
    steps: editor?.open ? editor.playLength : Number(dom.budget.value) || 10_000,
  };
}

/**
 * Состав проекта для `import`: тексты его моделей, имя - текст.
 *
 * Открытый файл берётся из редактора, а не с сервера: подключение правят рядом с
 * моделью, и сборка обязана видеть набранное, а не сохранённое. Без проекта
 * состав пуст - подключать нечего, и `import` отвечает `SE-013`, словами, что файла нет.
 */
function projectFiles() {
  const files = { ...state.projectTexts };
  if (state.file && (state.kind === "takt" || state.kind === "address_map")) files[state.file] = state.editor.value();
  return files;
}

/** Имя модели без проекта: то же, под которым модуль компилирует буфер. */
const PLAYGROUND = "playground.takt";

/**
 * Перед экспортом раскладка записывается в черновик и в проект: экспорт читает
 * файл, а не холст. Отказ записи в проект не отменяет экспорт - файл уходит в
 * модуль текстом холста, и об отказе сказано словами.
 */
async function keepForExport() {
  saveDraft.now();
  try {
    await account.storeLayout();
  } catch (error) {
    say(t("scheme.layoutNotSaved", { error: String(error?.message ?? error) }), "warning");
  }
}

/**
 * Состав и открытое для экспорта: файлы проекта (либо буфер без проекта), поверх
 * них - набранный текст модели, раскладка холста и сценарий; открытая модель,
 * лист, предел тактов прогона.
 */
async function exportContext() {
  const snap = await account.snapshot();
  const { model, stem, files, scenario } = project.schemeExport(snap, {
    file: state.file || null,
    kind: state.kind,
    source: state.editor.value(),
    layout: state.scheme.text(),
    layoutFile: state.layoutFile,
    projectRoot: state.scheme.layout.project,
    scenario: state.scenario,
  });
  return {
    files,
    main_file: snap?.main_file ?? model,
    main_scenario: snap?.main_scenario ?? null,
    name: snap?.name || stem,
    model,
    sheet: state.scheme.current().key || null,
    scenario,
    steps: Number(dom.budget.value) || null,
    tick_hz: project.tickHz(dom.tickhz.value) || null,
  };
}

/**
 * Адрес модуля экспорта - из той же описи выкладки, что адрес ядра: модули одной
 * выкладки не расходятся у читателя в кеше. Без описи - файл рядом со страницей.
 */
function exportUrl() {
  return state.build?.export_wasm ?? new URL(EXPORT_WASM_DEFAULT, location.href).href;
}

/** Экспорт в потоке прогона: ответ приходит сообщением `exported` со своим номером. */
function exportInWorker(request) {
  return new Promise((resolve) => {
    state.exportSeq += 1;
    state.exports.set(state.exportSeq, resolve);
    worker().postMessage({ type: "export", id: state.exportSeq, exportUrl: exportUrl(), request, lang: i18n.language() });
  });
}

/** Отдаёт файл читателю загрузкой. */
function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Ссылка живёт до конца загрузки: снятая сразу, она отменила бы её.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Запускает прогон в отдельном потоке: до конца модели либо до бюджета. */
function run() {
  if (state.running || !state.scenarioPanel.apply()) return;
  showRun();
  state.running = true;
  setRunButtons({ run: true, step: true, stop: false });
  worker().postMessage({ type: "run", ...session(), delay: project.runDelay(dom.tickdelay.value) });
}

/** Один такт: продолжает открытую сессию либо открывает новую по текущему тексту. */
function stepOnce() {
  if (state.running || !state.scenarioPanel.apply()) return;
  showRun();
  state.running = true;
  setRunButtons({ run: true, step: true, stop: true });
  worker().postMessage({ type: "step", ...session() });
}

/**
 * Куда смотреть во время прогона.
 *
 * Ход показывает схема: узлы подсвечиваются, а журнал идёт под холстом. Открыта
 * она - трогать нечего; открыто другое - схема и открывается, иначе прогон идёт
 * молча.
 */
function showRun() {
  if (!panel("scheme")?.hidden) return;
  showSource("scheme");
}

function stop() {
  state.worker?.postMessage({ type: "stop" });
}

/**
 * Наблюдаемые выходы открытой модели: набор проекта, а без него - отмеченное в сеансе.
 */
function watchedNow() {
  const saved = state.kind === "takt" ? account.watchOf(state.file) : null;
  return saved ?? state.simWatch;
}

/**
 * Открывает либо закрывает панель входов и выходов.
 *
 * Открытие открывает и сессию прогона без такта: поля строятся по портам модели, и
 * задать вход до первого шага читатель вправе.
 */
function toggleSimPanel() {
  const open = dom.simio.getAttribute("aria-pressed") !== "true";
  dom.simio.setAttribute("aria-pressed", String(open));
  state.scheme.panels?.setOpen("io", open);
  if (open) {
    paintRecording();
    state.scenarioPanel.render();
    if (!state.running && !state.scenarioPanel.open) worker().postMessage({ type: "open", ...session() });
  }
}

/**
 * Сброс: автомат возвращается в начальное состояние.
 *
 * Кадры и их строки снимаются; сообщения инструмента остаются в журнале.
 * Подсветка со схемы снимается - активных состояний больше нет,
 * а оставленная подсветка говорила бы о ходе, которого не идёт.
 */
function resetRun() {
  if (state.running) return;
  stopRecording();
  state.scenarioPanel.reset();
  state.worker?.postMessage({ type: "reset" });
  state.signalPanel?.invalidate();
  clearHistory();
  state.scheme?.setRunning([]);
}

function onWorker(message) {
  switch (message.type) {
    case "exportLoading":
      say(t("export.loading"), "ok");
      break;
    case "exported":
      state.exports.get(message.id)?.(message.reply);
      state.exports.delete(message.id);
      break;
    case "opened":
      if (message.signalEpoch !== state.signalPanel.epoch) break;
      clearHistory();
      if (state.recording?.active && message.recordId === state.recording.id) {
        if (state.recording.steps.length) stopRecording();
        else state.recording.hz = message.tickHz;
      }
      if (message.editScenario === state.scenarioEpoch) state.scenarioPanel.progress(0);
      // Новая сессия - новая трасса: прежние строки принадлежали другому тексту либо
      // законченному прогону.
      dom.trace.replaceChildren();
      state.scheme.setRunning([]);
      state.simPanel.setPorts(message.ports, message.values, watchedNow());
      state.scenarioPanel.setPorts(message.ports, message.signals);
      if (message.debugEpoch === state.debugStop.epoch) state.debugStop.setData(message.instances ?? [], message.signals ?? {});
      state.signalPanel.receive(message, true);
      break;
    case "inputsSet":
      state.signalPanel.inputResult(message);
      say(t("simPanel.set"), "ok");
      break;
    case "inputsRefused":
      state.signalPanel.inputResult(message);
      // Отказ эталона - его текстом: он называет имя и причину точнее оболочки.
      dom.trace.appendChild(row(message.message ?? "", "error"));
      say(message.message ?? "", "warning");
      break;
    case "stepped":
      finish();
      break;
    case "reset":
      // Сессия закрыта: следующий пуск начнёт с первого такта. Трасса остаётся -
      // её чистит открытие новой сессии, и до пуска сличать есть что.
      say(t("trace.wasReset"), "ok");
      break;
    case "lines":
      if (message.signalEpoch !== state.signalPanel.epoch) break;
      if (state.recording?.active && message.recordId === state.recording.id) {
        for (const step of message.recorded) state.recording.steps.push(step);
        paintRecording();
      }
      if (state.scenarioPanel.open && message.editScenario === state.scenarioEpoch) {
        state.scenarioPanel.progress(message.done, message.lines.length > 0);
      }
      for (const [index, line] of message.lines.entries()) {
        const tick = message.done - message.lines.length + index + 1;
        const frame = message.frames?.[index];
        if (frame) state.history.append({ ...frame, tick }, message.signalEpoch);
        const node = row(line, "trace");
        if (frame) {
          node.dataset.tick = tick;
          node.tabIndex = 0;
          node.setAttribute("role", "button");
          const select = () => { if (state.history.select(tick)) paintHistory(); };
          node.addEventListener("click", select);
          node.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); }
          });
        }
        dom.trace.appendChild(node);
      }
      for (const node of dom.trace.querySelectorAll("[data-tick]")) {
        if (!state.history.get(Number(node.dataset.tick))) node.remove();
      }
      dom.trace.scrollTop = dom.trace.scrollHeight;
      if (message.frames?.length) paintHistory();
      else if (!state.history.historical) {
        const last = message.active?.length - 1;
        const checks = message.debugEpoch === state.debugStop.epoch ? message.checks?.[last] ?? [] : [];
        state.scheme.setRunning(message.active?.[last] ?? [], message.next?.[last] ?? [], [], checks);
        state.debugStop.explain(checks);
        state.simPanel.setValues(message.values);
        state.signalPanel.receive(message);
      }
      break;
    case "warnings":
      // Код показывается отдельно от текста - как у предупреждений компиляции.
      for (const item of message.items ?? []) {
        const place = item.step ? t("trace.warningStep", { step: item.step }) : "";
        const code = item.code ? `[${item.code}] ` : "";
        dom.trace.appendChild(row(`${code}${place}${item.message}`.trim(), "warning"));
      }
      break;
    case "output":
      // Вывод модели - не замечание к ней: своя строка и свой цвет.
      for (const line of message.lines) dom.trace.appendChild(row(line, "output"));
      break;
    case "finished":
      stopRecording();
      for (const line of message.info ?? []) dom.trace.appendChild(row(line, "ok"));
      for (const line of message.errors ?? []) dom.trace.appendChild(row(line, "error"));
      // Завершённая сессия сохраняет последний кадр для просмотра.
      finish();
      if (!state.history.current) state.scheme.setRunning([]);
      break;
    case "halted":
      if (message.key === "debugStop.hit" && message.debugEpoch !== state.debugStop.epoch) { finish(); break; }
      // Останов называется словами - и по бюджету, и по просьбе автора: молчаливо
      // оборванный прогон неотличим от завершившегося.
      dom.trace.appendChild(row(t(message.key, message.params), "warning"));
      if (message.key === "debugStop.hit") state.debugStop.report(message.key, message.params);
      finish();
      break;
    case "failed":
      stopRecording();
      // Текст модуля сильнее ключа оболочки: он называет причину точнее, чем общее
      // "такт не выполнен", и это его язык, а не наш.
      dom.trace.appendChild(row(message.message ?? t(message.key, message.params), "error"));
      finish();
      if (!state.history.current) state.scheme.setRunning([]);
      break;
    default:
      break;
  }
}

function clearHistory() {
  state.history.clear(state.signalPanel?.epoch);
  state.scheme?.setRunning([]);
  for (const node of dom.trace.querySelectorAll("[data-tick]")) {
    node.remove();
  }
  paintHistory();
}

function paintHistory() {
  const history = state.history;
  state.historyPanel?.render();
  if (state.signalPanel.readOnly !== history.historical) state.signalPanel.closeInput(false);
  state.signalPanel.readOnly = history.historical;
  for (const control of dom["simio-inputs"].querySelectorAll("input, select")) {
    control.disabled = history.historical;
    control.hidden = history.historical;
  }
  const frame = history.current;
  if (frame) {
    state.scheme.setRunning(frame.active, history.historical ? [] : frame.next, history.historical ? frame.transitions : [], frame.checks ?? []);
    state.debugStop.explain(frame.checks ?? []);
    state.signalPanel.setSnapshot(frame.signals, frame.previous_signals);
    state.simPanel.values = frame.values;
    state.simPanel.setValues(frame.values);
  } else {
    state.debugStop?.explain([]);
  }
  for (const node of dom.trace.querySelectorAll("[data-tick]")) {
    node.setAttribute("aria-selected", String(history.selectedTick === Number(node.dataset.tick)));
  }
}

function finish() {
  state.running = false;
  setRunButtons({ run: false, step: false, stop: true });
}

/** Кладёт состояние редактора в адресную строку и в буфер обмена. */
async function share() {
  const fragment = await encodeState({
    version: state.version,
    source: state.editor.value(),
    scenario: state.scenario,
    target: state.target,
    args: state.args,
    // Раскладка едет в ссылке только непустой: пустая - умолчание, и место в ссылке ей
    // не нужно.
    layout: state.scheme.text() === layoutFile.canonical(layoutFile.empty()) ? "" : state.scheme.text(),
  });
  if (await build.outdated(state.build)) dom.update.hidden = false;
  const url = `${location.origin}${location.pathname}#${fragment}`;
  history.replaceState(null, "", `#${fragment}`);
  try {
    await navigator.clipboard.writeText(url);
    say(t("share.copied", { length: url.length }), "ok");
  } catch {
    // Буфер обмена требует разрешения и жеста; ссылка уже в адресной строке - сказать
    // об этом важнее, чем промолчать об отказе.
    say(t("share.inAddressBar"), "warning");
  }
}

/**
 * Показывает панель правой области: генерацию, симуляцию либо ни одной.
 *
 * Скрытая генерация не выполняется: при закрытой панели проверяются только
 * синтаксис и семантика. Печатать вывод в
 * невидимую область - работа впустую, а на большой модели она заметна.
 *
 * Панель ровно одна: область под них одна, и держать в ней два ответа
 * сразу негде. Обе отжаты - область уходит целиком, и модель занимает экран.
 */
/**
 * Панель правой области по имени.
 *
 * Ищется внутри рабочей области, а не по документу: `data-panel` стоит и на `body`
 * (текущая панель для стилей), и запрос по документу первым находил бы `body`, когда
 * его значение совпадает с искомым, - панель при этом оставалась бы на экране.
 */
function panel(name) {
  return document.querySelector(`.work [data-panel="${name}"]`);
}

function panels(...names) {
  return names.map(panel).filter(Boolean);
}

/**
 * Показывает или прячет журнал диагностик.
 *
 * Правило смотрит на состояние страницы (`body[data-diag]`), а не прячет узлы
 * по одному: дорожка сетки, оставшаяся от спрятанной области, держала бы пустое
 * место, а ручка, которой нечего делить, тянулась бы в пустоту.
 */
function showDiagnosticsPane(show) {
  document.body.dataset.diag = show ? "on" : "off";
  dom.hsplit.hidden = !show;
  dom["diagnostics-head"].hidden = !show;
  if (show) showDiagTab(state.diagTab);
  else {
    dom.diagnostics.hidden = true;
    dom.trace.hidden = true;
  }
  dom.showdiag.setAttribute("aria-pressed", String(show));
  shell.remember(localStorage, shell.UI_KEYS.diagnostics, show ? "1" : "0");
}

/**
 * Показывает или прячет путь открытого файла и ревизию в шапке.
 *
 * Это сведения о месте работы, а не о самой работе: кто помнит, где он, вправе
 * освободить строку. Признак стоит на `body` - показ решает одно правило, а не
 * перечисление узлов по одному.
 */
function showCrumbs(show) {
  state.crumbsShown = show;
  document.body.dataset.crumbs = show ? "on" : "off";
  shell.remember(localStorage, shell.UI_KEYS.crumbs, show ? "1" : "0");
}

/**
 * Ставит структуру проекта на выбранную сторону.
 *
 * Сторона - настройка читателя: место рабочего инструмента выбирает тот, кто им
 * работает. Раскладку меняет одно правило по признаку на `body`; ручка размера
 * спрашивает сторону сама и меняет вместе с ней ось.
 */
function showTreeSide(side) {
  state.treeSide = shell.TREE_SIDES.includes(side) ? side : shell.TREE_SIDE_DEFAULT;
  document.body.dataset.treeside = state.treeSide;
  shell.remember(localStorage, shell.UI_KEYS.treeSide, state.treeSide);
  measureTree();
}

/**
 * Наименьший размер структуры проекта: столько, чтобы имена файлов были видны.
 *
 * Меряется содержимое, а не берётся число из стиля: имена файлов пишет автор, и
 * их длину знает только шрифт. Верхняя граница - половина экрана: имя длиннее
 * неё сокращается затенением, а не растит панель через всю страницу.
 */
function measureTree() {
  if (!dom.tree) return 0;
  const vertical = state.treeSide === "top" || state.treeSide === "bottom";
  if (vertical) {
    // Стоя сверху или снизу, структура делит высоту, и мера у неё другая: шапка,
    // полоса действий и хотя бы одна запись. Имена там уходят вширь, где места
    // столько же, сколько у страницы.
    const head = dom.tree.parentElement?.firstElementChild?.offsetHeight ?? 0;
    const tools = dom.tree.parentElement?.querySelector(".tree-tools")?.offsetHeight ?? 0;
    const line = dom.tree.querySelector(".tree-file")?.offsetHeight ?? 24;
    const room = Math.min(window.innerHeight / 2, head + tools + line * 2);
    document.documentElement.style.setProperty("--tree-min-y", `${Math.round(room)}px`);
    return room;
  }
  // Меряется текст, а не узел: строка дерева растянута во всю его ширину, и
  // ширина узла отвечала бы шириной панели. Пока мерили её, нижняя граница
  // росла вслед за растянутой панелью, и сузить дерево было уже нечем.
  const ruler = document.createRange();
  let need = 0;
  for (const node of dom.tree.querySelectorAll(".tree-file, .tree-kind")) {
    ruler.selectNodeContents(node);
    need = Math.max(need, ruler.getBoundingClientRect().width);
  }
  // Полоса действий тоже часть области, но мерится она **одной кнопкой**, а не
  // собой: кнопки переносятся по строкам, и ширина полосы всегда равна ширине
  // панели - взяв её, нижняя граница росла бы вслед за растянутой панелью, и
  // сузить дерево было бы уже нечем.
  const button = dom.tree.parentElement?.querySelector(".tree-tools .icon-btn:not([hidden])");
  const least = button ? button.getBoundingClientRect().width + TREE_PADDING : 0;
  const room = Math.min(window.innerWidth / 2, Math.max(need + TREE_PADDING, least));
  document.documentElement.style.setProperty("--tree-min", `${Math.round(room)}px`);
  return room;
}

/** Поля области дерева: отступы записи и место под полосу прокрутки. */
const TREE_PADDING = 32;

/**
 * Наименьшая высота журнала диагностик: шапка и одна запись.
 *
 * Меряется по месту, а не берётся числом: высота шапки и строки зависят от
 * кегля, а его выбирает читатель.
 */
function diagLeast() {
  const head = dom["diagnostics-head"]?.offsetHeight ?? 0;
  const line = dom.diagnostics?.firstElementChild?.offsetHeight ?? 22;
  const modes = dom["diag-modes"]?.hidden ? 0 : dom["diag-modes"]?.offsetHeight ?? 0;
  const least = head + modes + line;
  document.documentElement.style.setProperty("--diag-min", `${Math.round(least)}px`);
  return least;
}

/**
 * Показывает либо прячет структуру проекта.
 *
 * Правило смотрит на состояние страницы (`body[data-tree]`), а не прячет узлы
 * по одному: иначе ручка ширины осталась бы висеть у края и тянула бы долю
 * области, которой на экране нет.
 */
function showTree(show) {
  document.body.dataset.tree = show ? "on" : "off";
  dom.showtree.setAttribute("aria-pressed", String(show));
  shell.remember(localStorage, shell.UI_KEYS.treeShown, show ? "1" : "0");
}

/**
 * Показывает в области кода то, чем открытый файл смотрят.
 *
 * Область одна на все роды файлов: читатель работает с тем, что выбрал в
 * структуре проекта, и вторая область под сценарий или схему заставляла бы его
 * помнить, где что живёт.
 */
function showSource(what) {
  if (state.document === "none") what = "none";
  if (state.document === "gif" && what !== "none") what = "gif";
  document.body.dataset.document = state.document;
  if (what !== "gif") document.dispatchEvent(new Event("takt-resource-close"));
  const scheme = panel("scheme");
  dom["show-simulation"].hidden = state.kind !== "takt";
  dom["show-simulation"].setAttribute("aria-pressed", String(what === "scheme"));
  state.shown = what;
  // "none" - показывать нечего (проект закрыт): все показы гаснут разом, и
  // подпись области молчит вместе с ними.
  // Подпись области и имя рядом с ней говорят о показанном, а не об открытом
  // файле: сценарий и раскладку открывают, не меняя рода, и подпись "Модель" над
  // сценарием читалась бы как потерянная модель.
  const own =
    state.kind === "markdown" ? "source.titleDoc" : state.kind === "phys" ? "phys.title" : state.kind === "address_map" ? "source.titleMap" : "source.title";
  const shownKey = what === "scenario" ? "source.titleScenario" : "source.titleScheme";
  const key = what === "gif" ? "gif.title" : what === "code" || what === "none" ? own : shownKey;
  dom.sourcetitle.dataset.i18n = key;
  dom.sourcetitle.textContent = t(key);
  dom.openfilename.textContent = what === "scenario" ? state.scenarioFile : state.file;
  dom.editor.hidden = what !== "code";
  dom.scenario.hidden = what !== "scenario";
  if (scheme) scheme.hidden = what !== "scheme";
  if (what === "scheme") drawScheme(true);
  // Канон применяется к тому, что показано, а не к роду открытого файла: сценарий
  // и раскладку открывают, не меняя рода (щелчок по сценарию не подменяет модель),
  // и по роду кнопка судила бы о невидимом тексте.
  if (dom.format) dom.format.disabled = !HAS_CANON.has(canonOf());
  paintResult();
}

/** Канон того, что показано: `takt` - модель, `scenario` - JSON, иначе - никакого. */
function canonOf() {
  if (state.shown === "scenario") return "scenario";
  if (state.shown === "code" && state.kind === "takt") return "takt";
  return "";
}

/** Рендер принадлежит только явно выбранному Markdown, а не старому буферу. */
function canRender() {
  return state.document === "text" && state.kind === "markdown" && state.shown === "code";
}

function paintResult() {
  const markdown = state.kind === "markdown";
  const renderable = canRender();
  const render = renderable && state.renderDoc;
  const output = state.document === "text" && !markdown && state.panel === "output";
  // Исходник остаётся в DOM: переключение не трогает текст, undo и позицию.
  dom.editor.hidden = state.shown !== "code" || state.document !== "text" || render;
  dom.showrender.hidden = !renderable;
  dom.showrender.setAttribute("aria-pressed", String(state.renderDoc));
  dom.showgen.hidden = markdown;
  dom.showgen.setAttribute("aria-pressed", String(state.panel === "output"));
  dom.gentools.hidden = markdown;
  dom.gensummary.hidden = markdown;
  const title = markdown ? "source.titleDoc" : "gen.title";
  dom.gentitle.dataset.i18n = title;
  dom.gentitle.textContent = t(title);
  for (const shown of panels("output")) shown.hidden = !output;
  dom.doc.hidden = !render;
  document.body.dataset.panel = output ? "output" : "none";
  // На узком экране у Markdown нет соседнего вывода: он смотрится в области файла.
  if (renderable && document.body.dataset.mode === "output") selectMode("source");
  if (render) showDoc();
  else docImages?.clear();
}

function selectPanel(name) {
  state.panel = name;
  paintResult();
  // Генерация модели помнит свой выбор; рендер Markdown хранится отдельно.
  shell.remember(localStorage, shell.UI_KEYS.panel, name ?? "none");
  if (name === "output") compile();
}

/**
 * Выбирает область на узком экране: модель, вывод или прогон.
 *
 * Слушателя изменения размера окна здесь нет и не нужно: какая раскладка
 * действует, решает CSS по ширине. Расширив окно, автор видит обе области при
 * любом выбранном режиме - а `resize`-обработчик пришлось бы держать
 * согласованным с медиазапросом, то есть завести второй носитель порога.
 */
function selectMode(name) {
  if (name === "output" && canRender()) name = "source";
  document.body.dataset.mode = name;
  for (const mode of dom.modes.querySelectorAll("[data-mode]")) {
    const active = mode.dataset.mode === name;
    mode.classList.toggle("active", active);
    mode.setAttribute("aria-selected", String(active));
  }
  // Область на узком экране открывается вместе со своим режимом: выбрав её в
  // полке, читатель просит показать именно её, и отжатая кнопка показа спорила
  // бы с этой просьбой.
  if (name === "output") selectPanel("output");
  if (name === "tree") showTree(true);
}

/**
 * Строка списка: диагностика, замечание прогона, строка трассы.
 *
 * У записи журнала есть колонка рода - слово, а не только цвет: цветом одним
 * состояние не передаётся (правило доступности книги оформления), да и рода у
 * прогона три - шаг, замечание, вывод модели. У шага колонка пуста: строка сама
 * называет себя тактом, и слово "шаг" стояло бы дважды.
 */
function row(text, kind) {
  const node = document.createElement("div");
  node.className = `row row-${kind}`;
  const known = ROW_KINDS[kind];
  if (known) {
    const mark = document.createElement("span");
    mark.className = "row-kind";
    mark.textContent = t(known.label);
    node.appendChild(mark);
  }
  const body = document.createElement("span");
  body.className = "row-text";
  body.textContent = text;
  node.appendChild(body);
  return node;
}

/**
 * Помечает запись списка как прочитанную; повторный щелчок отметку снимает.
 *
 * Отметка всегда одна: это место, к которому вернулись, а не отбор строк.
 */
function markRow(list, line) {
  const was = line.getAttribute("aria-selected") === "true";
  for (const other of list.querySelectorAll('[aria-selected="true"]')) {
    other.removeAttribute("aria-selected");
  }
  if (!was) line.setAttribute("aria-selected", "true");
}

/** Слово рода записи; рода без слова колонки не получают. */
const ROW_KINDS = {
  warning: { label: "trace.kindWarning" },
  output: { label: "trace.kindOutput" },
  error: { label: "trace.kindError" },
};

/**
 * Системное сообщение: сбой инструмента, а не замечание к модели.
 *
 * Замечания компилятора и эталона идут в свои области (список диагностик,
 * трасса) - они относятся к тексту автора и живут, пока живёт ошибка в нём.
 * Сюда попадает то, о чём автору сказать нечего: не загрузился модуль, отказал
 * запрос, упал обработчик. Молчать об этом нельзя - неработающий инструмент
 * выглядит работающим, пока о нём не сказано.
 */
function alarm(error) {
  const text = alerts.textOf(error);
  if (!text) return;
  alerts.show(dom.alerts, t("alerts.system", { error: text }), t("alerts.dismiss"));
}

/**
 * Доступность кнопок прогона.
 *
 * Кнопки ищутся признаком: их место - строка уровня схемы, но правило "какая
 * кнопка сейчас погашена" принадлежит прогону, а не месту. Заведи кнопку в
 * другой области - она получит то же состояние, не требуя правки здесь.
 *
 * @param {{run: boolean, step: boolean, stop: boolean}} off какие погасить
 */
function setRunButtons(off) {
  state.debugStop?.setBusy(state.running);
  dom["scenario-edit"].disabled = state.running;
  dom["scenario-import-open"].disabled = state.running;
  paintRecording();
  state.scenarioPanel.render();
  for (const [name, disabled] of Object.entries(off)) {
    for (const button of document.querySelectorAll(`[data-run="${name}"]`)) button.disabled = disabled;
  }
}

/**
 * Показывает одну из двух записей области: диагностики либо журнал прогона.
 *
 * Записи об одном и том же - что случилось с моделью, - и место у них одно:
 * читать их порознь значило бы держать в голове два экрана вместо одного.
 */
function showDiagTab(which) {
  state.diagTab = which === "trace" ? "trace" : "diagnostics";
  const trace = state.diagTab === "trace";
  dom.diagnostics.hidden = trace;
  dom["diag-modes"].hidden = trace;
  dom.diagclear.disabled = !trace && state.diagnosticMode === "history";
  dom.trace.hidden = !trace;
  dom["showdiag-tab"].setAttribute("aria-pressed", String(!trace));
  dom["showtrace-tab"].setAttribute("aria-pressed", String(trace));
  shell.remember(localStorage, shell.UI_KEYS.diagTab, state.diagTab);
}

/**
 * Говорит автору, что инструмент сделал и чего не смог.
 *
 * Место одно - полоса внизу страницы: сообщение застаёт автора в любой из
 * областей, и строка в шапке одной из них оставалась бы незамеченной в двух
 * других. Текст короток по правилу книги оформления: полоса постоянной высоты
 * не переносит строку, а обрезает её.
 *
 * Замечания к модели сюда не попадают: их место - панель диагностики.
 */
function say(text, kind) {
  dom.say.textContent = text;
  dom.say.className = `say say-${kind}`;
}
