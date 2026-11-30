//! Драйверы MatIEC и Verilator; адреса полей берутся из сгенерированного интерфейса.
use super::*;

fn st_fields(header: &str) -> BTreeMap<String, Vec<(String, String, bool)>> {
    let mut result = BTreeMap::new();
    let mut current = String::new();
    for line in header.lines().map(str::trim) {
        if let Some(name) = line.strip_prefix("__DECLARE_FB_TYPE(") {
            current = name.trim_end_matches(',').to_owned();
            result.entry(current.clone()).or_insert_with(Vec::new);
        }
        for (prefix, is_fb) in [
            ("__DECLARE_VAR(", false),
            ("__DECLARE_STRUCT_VAR(", false),
            ("__DECLARE_FB(", true),
        ] {
            if let Some(body) = line.strip_prefix(prefix).and_then(|s| s.strip_suffix(')'))
                && let Some((ty, name)) = body.split_once(',')
            {
                result.entry(current.clone()).or_default().push((
                    ty.trim().to_owned(),
                    name.trim().to_owned(),
                    is_fb,
                ));
            }
        }
    }
    result
}

fn field_path(
    types: &BTreeMap<String, Vec<(String, String, bool)>>,
    ty: &str,
    name: &str,
    path: &str,
    depth: usize,
) -> Vec<String> {
    if depth > 32 {
        return Vec::new();
    }
    let mut found = Vec::new();
    if let Some(fields) = types.get(ty) {
        for (child, field, is_fb) in fields {
            let path = format!("{path}.{field}");
            if !is_fb && field == &name.to_uppercase() {
                found.push(format!("{path}.value"));
            }
            if *is_fb {
                found.extend(field_path(types, child, name, &path, depth + 1));
            }
        }
    }
    found
}

fn st_path(
    types: &BTreeMap<String, Vec<(String, String, bool)>>,
    cell: &Cell,
) -> Result<String, String> {
    let paths = field_path(types, "SCENARIO", &cell.port, "fb", 0);
    match paths.as_slice() {
        [path] => Ok(path.clone()),
        _ => Err(msg!(
            keys::SCENARIO_COMPARE_ST_MAPPING,
            port = cell.port,
            instance = cell.instance,
            count = paths.len()
        )),
    }
}

pub(super) fn st(run: &Run, dir: &Path) -> Result<String, String> {
    let prefix = std::env::var_os("IEC2C_PREFIX")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".local")
        });
    let lib = prefix.join("share/matiec/lib");
    execute(
        Command::new(
            std::env::var_os("IEC2C")
                .map(PathBuf::from)
                .unwrap_or_else(|| prefix.join("bin/iec2c")),
        )
        .arg("-I")
        .arg(&lib)
        .arg("scenario.st"),
        dir,
        "transpile",
    )?;
    let header = std::fs::read_to_string(dir.join("POUS.h"))
        .map_err(|e| msg!(keys::SCENARIO_COMPARE_ST_INTERFACE, error = e))?;
    let types = st_fields(&header);
    let mut steps = String::new();
    for frame in &run.inputs {
        let mut body = format!(
            "__CURRENT_TIME.tv_sec = {}; __CURRENT_TIME.tv_nsec = {};\n",
            frame.now_ns / 1_000_000_000,
            frame.now_ns % 1_000_000_000
        );
        for cell in frame.ports.values() {
            body.push_str(&format!(
                "{} = {};\n",
                st_path(&types, cell)?,
                c_literal(cell)
            ));
        }
        steps.push_str(&format!("case {}: {body} break;\n", frame.tick));
    }
    let mut prints = String::new();
    for cell in run.initial.values() {
        let path = st_path(&types, cell)?;
        prints.push_str(&st_print(&path, &cell.value)?);
    }
    let driver = format!(
        r#"#include <stdio.h>
#include <stdint.h>
#include "iec_std_lib.h"
#include "accessor.h"
TIME __CURRENT_TIME;
BOOL __DEBUG = 0;
#include "POUS.h"
#include "POUS.c"
int main(void) {{
SCENARIO_data__ fb = {{0}};
SCENARIO_init__(&fb, __BOOL_LITERAL(FALSE));
for (unsigned tick=1; tick<={ticks}; ++tick) {{
switch(tick) {{ {steps} }}
SCENARIO_body__(&fb);
printf("TAKT %u", tick);
{prints}
printf("\n");
}}
return 0;
}}
"#,
        ticks = run.inputs.len()
    );
    std::fs::write(dir.join("driver.c"), driver).map_err(|e| e.to_string())?;
    execute(
        Command::new(tool("CC", "cc"))
            .args(["-std=c99", "-w", "-I"])
            .arg(lib.join("C"))
            .args(["-I", ".", "driver.c", "-lm", "-o", "driver"]),
        dir,
        "build",
    )?;
    execute(&mut Command::new(dir.join("driver")), dir, "run")
}

fn c_literal(cell: &Cell) -> String {
    let value = literal(cell);
    if value.starts_with('-') {
        format!("({value}LL)")
    } else {
        format!("{value}ULL")
    }
}

pub(super) fn sv(run: &Run, dir: &Path) -> Result<String, String> {
    let source = std::fs::read_to_string(dir.join("scenario.sv")).map_err(|e| e.to_string())?;
    let mut declarations = String::new();
    let mut connections = Vec::new();
    let mut port_names = BTreeSet::new();
    let mut active = false;
    for line in source.lines().map(str::trim) {
        if line.starts_with("module scenario") {
            active = true;
            continue;
        }
        if !active {
            continue;
        }
        if line.starts_with(");") {
            break;
        }
        let Some(declaration) = line
            .strip_prefix("input ")
            .or_else(|| line.strip_prefix("output "))
        else {
            continue;
        };
        let declaration = declaration
            .split("//")
            .next()
            .unwrap_or("")
            .trim()
            .trim_end_matches(',')
            .split('=')
            .next()
            .unwrap_or("")
            .trim();
        let name = declaration
            .split_whitespace()
            .last()
            .ok_or_else(|| msg!(keys::SCENARIO_COMPARE_SV_PORT_NAME))?;
        if declaration.contains('{')
            || declaration.contains("struct")
            || declaration.contains(" [0:")
        {
            return Err(msg!(
                keys::SCENARIO_COMPARE_SV_INTERFACE,
                declaration = declaration
            ));
        }
        declarations.push_str(&format!("{declaration};\n"));
        connections.push(format!(".{name}({name})"));
        port_names.insert(name.to_owned());
    }
    for required in ["clk", "rst_n", "is_done"] {
        if !port_names.contains(required) {
            return Err(msg!(
                keys::SCENARIO_COMPARE_SV_REQUIRED,
                required = required
            ));
        }
    }
    let mut setup = String::from("clk=0; rst_n=0;\n");
    if port_names.contains("en") {
        setup.push_str("en=1;\n");
    }
    if port_names.contains("time_ms") {
        setup.push_str("time_ms=0;\n");
    }
    for cell in run.inputs[0].ports.values() {
        if !port_names.contains(&cell.port) {
            return Err(msg!(keys::SCENARIO_COMPARE_SV_INPUT, port = cell.port));
        }
        setup.push_str(&format!("{} = 0;\n", cell.port));
    }
    let mut steps = String::new();
    for frame in &run.inputs {
        let mut body = String::new();
        if port_names.contains("time_ms") {
            body.push_str(&format!("time_ms = {};\n", frame.now_ns / 1_000_000));
        }
        for cell in frame.ports.values() {
            body.push_str(&format!("{} = {};\n", cell.port, sv_literal(cell)));
        }
        steps.push_str(&format!("{}: begin {body} end\n", frame.tick));
    }
    let mut format = String::from("TAKT %0d");
    let mut args = String::from("tick");
    for cell in run.initial.values() {
        if !port_names.contains(&cell.port) {
            return Err(msg!(keys::SCENARIO_COMPARE_SV_OUTPUT, port = cell.port));
        }
        for path in sv_leaves(&cell.value, &cell.port)? {
            format.push_str(" %0d");
            args.push_str(&format!(", {path}"));
        }
    }
    let driver = format!(
        r#"module tb;
{declarations}
scenario dut ({connections});
initial begin
{setup}
#5; clk=1; #5; clk=0; rst_n=1;
for (int tick=1; tick<={ticks}; tick++) begin
case(tick)
{steps}
endcase
#5; clk=1; #1;
$display("{format}", {args});
#4; clk=0;
end
$finish;
end
endmodule
"#,
        connections = connections.join(","),
        ticks = run.inputs.len()
    );
    std::fs::write(dir.join("driver.sv"), driver).map_err(|e| e.to_string())?;
    execute(
        Command::new(tool("VERILATOR", "verilator"))
            .args([
                "--binary",
                "-j",
                "2",
                "--timing",
                "--assert",
                "-Wno-fatal",
                "--top-module",
                "tb",
                "scenario.sv",
                "driver.sv",
                "-o",
                "driver",
            ])
            .env("MAKEFLAGS", "-j2"),
        dir,
        "build",
    )?;
    execute(&mut Command::new(dir.join("obj_dir/driver")), dir, "run")
}

fn sv_literal(cell: &Cell) -> String {
    let value = literal(cell);
    if let Some(value) = value.strip_prefix('-') {
        format!("-64'sd{value}")
    } else {
        format!("64'd{value}")
    }
}

fn st_print(path: &str, value: &serde_json::Value) -> Result<String, String> {
    match value {
        serde_json::Value::Object(fields) => {
            let mut result = String::new();
            for (name, value) in fields {
                result.push_str(&st_print(
                    &format!("{path}.{}.value", name.to_uppercase()),
                    value,
                )?);
            }
            Ok(result)
        }
        serde_json::Value::Array(_) => Err(msg!(keys::SCENARIO_COMPARE_ST_ARRAY)),
        _ => Ok(format!(
            "if (((__typeof__({path}))-1) < 0) printf(\" %lld\", (signed long long){path}); else printf(\" %llu\", (unsigned long long){path});\n"
        )),
    }
}

fn sv_leaves(value: &serde_json::Value, path: &str) -> Result<Vec<String>, String> {
    match value {
        serde_json::Value::Object(fields) => {
            let mut result = Vec::new();
            for (name, value) in fields {
                result.extend(sv_leaves(value, &format!("{path}.{}", snake(name)))?);
            }
            Ok(result)
        }
        serde_json::Value::Array(_) => Err(msg!(keys::SCENARIO_COMPARE_SV_ARRAY)),
        _ => Ok(vec![path.to_owned()]),
    }
}
