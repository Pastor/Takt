//! Пользовательский сценарий исполняется эталоном и выбранными целями.
mod native;
mod plc_rtl;
#[cfg(test)]
mod tests;

use crate::runner::{PortNames, RunResult, SimulationRunner};
use crate::trace::typed::{Cell, Difference, Frame, first_difference};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use takt_lang::{diagnostics::lang::keys, msg};

/// Параметры воспроизводимой сверки. Каталог вывода должен ещё не существовать.
#[derive(Debug)]
pub struct Request {
    pub model: PathBuf,
    pub scenario: PathBuf,
    pub output: PathBuf,
    pub targets: Vec<String>,
    pub includes: Vec<String>,
    pub tick_hz: Option<u64>,
}

#[derive(Debug, Serialize)]
struct Outcome {
    target: String,
    status: &'static str,
    error: Option<String>,
    difference: Option<Difference>,
}

struct Run {
    inputs: Vec<Frame>,
    reference: Vec<Frame>,
    initial: BTreeMap<String, Cell>,
    options: takt_lang::GenerateOptions,
    source: String,
    includes: Vec<String>,
}

/// Выполняет все запрошенные цели, сохраняет отказ каждой и первое расхождение.
/// `Ok(false)` означает найденное расхождение либо отказ цели.
pub fn compare(request: &Request) -> Result<bool, String> {
    if request.targets.is_empty() {
        return Err(msg!(keys::SCENARIO_COMPARE_SELECT_TARGET));
    }
    std::fs::create_dir(&request.output).map_err(|e| {
        msg!(
            keys::SCENARIO_COMPARE_NEW_DIRECTORY,
            path = request.output.display(),
            error = e
        )
    })?;
    let output = request.output.canonicalize().map_err(|e| e.to_string())?;
    write_json(
        &output.join("request.json"),
        &serde_json::json!({"model": request.model, "scenario": request.scenario, "targets":request.targets, "includes": request.includes, "tick_hz":request.tick_hz, "language_version":takt_lang::LANGUAGE_VERSION}),
    )?;
    let unsupported: Vec<_> = request
        .targets
        .iter()
        .filter(|target| !matches!(target.as_str(), "c" | "rust" | "st" | "sv"))
        .collect();
    if !unsupported.is_empty() {
        let error = msg!(
            keys::SCENARIO_COMPARE_TARGETS_UNSUPPORTED,
            targets = format!("{unsupported:?}")
        );
        write_json(
            &output.join("report.json"),
            &serde_json::json!({"status":"error", "error":error}),
        )?;
        return Err(error);
    }
    let run = match reference(request, &output) {
        Ok(run) => run,
        Err(error) => {
            write_json(
                &output.join("report.json"),
                &serde_json::json!({"status":"error", "error":error}),
            )?;
            return Err(error);
        }
    };
    write_json(&output.join("reference.json"), &run.reference)?;
    write_json(&output.join("inputs.json"), &run.inputs)?;
    let mut outcomes = Vec::new();
    for target in request.targets.iter().collect::<BTreeSet<_>>() {
        let dir = output.join(target);
        let result = if !matches!(target.as_str(), "c" | "rust" | "st" | "sv") {
            Err(msg!(
                keys::SCENARIO_COMPARE_TARGET_UNSUPPORTED,
                target = target
            ))
        } else {
            std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
            backend(&run, target, &dir)
        };
        let outcome = match result {
            Ok(actual) => {
                write_json(&dir.join("trace.json"), &actual)?;
                let difference = first_difference(&run.reference, &actual);
                Outcome {
                    target: target.clone(),
                    status: if difference.is_some() {
                        "different"
                    } else {
                        "matched"
                    },
                    error: None,
                    difference,
                }
            }
            Err(error) => Outcome {
                target: target.clone(),
                status: "error",
                error: Some(error),
                difference: None,
            },
        };
        outcomes.push(outcome);
    }
    write_json(&output.join("report.json"), &outcomes)?;
    Ok(outcomes.iter().all(|outcome| outcome.status == "matched"))
}

fn reference(request: &Request, output: &Path) -> Result<Run, String> {
    let source = std::fs::read_to_string(&request.model).map_err(|e| e.to_string())?;
    let steps = crate::json_input::load_sim_steps(&request.scenario)?;
    if steps.is_empty() {
        return Err(msg!(keys::SCENARIO_COMPARE_EMPTY));
    }
    for (index, step) in steps.iter().enumerate() {
        if step.time_ms.is_some_and(|ms| ms < 0) {
            return Err(msg!(keys::SCENARIO_COMPARE_NEGATIVE_TIME, tick = index + 1));
        }
        for ports in [&step.in_ports, &step.inout].into_iter().flatten() {
            let values: Vec<_> = match ports {
                crate::json_input::PortValues::Named(values) => values.values().collect(),
                crate::json_input::PortValues::Positional(values) => values.iter().collect(),
            };
            if values.iter().any(|value| !integer_input(value)) {
                return Err(msg!(keys::SCENARIO_COMPARE_INPUT_VALUE, tick = index + 1));
            }
        }
    }
    if steps.iter().any(|step| step.extern_stubs.is_some()) {
        return Err(msg!(keys::SCENARIO_COMPARE_EXTERN_STUBS));
    }
    let mut includes = vec![
        request
            .model
            .canonicalize()
            .map_err(|e| e.to_string())?
            .parent()
            .ok_or_else(|| msg!(keys::SCENARIO_COMPARE_MODEL_DIRECTORY))?
            .to_string_lossy()
            .into_owned(),
    ];
    includes.extend(request.includes.clone());
    let mut files = takt_lang::diagnostics::FileTable::new(&request.model.to_string_lossy());
    let (ast, _) = takt_lang::parse(&source, 0).map_err(|ds| format!("{ds:?}"))?;
    let mut options = takt_lang::GenerateOptions::default();
    options.tick_hz = request.tick_hz;
    let (model, warnings) =
        takt_lang::pipeline::construct_model_with_options(&ast, &includes, &mut files, &options)
            .map_err(|e| format!("{e:?}"))?;
    if let Some(error) = takt_lang::pipeline::validate_entry_model(&model) {
        return Err(format!("{error:?}"));
    }
    write_json(
        &output.join("reference-warnings.json"),
        &warnings
            .iter()
            .map(takt_lang::diagnostics::format_warning)
            .collect::<Vec<_>>(),
    )?;
    let mut source_files = Vec::new();
    let mut index = 0;
    while let Some(path) = files.path(index) {
        let text = if index == 0 {
            source.clone()
        } else {
            std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?
        };
        reject_external(&text)?;
        let copy = format!("source-{index}.takt");
        std::fs::write(output.join(&copy), &text).map_err(|e| e.to_string())?;
        source_files.push(serde_json::json!({"original":path,"copy":copy}));
        index += 1;
    }
    write_json(&output.join("sources.json"), &source_files)?;
    std::fs::copy(&request.scenario, output.join("scenario.json")).map_err(|e| e.to_string())?;
    let clock_hz = model.borrow().clock_hz;
    options.tick_hz = request.tick_hz.or(clock_hz);
    if let Some(hz) = request.tick_hz.or(clock_hz) {
        if hz == 0 {
            return Err(msg!(keys::SCENARIO_COMPARE_FREQUENCY_ZERO));
        }
        let period = 1_000_000_000
            / i64::try_from(hz).map_err(|_| msg!(keys::SCENARIO_COMPARE_FREQUENCY_LARGE))?;
        if period <= 0 {
            return Err(msg!(keys::SCENARIO_COMPARE_FREQUENCY_RESOLUTION));
        }
        if steps.iter().skip(1).any(|step| {
            step.time_ms
                .is_some_and(|ms| ms.checked_mul(1_000_000) != Some(period))
        }) {
            return Err(msg!(keys::SCENARIO_COMPARE_TIME_PROFILE));
        }
    }
    if model.borrow().name.is_none() {
        model.borrow_mut().name = Some("scenario".into());
    }
    let names = PortNames::from_model(&model.borrow());
    let unit = crate::build_unit(model).map_err(|e| format!("{e:?}"))?;
    let initial = crate::signals::typed_ports(&unit, false);
    if initial.is_empty() {
        return Err(msg!(keys::SCENARIO_COMPARE_NO_OUTPUTS));
    }
    let mut runner = SimulationRunner::new(unit, steps, None, names);
    if let Some(hz) = request.tick_hz.or(clock_hz) {
        runner.set_tick_frequency_hz(hz);
    }
    let mut scenario_warnings = Vec::new();
    let mut run = Run {
        inputs: Vec::new(),
        reference: Vec::new(),
        initial,
        options,
        source,
        includes,
    };
    loop {
        let mut input = None;
        let step = runner.step_observing_inputs(|unit, now_ns| {
            input = Some(Frame {
                tick: run.reference.len() + 1,
                now_ns,
                ports: crate::signals::typed_ports(unit, true),
            });
        })?;
        for warning in &step.warnings {
            let text = crate::trace::warning_line(warning);
            if warning.code == "SIM-032" {
                return Err(msg!(keys::SCENARIO_COMPARE_POSITIONAL_INPUTS, text = text));
            }
            scenario_warnings.push(text);
        }
        if step.line.is_some() {
            let input = input.ok_or_else(|| msg!(keys::SCENARIO_COMPARE_MISSING_INPUTS))?;
            run.reference.push(Frame {
                tick: input.tick,
                now_ns: input.now_ns,
                ports: crate::signals::typed_ports(runner.unit(), false),
            });
            run.inputs.push(input);
        }
        if let Some(result) = step.result {
            match result {
                RunResult::Terminated { .. } | RunResult::StepsReached { .. } => break,
                other => {
                    return Err(msg!(
                        keys::SCENARIO_COMPARE_REFERENCE_FAILED,
                        result = format!("{other:?}")
                    ));
                }
            }
        }
    }
    if run.reference.is_empty() {
        return Err(msg!(keys::SCENARIO_COMPARE_REFERENCE_EMPTY));
    }
    write_json(&output.join("scenario-warnings.json"), &scenario_warnings)?;
    Ok(run)
}

fn reject_external(source: &str) -> Result<(), String> {
    use takt_lang::parser::lexer::{Lexer, Token};
    let mut comments = Vec::new();
    let mut errors = Vec::new();
    for token in Lexer::new(source, 0, &mut comments, &mut errors) {
        match token.1 {
            Token::Extern => {
                return Err(msg!(keys::SCENARIO_COMPARE_EXTERN));
            }
            Token::Assembly => {
                return Err(msg!(keys::SCENARIO_COMPARE_ASSEMBLY));
            }
            _ => {}
        }
    }
    Ok(())
}

fn backend(run: &Run, target: &str, dir: &Path) -> Result<Vec<Frame>, String> {
    validate_ports(run, target)?;
    let out = dir
        .to_str()
        .ok_or(msg!(keys::SCENARIO_COMPARE_OUTPUT_UTF8))?;
    let target_kind = takt_lang::compile::Target::parse(target)
        .ok_or_else(|| msg!(keys::SCENARIO_COMPARE_UNKNOWN_TARGET, target = target))?;
    let input = takt_lang::compile::CompileInput::new(
        "scenario.takt",
        &run.source,
        &run.includes,
        &run.options,
    );
    let output =
        takt_lang::compile::compile_texts(target_kind, &input).map_err(|e| format!("{e:?}"))?;
    takt_lang::generator::write_files(target_kind.language(), &output.files, out)
        .map_err(|e| format!("{e:?}"))?;
    let warnings = &output.warnings;
    write_json(&dir.join("port-usage.json"), &output.port_usage.iter().map(|port| {
        serde_json::json!({"owner":port.owner,"name":port.name,"direction":format!("{:?}",port.direction),"used":port.used})
    }).collect::<Vec<_>>())?;
    write_json(
        &dir.join("warnings.json"),
        &warnings
            .iter()
            .map(takt_lang::diagnostics::format_warning)
            .collect::<Vec<_>>(),
    )?;
    // Предупреждение цели может означать потерю семантики, например ST-022.
    if !warnings.is_empty() {
        return Err(msg!(
            keys::SCENARIO_COMPARE_WARNINGS,
            warnings = format!("{warnings:?}")
        ));
    }
    let stdout = match target {
        "c" => native::c(run, dir)?,
        "rust" => native::rust(run, dir)?,
        "st" => plc_rtl::st(run, dir, &output.port_usage)?,
        "sv" => plc_rtl::sv(run, dir, &output.port_usage)?,
        _ => unreachable!(),
    };
    parse_trace(run, &stdout)
}

fn integer_input(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::Array(items) => {
            !items.is_empty()
                && items
                    .iter()
                    .all(|value| !value.is_array() && integer_input(value))
        }
        _ => value.is_i64() || value.is_u64() || value.is_boolean(),
    }
}

fn validate_ports(run: &Run, target: &str) -> Result<(), String> {
    for (ports, output) in [(&run.initial, true), (&run.inputs[0].ports, false)] {
        let mut seen = BTreeSet::new();
        for cell in ports.values() {
            if !seen.insert(cell.port.clone()) {
                return Err(msg!(keys::SCENARIO_COMPARE_REPEATED_PORT, port = cell.port));
            }
            if cell.ty == "float" || cell.ty.starts_with('q') || cell.ty == "duration" {
                return Err(msg!(
                    keys::SCENARIO_COMPARE_PORT_TYPE,
                    port = cell.port,
                    ty = cell.ty
                ));
            }
            if !integer_input(&cell.value)
                && !(matches!(target, "st" | "sv") && output && cell.value.is_object())
            {
                return Err(msg!(
                    keys::SCENARIO_COMPARE_COMPOUND_PORT,
                    port = cell.port,
                    ty = cell.ty
                ));
            }
        }
    }
    Ok(())
}

fn parse_trace(run: &Run, stdout: &str) -> Result<Vec<Frame>, String> {
    let mut result = Vec::new();
    for line in stdout.lines().filter_map(|line| line.strip_prefix("TAKT ")) {
        let mut fields = line.split_whitespace();
        let tick: usize = fields
            .next()
            .ok_or_else(|| msg!(keys::SCENARIO_COMPARE_TICK_MISSING))?
            .parse()
            .map_err(|e| msg!(keys::SCENARIO_COMPARE_TICK_INVALID, error = e))?;
        let template = run
            .reference
            .get(result.len())
            .ok_or_else(|| msg!(keys::SCENARIO_COMPARE_EXTRA_TICK))?;
        if tick != template.tick {
            return Err(msg!(
                keys::SCENARIO_COMPARE_TICK_ORDER,
                tick = tick,
                expected = template.tick
            ));
        }
        let mut frame = template.clone();
        for cell in frame.ports.values_mut() {
            parse_value(&mut cell.value, &mut fields)?;
        }
        if fields.next().is_some() {
            return Err(msg!(keys::SCENARIO_COMPARE_EXTRA_VALUES));
        }
        result.push(frame);
    }
    if result.len() != run.reference.len() {
        return Err(msg!(
            keys::SCENARIO_COMPARE_TRACE_INCOMPLETE,
            actual = result.len(),
            expected = run.reference.len()
        ));
    }
    Ok(result)
}

fn parse_value<'a>(
    value: &mut serde_json::Value,
    fields: &mut impl Iterator<Item = &'a str>,
) -> Result<(), String> {
    match value {
        serde_json::Value::Object(map) => {
            for value in map.values_mut() {
                parse_value(value, fields)?;
            }
        }
        serde_json::Value::Array(values) => {
            for value in values {
                parse_value(value, fields)?;
            }
        }
        _ => {
            let raw = fields
                .next()
                .ok_or_else(|| msg!(keys::SCENARIO_COMPARE_MISSING_VALUES))?;
            *value = if value.is_boolean() {
                match raw {
                    "0" | "false" => false.into(),
                    "1" | "true" => true.into(),
                    _ => return Err(msg!(keys::SCENARIO_COMPARE_BOOL_INVALID, raw = raw)),
                }
            } else {
                let number: i128 = raw.parse().map_err(|e| {
                    msg!(keys::SCENARIO_COMPARE_INTEGER_INVALID, raw = raw, error = e)
                })?;
                serde_json::Number::from_i128(number)
                    .ok_or_else(|| msg!(keys::SCENARIO_COMPARE_INTEGER_RANGE))?
                    .into()
            };
        }
    }
    Ok(())
}

fn write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    std::fs::write(
        path,
        serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("{}: {e}", path.display()))
}

fn execute(command: &mut Command, dir: &Path, label: &str) -> Result<String, String> {
    let description = format!("{command:?}");
    let program = command.get_program().to_string_lossy().into_owned();
    let args: Vec<_> = command
        .get_args()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    let result = command.current_dir(dir).output();
    match result {
        Ok(output) => {
            std::fs::write(dir.join(format!("{label}.stdout")), &output.stdout)
                .map_err(|e| e.to_string())?;
            std::fs::write(dir.join(format!("{label}.stderr")), &output.stderr)
                .map_err(|e| e.to_string())?;
            write_json(
                &dir.join(format!("{label}.command.json")),
                &serde_json::json!({"command":description,"program":program,"args":args,"cwd":dir,"exit":output.status.code()}),
            )?;
            if !output.status.success() {
                return Err(format!(
                    "{description}: {}\n{}",
                    output.status,
                    String::from_utf8_lossy(&output.stderr)
                ));
            }
            String::from_utf8(output.stdout).map_err(|e| e.to_string())
        }
        Err(error) => {
            let message = msg!(
                keys::SCENARIO_COMPARE_TOOL_MISSING,
                description = description,
                error = error
            );
            write_json(
                &dir.join(format!("{label}.command.json")),
                &serde_json::json!({"command":description,"program":program,"args":args,"cwd":dir,"error":message}),
            )?;
            Err(message)
        }
    }
}

fn tool(variable: &str, fallback: &str) -> std::ffi::OsString {
    std::env::var_os(variable).unwrap_or_else(|| fallback.into())
}
fn snake(name: &str) -> String {
    takt_lang::semantic::naming::normalize_lowercase_snakecase(name.to_owned())
}
fn camel(name: &str) -> String {
    takt_lang::semantic::naming::normalize_camelcase_name(name)
}
fn literal(cell: &Cell) -> String {
    if let Some(v) = cell.value.as_bool() {
        u8::from(v).to_string()
    } else {
        cell.value.to_string()
    }
}
