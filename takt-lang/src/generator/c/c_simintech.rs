//! TAKT-815: адаптация обычного C API к сохранённому DLL-контракту SimInTech.
//! Метаданные и callback строятся из той же карты портов, что заголовок модели.
use super::{PortClass, c_map::CMap, c_port_enums::collect_declared_ports_by_class};
use crate::diagnostics::lang::keys;
use crate::diagnostics::{Diagnostic, Location};
use crate::generator::{FloatWidth, GeneratedFile};
use crate::semantic::duration::TimeProfile;
use crate::semantic::type_node::TypeNode;
use crate::semantic::{PortDirection, VariableNode};
use std::fmt::Write;

struct Port {
    class: PortClass,
    direction: PortDirection,
    variant: String,
    label: String,
    count: u16,
    offset: usize,
    number: usize,
    ctype: String,
    type_id: u8,
    valid: Option<Vec<i128>>,
}

/// Проверенные порты DLL-контракта, подготовленные до печати обычной пары C.
pub(super) struct Ports(Vec<Port>);

fn integer_literal(value: i128) -> String {
    if value == i128::from(i64::MIN) {
        "(-9223372036854775807LL - 1LL)".into()
    } else {
        format!("{value}LL")
    }
}

fn unsupported(loc: Location, port: &str, ty: &TypeNode, float: bool) -> Diagnostic {
    Diagnostic::error(
        loc,
        crate::msg!(
            keys::SIT_PORT,
            port = port,
            ty = ty,
            reason = crate::msg!(if float {
                keys::SIT_FLOAT
            } else {
                keys::SIT_TYPE
            })
        ),
    )
    .with_code("CC-027")
}

fn ports(map: &CMap) -> Result<Vec<Port>, Diagnostic> {
    let by_class = collect_declared_ports_by_class(map)?;
    let mut ports = Vec::new();
    let mut offset = 0;
    for direction in [PortDirection::In, PortDirection::Out] {
        let mut number = 0;
        for class in [PortClass::Bit, PortClass::Rational, PortClass::Numeric] {
            for (owner, name, declared) in by_class.get(&(class, direction)).into_iter().flatten() {
                let raw = map.raw_model_at(owner.clone())?;
                let raw = raw.borrow();
                let VariableNode::Port { loc, ty, .. } = &raw.variables[name] else {
                    unreachable!()
                };
                let label = format!("{owner}.{name}");
                let (count, scalar) = match ty {
                    TypeNode::Array(n, t) if *n > 0 && *n <= 256 => (*n, t.as_ref()),
                    TypeNode::Array(..) => return Err(unsupported(*loc, &label, ty, false)),
                    ty => (1, ty),
                };
                let valid = if let TypeNode::Enum(name) = scalar {
                    Some(
                        raw.search_enum(name)
                            .ok_or_else(|| unsupported(*loc, &label, ty, false))?
                            .variants
                            .iter()
                            .map(|(_, v)| *v)
                            .collect::<Vec<_>>(),
                    )
                } else {
                    None
                };
                if valid.as_ref().is_some_and(|values| values.is_empty()) {
                    return Err(unsupported(*loc, &label, ty, false));
                }
                let ctype = if matches!(scalar, TypeNode::Bit | TypeNode::Bool) {
                    "uint8_t".to_string()
                } else {
                    super::map_c_type(scalar, &raw, map.float_width())
                        .map_err(|_| unsupported(*loc, &label, ty, false))?
                };
                let type_id = match scalar {
                    TypeNode::Bit | TypeNode::Bool => 1,
                    TypeNode::Rational if map.float_width() == FloatWidth::W32 => 4,
                    TypeNode::Rational => return Err(unsupported(*loc, &label, ty, true)),
                    TypeNode::Fixed { m: 16, n: 16, .. } => 5,
                    TypeNode::Integer { .. } | TypeNode::Enum(_) => match ctype.as_str() {
                        "int8_t" => 11,
                        "uint8_t" => 12,
                        "int16_t" => 7,
                        "uint16_t" => 13,
                        "int32_t" => 2,
                        "uint32_t" => 14,
                        "int64_t" => 6,
                        _ => return Err(unsupported(*loc, &label, ty, false)),
                    },
                    _ => return Err(unsupported(*loc, &label, ty, false)),
                };
                ports.push(Port {
                    class,
                    direction,
                    label,
                    ctype,
                    type_id,
                    valid,
                    count,
                    offset,
                    number,
                    variant: super::c_names::port_enum_variant(owner, name, *declared, direction),
                });
                offset += usize::from(count);
                number += 1;
            }
        }
    }
    Ok(ports)
}

/// Проверяет порты раньше общих ограничений C HAL, сохраняя позицию отказа DLL.
pub(super) fn prepare(map: &CMap) -> Result<Ports, Diagnostic> {
    ports(map).map(Ports)
}

/// Дополнительные файлы. Обычная пара .c/.h остаётся побайтно прежней.
pub(super) fn generate(
    map: &CMap,
    source: &str,
    ports: Ports,
) -> Result<Vec<GeneratedFile>, Diagnostic> {
    let Ports(ports) = ports;
    let name = map.get_filename();
    let root = map.root_name().unique_camelcase();
    let count = ports.iter().map(|p| usize::from(p.count)).sum::<usize>();
    let mut metadata = String::new();
    let mut channels = crate::msg!(keys::SIT_CHANNELS_HEADER);
    let mut defaults = String::new();
    for (port_index, p) in ports.iter().enumerate() {
        let default = if let Some(value) = p.valid.as_ref().and_then(|v| v.first()) {
            writeln!(
                defaults,
                "static const {} sit_default_{port_index} = ({})({});",
                p.ctype,
                p.ctype,
                integer_literal(*value)
            )
            .unwrap();
            format!("sit_default_{port_index}")
        } else {
            "sit_zero".to_owned()
        };
        let prefix = if p.direction == PortDirection::In {
            "input"
        } else {
            "out"
        };
        for index in 0..p.count {
            let wire = if p.count == 1 {
                format!("{prefix}:{}", p.number)
            } else {
                format!("{prefix}:{}[{}]", p.number, index + 1)
            };
            writeln!(
                metadata,
                "    {{\"{wire}\", {}, {{1,0,0}}, {}, {}, \"{}\", &{default}, sizeof({})}},",
                p.type_id,
                p.offset + usize::from(index),
                if prefix == "input" { 0 } else { 1 },
                p.label,
                p.ctype
            )
            .unwrap();
            writeln!(
                channels,
                "| {wire} | {}[{}] | {} ({}) |",
                p.label, index, p.ctype, p.type_id
            )
            .unwrap();
        }
    }
    if count == 0 {
        metadata.push_str("    {0}\n");
    }
    let mut callbacks = String::new();
    let mut bind = String::new();
    let mut unbind = String::new();
    for direction in [PortDirection::In, PortDirection::Out] {
        for class in [PortClass::Bit, PortClass::Rational, PortClass::Numeric] {
            let group: Vec<_> = ports
                .iter()
                .filter(|p| p.direction == direction && p.class == class)
                .collect();
            if group.is_empty() {
                continue;
            }
            let read = direction == PortDirection::In;
            let stem = match class {
                PortClass::Bit => "bit",
                PortClass::Rational => "float",
                PortClass::Numeric => "numeric",
            };
            let value_type = match class {
                PortClass::Bit => "bool",
                PortClass::Rational => "float",
                PortClass::Numeric => "int64_t",
            };
            let function = format!("{}_{}", if read { "read" } else { "write" }, stem);
            let params = if read {
                String::new()
            } else {
                format!(", {value_type} value")
            };
            writeln!(callbacks, "static {} sit_{function}({} port, uint8_t index{params}, void *userdata) {{\n    sit_work *w = userdata;\n    switch (port) {{",
                if read {value_type} else {"void"}, class.qualified_enum_name_with_dir(&root, direction)).unwrap();
            for p in group {
                writeln!(callbacks, "    case {}: {{", p.variant).unwrap();
                if p.count < 256 {
                    writeln!(callbacks, "        if (index >= {}) sit_fail();", p.count).unwrap();
                }
                writeln!(callbacks, "        {} v;", p.ctype).unwrap();
                if read {
                    writeln!(
                        callbacks,
                        "        memcpy(&v, &w->inputs[{} + index], sizeof(v));",
                        p.offset
                    )
                    .unwrap();
                    if class == PortClass::Bit {
                        callbacks.push_str("        if (v > 1) sit_fail();\n");
                    }
                    if class == PortClass::Rational {
                        callbacks.push_str("        if (!isfinite(v)) sit_fail();\n");
                    }
                    if let Some(values) = &p.valid {
                        writeln!(
                            callbacks,
                            "        if ({}) sit_fail();",
                            values
                                .iter()
                                .map(|v| format!("v != ({})({})", p.ctype, integer_literal(*v)))
                                .collect::<Vec<_>>()
                                .join(" && ")
                        )
                        .unwrap();
                    }
                    callbacks.push_str("        return v;\n");
                } else {
                    if class == PortClass::Numeric {
                        let bounds = match p.ctype.as_str() {
                            "int8_t" => Some(("INT8_MIN", "INT8_MAX")),
                            "uint8_t" => Some(("0", "UINT8_MAX")),
                            "int16_t" => Some(("INT16_MIN", "INT16_MAX")),
                            "uint16_t" => Some(("0", "UINT16_MAX")),
                            "int32_t" => Some(("INT32_MIN", "INT32_MAX")),
                            "uint32_t" => Some(("0", "UINT32_MAX")),
                            _ => None,
                        };
                        if let Some((min, max)) = bounds {
                            writeln!(
                                callbacks,
                                "        if (value < {min} || value > {max}) sit_fail();"
                            )
                            .unwrap();
                        }
                    }
                    if class == PortClass::Rational {
                        callbacks.push_str("        if (!isfinite(value)) sit_fail();\n");
                    }
                    if let Some(values) = &p.valid {
                        writeln!(
                            callbacks,
                            "        if ({}) sit_fail();",
                            values
                                .iter()
                                .map(|v| format!("value != {}", integer_literal(*v)))
                                .collect::<Vec<_>>()
                                .join(" && ")
                        )
                        .unwrap();
                    }
                    writeln!(callbacks, "        v = ({})value;\n        memcpy(&w->next.outputs[{} + index], &v, sizeof(v));", p.ctype, p.offset).unwrap();
                    // InOut имеет два внешних канала, но внутри одного такта
                    // последующее чтение обязано видеть только что записанное.
                    if let Some(input) = ports.iter().find(|input| {
                        input.direction == PortDirection::In && input.label == p.label
                    }) {
                        writeln!(
                            callbacks,
                            "        memcpy(&w->inputs[{} + index], &v, sizeof(v));",
                            input.offset
                        )
                        .unwrap();
                    }
                    callbacks.push_str("        return;\n");
                }
                callbacks.push_str("    }\n");
            }
            callbacks.push_str("    default: sit_fail();\n    }\n}\n");
            writeln!(bind, "    model->{function} = sit_{function};").unwrap();
            writeln!(unbind, "    model->{function} = NULL;").unwrap();
        }
    }
    let needs_time = map
        .root_model_node()
        .is_some_and(|m| super::c_time::needs_now_ms(map, &m.borrow()));
    if needs_time {
        callbacks.push_str("static uint64_t sit_now_ms(void *userdata) { sit_work *w = userdata; return (uint64_t)floor(w->time * 1000.0); }\n");
        bind.push_str("    model->now_ms = sit_now_ms;\n");
        unbind.push_str("    model->now_ms = NULL;\n");
    }
    if !ports.is_empty() || needs_time {
        bind.push_str("    model->userdata = w;\n");
        unbind.push_str("    model->userdata = NULL;\n");
    }
    let step_check = match map.time_profile() {
        TimeProfile::Clock => String::new(),
        TimeProfile::Ticks { hertz } => {
            format!("if (fabs(step - 1.0 / {hertz}.0) > (1.0 / {hertz}.0) * 1e-9) return 1;")
        }
    };
    let mut text = include_str!("simintech/runtime.c.in").to_owned();
    for (token, value) in [
        ("@ROOT@", root.as_str()),
        ("@NAME@", name),
        ("@METADATA@", &metadata),
        ("@DEFAULTS@", &defaults),
        ("@CALLBACKS@", &callbacks),
        ("@BIND@", &bind),
        ("@UNBIND@", &unbind),
        ("@STEP_CHECK@", &step_check),
        ("@COUNT@", &count.to_string()),
        ("@CAPACITY@", &count.max(1).to_string()),
    ] {
        text = text.replace(token, value);
    }
    let hash = source.bytes().fold(2166136261u32, |h, b| {
        (h ^ u32::from(b)).wrapping_mul(16777619)
    });
    text = text.replace("@HASH@", &format!("{hash}u"));
    let mut doc = include_str!("simintech/README.md.in")
        .replace("@NAME@", name)
        .replace("@CHANNELS@", &channels);
    let inputs = ports
        .iter()
        .filter(|p| p.direction == PortDirection::In)
        .count();
    let outputs = ports
        .iter()
        .filter(|p| p.direction == PortDirection::Out)
        .map(|p| p.count.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    doc.push_str(&crate::msg!(
        keys::SIT_BLOCK_PARAMETERS,
        inputs = inputs,
        outputs = outputs,
        name = name
    ));
    Ok(vec![
        GeneratedFile {
            name: format!("{name}_simintech.c"),
            text,
        },
        GeneratedFile {
            name: format!("{name}_simintech.h"),
            text: include_str!("simintech/abi.h.in").replace(
                "@GUARD@",
                &name
                    .chars()
                    .map(|c| {
                        if c.is_ascii_alphanumeric() {
                            c.to_ascii_uppercase()
                        } else {
                            '_'
                        }
                    })
                    .collect::<String>(),
            ),
        },
        GeneratedFile {
            name: format!("{name}_simintech.def"),
            text: "EXPORTS\nINFO_FUNC @1\nINIT_FUNC @2\nRUN_FUNC @3\nSTATE_FUNC @4\n".into(),
        },
        GeneratedFile {
            name: format!("{name}_simintech.md"),
            text: doc,
        },
    ])
}
