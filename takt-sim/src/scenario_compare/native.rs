//! Автоматические драйверы HAL для C и Rust.
use super::*;

fn cells(run: &Run) -> BTreeMap<String, Cell> {
    let mut cells = run.initial.clone();
    cells.extend(run.inputs[0].ports.clone());
    cells
}

fn enums(source: &str, rust: bool) -> BTreeMap<String, Vec<String>> {
    let mut result = BTreeMap::new();
    let mut variants = Vec::new();
    let mut active = None;
    for line in source.lines().map(str::trim) {
        if rust {
            if let Some(name) = line
                .strip_prefix("pub enum ")
                .and_then(|s| s.strip_suffix(" {"))
            {
                if name.ends_with("Port") {
                    active = Some(name.to_owned());
                    variants.clear();
                }
            } else if active.is_some() && line == "}" {
                result.insert(
                    active.take().unwrap_or_default(),
                    std::mem::take(&mut variants),
                );
            } else if active.is_some() && line.ends_with(',') {
                variants.push(line.trim_end_matches(',').to_owned());
            }
        } else if line == "typedef enum {" {
            active = Some(String::new());
            variants.clear();
        } else if active.is_some() {
            if let Some(name) = line.strip_prefix("} ").and_then(|s| s.strip_suffix(';')) {
                result.insert(name.to_owned(), std::mem::take(&mut variants));
                active = None;
            } else if let Some((variant, _)) = line.split_once(" = ") {
                variants.push(variant.to_owned());
            }
        }
    }
    result
}

fn slot(variant: &str, cells: &BTreeMap<String, Cell>, rust: bool) -> Result<usize, String> {
    let bare = variant
        .split_once("_PORT_")
        .map_or(variant, |(_, port)| port);
    let bare = bare
        .strip_suffix("_IN")
        .or_else(|| bare.strip_suffix("_OUT"))
        .unwrap_or(bare);
    let found = cells
        .values()
        .enumerate()
        .filter(|(_, cell)| {
            if rust {
                camel(&cell.port) == variant
            } else {
                snake(&cell.port).to_uppercase() == bare
            }
        })
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    match found.as_slice() {
        [index] => Ok(*index),
        _ => Err(format!(
            "Неподдержанное отображение порта HAL {variant}: {} ячеек",
            found.len()
        )),
    }
}

fn assignments(run: &Run, cells: &BTreeMap<String, Cell>, rust: bool) -> String {
    let mut result = String::new();
    for frame in &run.inputs {
        let mut body = String::new();
        for (key, cell) in &frame.ports {
            if let Some(index) = cells.keys().position(|id| id == key) {
                let value = bits(cell);
                body.push_str(&if rust {
                    format!("regs.borrow_mut()[{index}] = {value}u64;\n")
                } else {
                    format!("reg[{index}] = UINT64_C({value});\n")
                });
            }
        }
        if rust {
            result.push_str(&format!(
                "{} => {{ time.set({}u64); {body} }},\n",
                frame.tick,
                frame.now_ns / 1_000_000
            ));
        } else {
            result.push_str(&format!(
                "case {}: now = UINT64_C({}); {body} break;\n",
                frame.tick,
                frame.now_ns / 1_000_000
            ));
        }
    }
    result
}

fn print_values(run: &Run, cells: &BTreeMap<String, Cell>, rust: bool) -> Result<String, String> {
    let mut result = String::new();
    for (key, cell) in &run.initial {
        let index = cells
            .keys()
            .position(|id| id == key)
            .ok_or("Нет ячейки вывода")?;
        let signed = cell.signed;
        if rust {
            result.push_str(&format!(
                "print!(\" {{}}\", regs.borrow()[{index}] as {});\n",
                if signed { "i64" } else { "u64" }
            ));
        } else {
            result.push_str(&format!(
                "printf(\" %{}\", ({} long long)reg[{index}]);\n",
                if signed { "lld" } else { "llu" },
                if signed { "signed" } else { "unsigned" }
            ));
        }
    }
    Ok(result)
}

pub(super) fn c(run: &Run, dir: &Path) -> Result<String, String> {
    let header = std::fs::read_to_string(dir.join("scenario.h")).map_err(|e| e.to_string())?;
    let cells = cells(run);
    let groups = enums(&header, false);
    let mut callbacks = String::new();
    let mut binds = String::new();
    for (category, kind, ctype) in [("Bit", "bit", "bool"), ("Numeric", "numeric", "int64_t")] {
        for (side, verb) in [("In", "read"), ("Out", "write")] {
            let Some((ename, variants)) = groups
                .iter()
                .find(|(name, _)| name.ends_with(&format!("_{side}_{category}Port")))
            else {
                continue;
            };
            let name = format!("{verb}_{kind}");
            let args = if side == "Out" {
                format!("{ctype} val, ")
            } else {
                String::new()
            };
            callbacks.push_str(&format!("static {} {name}({ename} port, uint8_t index, {args}void *ud) {{ (void)index; (void)ud; switch(port) {{\n",if side=="Out"{"void"}else{ctype}));
            for variant in variants {
                let index = slot(variant, &cells, false)?;
                callbacks.push_str(&format!(
                    "case {variant}: {}\n",
                    if side == "Out" {
                        format!("reg[{index}] = (uint64_t)val; return;")
                    } else {
                        format!("return ({ctype})reg[{index}];")
                    }
                ));
            }
            callbacks.push_str("} abort(); }\n");
            binds.push_str(&format!("model.{name} = {name};\n"));
        }
    }
    if header.contains("(*now_ms)") {
        binds.push_str("model.now_ms = clock_now;\n");
    }
    let initial = cells
        .values()
        .enumerate()
        .map(|(i, c)| format!("reg[{i}] = (uint64_t)({}{});", bits(c), "ULL"))
        .collect::<Vec<_>>()
        .join("\n");
    let driver = format!(
        r#"#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include "scenario.h"
static uint64_t reg[{count}];
static uint64_t now;
static uint64_t clock_now(void *ud) {{ (void)ud; return now; }}
{callbacks}
int main(void) {{
Scenario model = {{0}};
{initial}
{binds}
Scenario_init(&model);
for (unsigned tick=1; tick<={ticks}; ++tick) {{
switch(tick) {{ {assignments} }}
Scenario_tick(&model);
printf("TAKT %u", tick);
{prints}
printf("\n");
}}
return 0;
}}
"#,
        count = cells.len().max(1),
        ticks = run.inputs.len(),
        assignments = assignments(run, &cells, false),
        prints = print_values(run, &cells, false)?
    );
    std::fs::write(dir.join("driver.c"), driver).map_err(|e| e.to_string())?;
    execute(
        Command::new(tool("CC", "cc")).args([
            "-std=c11",
            "scenario.c",
            "driver.c",
            "-lm",
            "-o",
            "driver",
        ]),
        dir,
        "build",
    )?;
    execute(&mut Command::new(dir.join("driver")), dir, "run")
}

pub(super) fn rust(run: &Run, dir: &Path) -> Result<String, String> {
    let source = std::fs::read_to_string(dir.join("scenario.rs")).map_err(|e| e.to_string())?;
    let cells = cells(run);
    let groups = enums(&source, true);
    let mut methods = String::new();
    for line in source
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with("fn ") && line.ends_with(';'))
    {
        if line == "fn now_ms(&mut self) -> u64;" {
            methods.push_str("fn now_ms(&mut self)->u64 { self.time.get() }\n");
            continue;
        }
        if line == "fn debug(&mut self, message: &str);" {
            methods.push_str("fn debug(&mut self,_message:&str) {}\n");
            continue;
        }
        let Some((name, rest)) = line
            .strip_prefix("fn ")
            .and_then(|s| s.split_once("(&mut self, port: "))
        else {
            continue;
        };
        let write = name.starts_with("write_");
        let (enum_name, ty) = if write {
            let (en, rest) = rest
                .split_once(", value: ")
                .ok_or("Неверная сигнатура HAL")?;
            (en, rest.trim_end_matches(");"))
        } else {
            rest.split_once(") -> ")
                .map(|(en, ty)| (en, ty.trim_end_matches(';')))
                .ok_or("Неверная сигнатура HAL")?
        };
        let variants = groups.get(enum_name).ok_or("Нет перечисления HAL")?;
        methods.push_str(&format!(
            "{} {{ match port {{\n",
            line.trim_end_matches(';')
        ));
        for variant in variants {
            let index = slot(variant, &cells, true)?;
            let value = if write {
                format!("{{self.regs.borrow_mut()[{index}] = value as u64;}}")
            } else if ty == "bool" {
                format!("self.regs.borrow()[{index}] != 0")
            } else {
                format!("self.regs.borrow()[{index}] as {ty}")
            };
            methods.push_str(&format!("{enum_name}::{variant} => {value},\n"));
        }
        methods.push_str("} }\n");
    }
    let initial = cells
        .values()
        .map(|c| format!("({}{} as u64)", bits(c), "u64"))
        .collect::<Vec<_>>()
        .join(",");
    let driver = format!(
        r#"#[path="scenario.rs"] mod generated;
use generated::*;
use std::rc::Rc;
use std::cell::{{RefCell,Cell}};
struct Probe {{regs:Rc<RefCell<Vec<u64>>>,time:Rc<Cell<u64>>}}
impl Hal for Probe {{ {methods} }}
fn main() {{
let regs=Rc::new(RefCell::new(vec![{initial}]));
let time=Rc::new(Cell::new(0u64));
let mut model=Scenario::new(Probe{{regs:regs.clone(),time:time.clone()}});
model.init();
for tick in 1..={ticks} {{
match tick {{ {assignments} _=>unreachable!() }}
model.tick();
print!("TAKT {{}}",tick);
{prints}
println!();
}}
}}
"#,
        ticks = run.inputs.len(),
        assignments = assignments(run, &cells, true),
        prints = print_values(run, &cells, true)?
    );
    std::fs::write(dir.join("driver.rs"), driver).map_err(|e| e.to_string())?;
    execute(
        Command::new(tool("RUSTC", "rustc")).args(["--edition=2024", "driver.rs", "-o", "driver"]),
        dir,
        "build",
    )?;
    execute(&mut Command::new(dir.join("driver")), dir, "run")
}

fn bits(cell: &Cell) -> String {
    if let Some(value) = cell.value.as_bool() {
        return u8::from(value).to_string();
    }
    cell.value
        .to_string()
        .parse::<i128>()
        .map(|value| (value as u64).to_string())
        .unwrap_or_default()
}
