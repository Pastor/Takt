//! Прогон модели в браузере: тот же эталон, тот же такт.

use serde::Serialize;
use std::cell::RefCell;
use std::collections::HashMap;
use takt_lang::diagnostics::FileTable;
use takt_lang::diagnostics::lang::keys;
use takt_lang::msg;
use takt_lang::semantic::tree::construct_model_with_files;
use takt_sim::build_unit;
use takt_sim::json_input::SimStep;
use takt_sim::port_names::PortNames;
use takt_sim::runner::SimulationRunner;

use crate::compile::DEFAULT_FILENAME;
use crate::reply::{self, DiagnosticJson};

thread_local! {
    /// Открытые прогоны: `id -> бегун`.
    ///
    /// Модуль исполняется в одном потоке Worker'а, поэтому `thread_local` достаточно и
    /// мьютекс не нужен. Прогон живёт между вызовами - иначе каждый такт начинался бы
    /// заново.
    static SESSIONS: RefCell<HashMap<u32, SimulationRunner>> = RefCell::new(HashMap::new());
    /// Номер следующего прогона.
    static NEXT_ID: RefCell<u32> = const { RefCell::new(1) };
}

/// Открывает прогон: строит модель и эталон, но ни одного такта не делает.
///
/// `scenario` - JSON-сценарий той же формы, что файл `-s` у `takt-sim` (пустая строка -
/// сценария нет). `tick_ms` - период модельных часов; `0` означает "взять из объявления
/// `clock` модели, иначе 1 мс", как в CLI. `tick_hz` - частота тех же часов, как
/// `clock N Hz` модели; задана - сильнее и `tick_ms`, и объявления модели. `steps` - длина прогона, ключ `-n`: сценарий
/// задаёт входы, и после его последнего шага значения удерживаются.
///
/// Предупреждение прогона в форме страницы.
///
/// Код отдельным полем - как у предупреждений компиляции: страница показывает его
/// перед текстом, а не ищет внутри строки. `null` означает, что кода у сообщения нет.
#[derive(Serialize)]
struct RunWarningJson {
    code: Option<String>,
    message: String,
    step: Option<usize>,
}

impl From<&takt_sim::runner::RunWarning> for RunWarningJson {
    fn from(warning: &takt_sim::runner::RunWarning) -> Self {
        Self {
            code: (!warning.code.is_empty()).then(|| warning.code.to_string()),
            message: warning.message.clone(),
            step: warning.step,
        }
    }
}

/// Активное состояние с адресом экземпляра - форма страницы.
///
/// Путь - сегменты от корня: владелец реализации, номер листа её выражения слева
/// направо и модель листа. По нему схема различает экземпляры одной модели на листе
/// композиции; `model` - модель узла (`null` у анонимной), `done` - шаг завершён.
#[derive(Serialize)]
struct ActiveJson {
    path: Vec<SegmentJson>,
    model: Option<String>,
    state: String,
    done: bool,
}

#[derive(Serialize)]
struct SegmentJson {
    owner: String,
    step: usize,
    model: String,
}

impl From<takt_sim::ActiveState> for ActiveJson {
    fn from(active: takt_sim::ActiveState) -> Self {
        Self {
            path: active
                .path
                .into_iter()
                .map(|segment| SegmentJson {
                    owner: segment.owner,
                    step: segment.step,
                    model: segment.model,
                })
                .collect(),
            model: active.model,
            state: active.state,
            done: active.done,
        }
    }
}

pub fn open(
    source: &str,
    scenario: &str,
    tick_ms: i64,
    tick_hz: u64,
    project_files: std::collections::BTreeMap<String, String>,
    steps: Option<usize>,
) -> String {
    #[derive(Serialize)]
    struct Reply {
        id: u32,
        instances: Vec<takt_sim::guard_trace::DebugInstance>,
        warnings: Vec<RunWarningJson>,
        /// Порты модели с родом поля: панель прогона строит по ним поля ввода и
        /// список наблюдения, не зная языка.
        ports: Vec<takt_sim::port_fields::PortField>,
        signals: takt_sim::signals::SignalValues,
        /// Значения портов до первого такта.
        values: std::collections::BTreeMap<String, String>,
    }

    let mut files = FileTable::new(DEFAULT_FILENAME);
    let (ast, _comments) = match takt_lang::parse(source, 0) {
        Ok(parsed) => parsed,
        Err(diagnostics) => {
            let first = diagnostics
                .first()
                .cloned()
                .unwrap_or_else(unreachable_empty);
            return reply::failed(&first, source);
        }
    };
    // Состав живёт до ответа: диагностике построения и эталона нужен свой исходник.
    let _project = takt_lang::semantic::import::memory::install(project_files);
    let search = crate::compile::project_search_paths();
    let built = construct_model_with_files(&ast, None, &search, &mut files, false);
    let model = match built {
        Ok(model) => model,
        Err(diagnostic) => {
            let path = files.path_of(&diagnostic.loc);
            return reply::failed(&diagnostic.with_file_if_unset(path), source);
        }
    };
    // Библиотечный файл исполнять нечем - `SE-102`. Правило то же, что у CLI симулятора
    // и у целей компиляции: два ответа на один вход расходиться не должны.
    if let Some(diagnostic) = takt_lang::pipeline::validate_entry_model(&model) {
        return reply::failed(&diagnostic, source);
    }

    let port_names = PortNames::from_model(&model.borrow());
    let ports = takt_sim::port_fields::port_fields(&model.borrow());
    let clock_hz = model.borrow().clock_hz;
    let unit = match build_unit(model) {
        Ok(unit) => unit,
        Err(diagnostic) => {
            let path = files.path_of(&diagnostic.loc);
            return reply::failed(&diagnostic.with_file_if_unset(path), source);
        }
    };

    let scenario_steps: Vec<SimStep> = if scenario.trim().is_empty() {
        Vec::new()
    } else {
        match serde_json::from_str(scenario) {
            Ok(steps) => steps,
            Err(e) => return reply::refused(msg!(keys::WASM_SCENARIO_UNREADABLE, error = e)),
        }
    };

    // Кадров бегун не пишет: подсветку схемы страница берёт из полей шага.
    let mut runner = SimulationRunner::new(unit, scenario_steps, steps, port_names);
    // Период такта: явная частота > явный период > частота модели > умолчание 1 мс -
    // тот же приоритет, что у CLI: заданное читателем побеждает выведенное. Частота
    // пересчитывается так же, как `clock` модели; такт не короче наносекунды.
    if tick_hz > 0 {
        runner.set_tick_frequency_hz(tick_hz);
    } else if tick_ms > 0 {
        runner.set_tick_period_ns(tick_ms.saturating_mul(1_000_000));
    } else if let Some(hz) = clock_hz.filter(|hz| *hz > 0) {
        runner.set_tick_period_ns(1_000_000_000 / i64::try_from(hz).unwrap_or(i64::MAX));
    }

    let warnings: Vec<RunWarningJson> = runner
        .ambiguous_name_warnings()
        .iter()
        .map(RunWarningJson::from)
        .collect();
    let id = NEXT_ID.with(|next| {
        let mut next = next.borrow_mut();
        let id = *next;
        *next = next.wrapping_add(1).max(1);
        id
    });
    let instances = runner.unit().debug_instances();
    let values = runner.port_values();
    let signals = runner.signal_values();
    SESSIONS.with(|sessions| sessions.borrow_mut().insert(id, runner));
    reply::ok(Reply {
        id,
        instances,
        warnings,
        ports,
        values,
        signals,
    })
}

/// Делает не более `budget` тактов открытого прогона.
///
/// Возвращает строки трассы - те же, что печатает `takt-sim`, - и исход, если прогон
/// окончен. Не окончен - страница зовёт снова: так вкладка остаётся отзывчивой на
/// модели, которая не завершается никогда.
pub fn tick(id: u32, budget: u32, record: bool, scenario: Option<&str>) -> String {
    #[derive(Serialize)]
    struct Frame {
        active: Vec<ActiveJson>,
        transitions: Vec<takt_sim::TakenTransition>,
        checks: Vec<takt_sim::guard_trace::TransitionCheck>,
        next: Vec<(String, String)>,
        values: std::collections::BTreeMap<String, String>,
        signals: takt_sim::signals::SignalValues,
        previous_signals: takt_sim::signals::SignalValues,
    }
    #[derive(Serialize)]
    struct Reply {
        frames: Vec<Frame>,
        lines: Vec<String>,
        done: bool,
        info: Vec<String>,
        errors: Vec<String>,
        /// Предупреждения тактов этой порции - сообщения инструмента о прогоне.
        warnings: Vec<RunWarningJson>,
        /// Вывод программы (`debug`) - строки самой модели, а не замечания к ней.
        output: Vec<String>,
        /// Активные состояния после каждого такта порции, по одному списку на строку
        /// трассы: схема подсвечивает их, не разбирая строку.
        states: Vec<Vec<String>>,
        /// Ожидаемые переходы после каждого такта порции парами "из, в": схема
        /// показывает, куда автомат уйдёт при нынешних значениях.
        next: Vec<Vec<(String, String)>>,
        checks: Vec<Vec<takt_sim::guard_trace::TransitionCheck>>,
        /// Те же активные состояния с адресом экземпляра, по списку на строку: имя не
        /// различает экземпляры одной модели на листе композиции, адрес различает.
        active: Vec<Vec<ActiveJson>>,
        /// Ручные значения, применённые перед тактом, по списку на строку.
        manual: Vec<Vec<takt_sim::runner::ManualInput>>,
        /// Шаги в виде JSON-текста: числа сохраняют точность при пересылке через JS.
        #[serde(skip_serializing_if = "Vec::is_empty")]
        recorded: Vec<String>,
        /// Отказ после уже выполненных тактов. Запись отдаёт готовую часть порции.
        #[serde(skip_serializing_if = "Option::is_none")]
        failure: Option<String>,
        /// Значения портов после последнего такта порции.
        values: std::collections::BTreeMap<String, String>,
        signals: takt_sim::signals::SignalValues,
        previous_signals: takt_sim::signals::SignalValues,
    }

    SESSIONS.with(|sessions| {
        let mut sessions = sessions.borrow_mut();
        let Some(runner) = sessions.get_mut(&id) else {
            return reply::refused(msg!(keys::WASM_RUN_NOT_OPEN, id = id));
        };
        if let Some(scenario) = scenario {
            match serde_json::from_str(scenario) {
                Ok(steps) => runner.replace_unplayed_steps(steps),
                Err(e) => return reply::refused(msg!(keys::WASM_SCENARIO_UNREADABLE, error = e)),
            }
        }
        let mut frames = Vec::new();
        let mut lines = Vec::new();
        let mut warnings = Vec::new();
        let mut output = Vec::new();
        let mut states = Vec::new();
        let mut next = Vec::new();
        let mut checks = Vec::new();
        let mut active = Vec::new();
        let mut manual = Vec::new();
        let mut recorded = Vec::new();
        let mut failure = None;
        let mut previous_signals = runner.signal_values();
        for _ in 0..budget {
            let before = runner.signal_values();
            match runner.step() {
                Ok(step) => {
                    warnings.extend(step.warnings.iter().map(RunWarningJson::from));
                    output.extend(step.output);
                    if let Some(line) = step.line {
                        frames.push(Frame {
                            active: step.active.iter().cloned().map(ActiveJson::from).collect(),
                            transitions: step.transitions,
                            checks: step.checks.clone(),
                            next: step.next.clone(),
                            values: runner.port_values(),
                            signals: runner.signal_values(),
                            previous_signals: before.clone(),
                        });
                        previous_signals = before;
                        lines.push(line);
                        states.push(step.states);
                        next.push(step.next);
                        checks.push(step.checks);
                        active.push(step.active.into_iter().map(ActiveJson::from).collect());
                        if record {
                            recorded.push(
                                serde_json::to_string(&runner.recorded_step(&step.manual))
                                    .expect("шаг сценария состоит из значений JSON"),
                            );
                        }
                        manual.push(step.manual);
                    }
                    if let Some(result) = step.result {
                        let report = takt_sim::trace::result_report(&result);
                        return reply::ok(Reply {
                            frames,
                            lines,
                            done: true,
                            info: report.info,
                            errors: report.errors,
                            warnings,
                            output,
                            states,
                            next,
                            checks,
                            active,
                            manual,
                            recorded,
                            failure,
                            values: runner.port_values(),
                            signals: runner.signal_values(),
                            previous_signals,
                        });
                    }
                }
                // Ошибка прогона (guard, чтение сценария) - отказ с текстом эталона:
                // придумывать свой значило бы показать в браузере не то, что показывает
                // инструмент.
                Err(message) if record && !lines.is_empty() => {
                    failure = Some(message);
                    break;
                }
                Err(message) => return reply::refused(message),
            }
        }
        reply::ok(Reply {
            frames,
            lines,
            done: false,
            info: Vec::new(),
            errors: Vec::new(),
            warnings,
            output,
            states,
            next,
            checks,
            active,
            manual,
            recorded,
            failure,
            values: runner.port_values(),
            signals: runner.signal_values(),
            previous_signals,
        })
    })
}

/// Ставит ручные значения портов перед следующим тактом открытого прогона.
///
/// Разбирает их эталон той же воронкой, что шаг сценария; отказ - текст эталона.
pub fn inputs(
    id: u32,
    in_ports: &std::collections::BTreeMap<String, serde_json::Value>,
    inout: &std::collections::BTreeMap<String, serde_json::Value>,
) -> String {
    #[derive(Serialize)]
    struct Reply {
        set: usize,
    }
    SESSIONS.with(|sessions| {
        let mut sessions = sessions.borrow_mut();
        let Some(runner) = sessions.get_mut(&id) else {
            return reply::refused(msg!(keys::WASM_RUN_NOT_OPEN, id = id));
        };
        match runner.set_manual_inputs(in_ports, inout) {
            Ok(()) => reply::ok(Reply {
                set: in_ports.len() + inout.len(),
            }),
            Err(message) => reply::refused(message),
        }
    })
}

/// Закрывает прогон и освобождает его память.
pub fn close(id: u32) -> String {
    #[derive(Serialize)]
    struct Reply {
        closed: bool,
    }
    let closed = SESSIONS.with(|sessions| sessions.borrow_mut().remove(&id).is_some());
    reply::ok(Reply { closed })
}

/// Диагностика на случай пустого списка ошибок разбора.
///
/// Список пустым не бывает: `parse` отдаёт `Err` только с ошибками. Но `unwrap` здесь
/// стал бы паникой, а паника в модуле - `abort`: страница теряет модуль целиком.
fn unreachable_empty() -> takt_lang::diagnostics::Diagnostic {
    takt_lang::diagnostics::Diagnostic::error(
        takt_lang::diagnostics::Location::Codegen,
        "разбор отказал без диагностики".to_string(),
    )
}

/// Диагностики документа в форме страницы - общая с редакторским слоем.
pub type Diagnostics = Vec<DiagnosticJson>;

#[cfg(test)]
#[path = "sim_panel_tests.rs"]
mod panel_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn json(text: &str) -> Value {
        serde_json::from_str(text).expect("ответ моста — JSON")
    }

    const COUNTER: &str = "var n: u8 := 0;\n\nstart Run {\n    always {\n        n := n + 1;\n    }\n\n    ref Run: 1 = 1;\n}\n";

    /// Прогон идёт по тактам и отдаёт ту же трассу, что печатает `takt-sim`.
    #[test]
    fn ticks_yield_trace_lines() {
        let opened = json(&open(COUNTER, "", 0, 0, Default::default(), None));
        assert_eq!(opened["ok"], Value::Bool(true), "{opened}");
        let id = opened["id"].as_u64().unwrap() as u32;

        let reply = json(&tick(id, 3, true, None));
        let lines: Vec<&str> = reply["lines"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| l.as_str().unwrap())
            .collect();
        assert_eq!(lines.len(), 3, "запрошено три такта: {reply}");
        assert!(
            lines[0].starts_with("Шаг   1:"),
            "форма строки: {}",
            lines[0]
        );
        assert!(lines[2].contains("n=3"), "счётчик тикает: {}", lines[2]);
        assert_eq!(reply["done"], Value::Bool(false), "модель не завершается");
        // Активные состояния идут списком на каждую строку: схема подсвечивает по ним,
        // а не разбирает строку трассы.
        let states = reply["states"].as_array().unwrap();
        assert_eq!(states.len(), lines.len(), "по списку на строку: {reply}");
        let first: Vec<&str> = states[0]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s.as_str().unwrap())
            .collect();
        assert!(
            !first.is_empty() && lines[0].contains(first[0]),
            "состояние есть и в строке: {reply}"
        );
        // Взгляд вперёд: у счётчика с самопереходом ожидаемый переход ведёт в то же
        // состояние, и пар столько же, сколько строк.
        let next = reply["next"].as_array().unwrap();
        assert_eq!(
            next.len(),
            lines.len(),
            "по списку ожиданий на строку: {reply}"
        );

        assert_eq!(json(&close(id))["closed"], Value::Bool(true));
    }

    /// Адрес экземпляра доезжает до страницы: по списку на строку, имена - те же, что
    /// `states`, а два экземпляра одной модели различимы номером листа.
    #[test]
    fn ticks_yield_instance_addresses() {
        const CHAIN: &str = "model E { start A { ref B; } state B; }\n\
                             start Main = E + E { next Done; }\nstate Done;\n";
        let opened = json(&open(CHAIN, "", 0, 0, Default::default(), None));
        assert_eq!(opened["ok"], Value::Bool(true), "{opened}");
        let id = opened["id"].as_u64().unwrap() as u32;
        let reply = json(&tick(id, 20, false, None));
        let states = reply["states"].as_array().unwrap();
        let active = reply["active"].as_array().unwrap();
        assert_eq!(active.len(), states.len(), "по списку на строку: {reply}");
        let mut steps = Vec::new();
        for (names, tick) in states.iter().zip(active) {
            let tick = tick.as_array().unwrap();
            let own: Vec<&Value> = tick.iter().map(|a| &a["state"]).collect();
            assert_eq!(own, names.as_array().unwrap().iter().collect::<Vec<_>>());
            for address in tick {
                if let [segment] = address["path"].as_array().unwrap().as_slice() {
                    assert_eq!(segment["owner"], "Main");
                    assert_eq!(segment["model"], "E");
                    let step = segment["step"].as_u64().unwrap();
                    if steps.last() != Some(&step) {
                        steps.push(step);
                    }
                }
            }
        }
        assert_eq!(
            steps,
            vec![1, 2],
            "экземпляры различимы номером листа: {reply}"
        );
        assert_eq!(json(&close(id))["closed"], Value::Bool(true));
    }

    /// Бюджет не даёт вкладке замереть: незавершающаяся модель отдаёт управление после
    /// запрошенного числа тактов.
    #[test]
    fn budget_stops_endless_model() {
        let opened = json(&open(COUNTER, "", 0, 0, Default::default(), None));
        let id = opened["id"].as_u64().unwrap() as u32;
        for _ in 0..3 {
            let reply = json(&tick(id, 5, false, None));
            assert_eq!(reply["ok"], Value::Bool(true), "{reply}");
            assert_eq!(reply["done"], Value::Bool(false));
            assert_eq!(reply["lines"].as_array().unwrap().len(), 5);
        }
        json(&close(id));
    }

    /// Завершающаяся модель отдаёт исход и сводку - ту же, что печатает CLI.
    #[test]
    fn terminating_model_reports_outcome() {
        let opened = json(&open("start S;\n", "", 0, 0, Default::default(), None));
        let id = opened["id"].as_u64().unwrap() as u32;
        let reply = json(&tick(id, 10, false, None));
        assert_eq!(reply["done"], Value::Bool(true), "{reply}");
        let info = reply["info"].as_array().unwrap();
        assert!(
            info.iter()
                .any(|l| l.as_str().unwrap().contains("Завершено")),
            "ожидался исход прогона: {reply}"
        );
        json(&close(id));
    }

    /// Сценарий задаёт входы, и они видны в трассе.
    #[test]
    fn scenario_drives_inputs() {
        let model = "in sensor: u8;\nvar seen: u8 := 0;\n\nstart Run {\n    always {\n        seen := sensor;\n    }\n\n    ref Run: 1 = 1;\n}\n";
        let scenario = r#"[{"in_ports": {"sensor": 7}}]"#;
        let opened = json(&open(model, scenario, 0, 0, Default::default(), None));
        assert_eq!(opened["ok"], Value::Bool(true), "{opened}");
        let id = opened["id"].as_u64().unwrap() as u32;
        let reply = json(&tick(id, 1, false, None));
        assert!(
            reply["lines"][0].as_str().unwrap().contains("sensor=7"),
            "вход сценария обязан доехать: {reply}"
        );
        json(&close(id));
    }

    /// Длину прогона задаёт `steps`, а сценарий - входы: сценарий из двух шагов не
    /// обрывает прогон на втором такте, значения входов удерживаются дальше.
    #[test]
    fn scenario_shorter_than_run_keeps_inputs() {
        let model = "in sensor: u8;\nvar seen: u8 := 0;\n\nstart Run {\n    always {\n        seen := sensor;\n    }\n\n    ref Run: 1 = 1;\n}\n";
        let scenario = r#"[{"in_ports": {"sensor": 3}}, {"in_ports": {"sensor": 7}}]"#;
        let opened = json(&open(model, scenario, 0, 0, Default::default(), Some(5)));
        assert_eq!(opened["ok"], Value::Bool(true), "{opened}");
        let id = opened["id"].as_u64().unwrap() as u32;
        let reply = json(&tick(id, 196, false, None));
        let lines = reply["lines"].as_array().unwrap();
        assert_eq!(lines.len(), 5, "длина прогона - пять тактов: {reply}");
        assert!(
            lines[4].as_str().unwrap().contains("sensor=7"),
            "после сценария вход удерживается: {reply}"
        );
        assert_eq!(reply["done"], Value::Bool(true), "{reply}");
        json(&close(id));
    }

    /// Ошибка модели - диагностика с кодом, а не строка без роду.
    #[test]
    fn broken_model_is_refused_with_diagnostic() {
        let reply = json(&open(
            "start S {\n    ref Missing: 1 = 1;\n}\n",
            "",
            0,
            0,
            Default::default(),
            None,
        ));
        assert_eq!(reply["ok"], Value::Bool(false), "{reply}");
        assert!(reply["error"]["code"].as_str().is_some(), "{reply}");
    }

    #[test]
    fn function_guard_is_never_called_again_by_observation() {
        let source = "var n: u8 := 0; fn read() -> u8 { n := n + 1; return n; } start A { ref A: read() > 0; }";
        let opened = json(&open(source, "", 0, 0, Default::default(), None));
        assert_eq!(opened["ok"], true, "{opened}");
        let id = opened["id"].as_u64().unwrap() as u32;
        for expected in 1..=3 {
            let expected_text = expected.to_string();
            let reply = json(&tick(id, 1, false, None));
            assert_eq!(
                reply["signals"]["variables"][0]["edit_value"],
                expected.to_string(),
                "{reply}"
            );
            assert_eq!(reply["checks"][0].as_array().unwrap().len(), 1);
            assert!(
                reply["checks"][0][0]["values"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|v| v["expression"] == "read()" && v["value"] == expected_text),
                "{reply}"
            );
            assert!(
                reply["next"][0].as_array().unwrap().is_empty(),
                "нет опасного прогноза"
            );
        }
        json(&close(id));
    }

    #[test]
    fn checks_preserve_actual_values_and_instance_addresses() {
        let source = "model E { var n: u8 := 0; start A { always { n := n + 1; } ref C: n = 0; ref B: n > 0; ref C: n > 0; } state B { enter { n := 99; } } state C; } start Main = E | E;";
        let opened = json(&open(source, "", 0, 0, Default::default(), None));
        assert_eq!(opened["ok"], true, "{opened}");
        assert_eq!(opened["instances"].as_array().unwrap().len(), 2);
        let id = opened["id"].as_u64().unwrap() as u32;
        let reply = json(&tick(id, 1, false, None));
        assert_eq!(
            reply["frames"][0]["checks"], reply["checks"][0],
            "исторический кадр хранит тот же журнал"
        );
        let checks = reply["checks"][0].as_array().unwrap();
        assert_eq!(
            checks.len(),
            4,
            "два проверенных guard на каждый E: {reply}"
        );
        assert_eq!(checks[0]["result"], false);
        assert_eq!(checks[1]["result"], true);
        assert_ne!(checks[0]["path"], checks[2]["path"]);
        assert!(
            checks[1]["values"]
                .as_array()
                .unwrap()
                .iter()
                .any(|v| v["expression"] == "n" && v["value"] == "1"),
            "значение до enter, не позднее 99: {reply}"
        );
        assert!(
            reply["signals"]["variables"]
                .as_array()
                .unwrap()
                .iter()
                .any(|v| v["edit_value"] == "99")
        );
        json(&close(id));
    }
    /// Неоткрытый прогон - отказ, а не пустая трасса.
    #[test]
    fn unknown_session_is_refused() {
        let reply = json(&tick(4242, 1, false, None));
        assert_eq!(reply["ok"], Value::Bool(false), "{reply}");
    }
}
