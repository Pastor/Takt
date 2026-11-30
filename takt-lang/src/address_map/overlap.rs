//! Пересечения итоговых физических выходов с учётом адресного пространства цели.
use super::{AddressEnv, AddressMapEntry, AddressResolution, AddressSource, qualified_port_key};
use crate::diagnostics::lang::keys;
use crate::diagnostics::{Diagnostic, Level, Location, Note};
use crate::generator::FloatWidth;
use crate::msg;
use crate::semantic::extend::Extend;
use crate::semantic::type_node::TypeNode;
use crate::semantic::{ModelNode, PortDirection, StateNode, VariableNode};
use std::cell::RefCell;
use std::collections::HashSet;
use std::ops::Range;
use std::rc::Rc;

type Model = Rc<RefCell<ModelNode>>;

/// Единицы и области адресов берутся из потребляющей карту цели.
#[derive(Debug, Clone, Copy)]
pub enum AddressLayout {
    /// Без цели: только предупреждение о совпадающих номерах адресов.
    Unspecified,
    /// Байтовые адреса умолчательного HAL C, ширина float из опций генерации.
    CHal(FloatWidth),
    /// Отдельные области Q/M IEC; шаг между номерами зависит от ПЛК.
    StAt,
    /// Номер регистра и срез битов, без байтового шага между регистрами.
    SvMmio,
}

struct Output<'a> {
    path: String,
    declaration: Location,
    site: Location,
    mapping: Location,
    resolved: &'a super::ResolvedAddress,
    range: Range<i128>,
    // У C нет выбранного порядка байтов: проверяем оба отображения битового слова.
    big_endian: Range<i128>,
}

/// Проверяет выходы исполняемых экземпляров по уже разрешённой карте.
///
/// Читатели не владеют выходом. Непересекающиеся поля допустимы, даже если HAL
/// записывает их через read-modify-write одного слова. Последовательность состояний
/// и композиции не служит доказательством исключительного владения.
pub fn physical_address_diagnostics(
    model: &Model,
    resolution: &AddressResolution,
    external: &[AddressMapEntry],
    layout: AddressLayout,
) -> Vec<Diagnostic> {
    let mut outputs = Vec::new();
    collect(
        model,
        "root",
        Location::Implicit,
        resolution,
        external,
        layout,
        &mut HashSet::new(),
        &mut outputs,
    );
    outputs.sort_by(|a, b| a.path.cmp(&b.path));
    let mut diagnostics = Vec::new();
    for (index, first) in outputs.iter().enumerate() {
        for second in &outputs[index + 1..] {
            if !same_space(first.resolved, second.resolved, layout) {
                continue;
            }
            let little = intersects(&first.range, &second.range);
            let big = intersects(&first.big_endian, &second.big_endian);
            if !little && !big {
                continue;
            }
            let mut d = Diagnostic::error(
                first.declaration,
                msg!(
                    keys::SE_139_PHYSICAL_OVERLAP,
                    first = describe(first),
                    second = describe(second)
                ),
            )
            .with_code("SE-139");
            if matches!(layout, AddressLayout::Unspecified) || little != big {
                d.level = Level::Warning;
                d.notes.push(Note {
                    loc: Location::Codegen,
                    message: msg!(keys::SE_139_LAYOUT_DEPENDENT),
                });
            }
            for output in [first, second] {
                d.notes.push(Note {
                    loc: output.declaration,
                    message: msg!(keys::SE_139_DECLARATION, port = output.path),
                });
                if matches!(output.site, Location::Source(..)) {
                    d.notes.push(Note {
                        loc: output.site,
                        message: msg!(keys::SE_139_INSTANCE, port = output.path),
                    });
                }
                d.notes.push(Note {
                    loc: output.mapping,
                    message: msg!(
                        keys::SE_139_MAPPING,
                        port = output.path,
                        source = source_name(output.resolved.source)
                    ),
                });
            }
            diagnostics.push(d);
        }
    }
    diagnostics
}

/// Диагностики редактора без внешней карты и выбранной аппаратной цели.
/// Неизвестные адреса не заменяются нулями и не доказывают отсутствие коллизий.
pub fn address_overlap_warnings(model: &Model) -> Vec<Diagnostic> {
    let resolution = super::resolve_addresses(Rc::clone(model), &[], &AddressEnv::default());
    physical_address_diagnostics(model, &resolution, &[], AddressLayout::Unspecified)
}

fn intersects(a: &Range<i128>, b: &Range<i128>) -> bool {
    a.start < b.end && b.start < a.end
}

fn same_space(
    a: &super::ResolvedAddress,
    b: &super::ResolvedAddress,
    layout: AddressLayout,
) -> bool {
    match layout {
        AddressLayout::CHal(_) => true,
        AddressLayout::StAt => a.addr == b.addr && a.direction == b.direction,
        AddressLayout::SvMmio | AddressLayout::Unspecified => a.addr == b.addr,
    }
}

fn source_name(source: AddressSource) -> &'static str {
    match source {
        AddressSource::Inline => "at",
        AddressSource::Operator => "address",
        AddressSource::External => "external map",
    }
}

fn describe(output: &Output<'_>) -> String {
    let r = output.resolved;
    format!(
        "{} @ 0x{:X}{} ({})",
        output.path,
        r.addr as u64,
        r.bit.map(|b| format!(":{b}")).unwrap_or_default(),
        source_name(r.source)
    )
}

#[allow(clippy::too_many_arguments)]
fn collect<'a>(
    model: &Model,
    path: &str,
    site: Location,
    resolution: &'a AddressResolution,
    external: &[AddressMapEntry],
    layout: AddressLayout,
    active: &mut HashSet<usize>,
    outputs: &mut Vec<Output<'a>>,
) {
    let pointer = Rc::as_ptr(model) as usize;
    if !active.insert(pointer) {
        return;
    }
    let node = model.borrow();
    let unique = super::resolve::model_unique_name(model);
    for variable in node.variables.values() {
        let VariableNode::Port {
            name,
            loc,
            direction,
            ..
        } = variable
        else {
            continue;
        };
        if *direction == PortDirection::In {
            continue;
        }
        let Some(resolved) = resolution.map.get(&qualified_port_key(&unique, name)) else {
            continue;
        };
        let Some((range, big_endian)) = footprint(resolved, &node, layout) else {
            continue;
        };
        let mapping = match resolved.source {
            AddressSource::Inline => *loc,
            AddressSource::Operator => node
                .address_defs
                .iter()
                .find(|d| d.port == *name)
                .map(|d| d.loc)
                .unwrap_or(*loc),
            AddressSource::External => external
                .iter()
                .find(|e| e.name == *name)
                .map(|e| e.loc)
                .unwrap_or(*loc),
        };
        outputs.push(Output {
            path: format!("{path}.{name}"),
            declaration: *loc,
            site,
            mapping,
            resolved,
            range,
            big_endian,
        });
    }
    implementation(
        &node.implements,
        &format!("{path}/implements"),
        resolution,
        external,
        layout,
        active,
        outputs,
    );
    for (name, state) in &node.states {
        if let StateNode::Implement { implements, .. } = state {
            implementation(
                implements,
                &format!("{path}/{name}"),
                resolution,
                external,
                layout,
                active,
                outputs,
            );
        }
    }
    active.remove(&pointer);
}

#[allow(clippy::too_many_arguments)]
fn implementation<'a>(
    extend: &Extend,
    path: &str,
    resolution: &'a AddressResolution,
    external: &[AddressMapEntry],
    layout: AddressLayout,
    active: &mut HashSet<usize>,
    outputs: &mut Vec<Output<'a>>,
) {
    match extend {
        Extend::Model(model, loc, _) => {
            let name = model.borrow().name.clone().unwrap_or_default();
            collect(
                model,
                &format!("{path}:{name}"),
                *loc,
                resolution,
                external,
                layout,
                active,
                outputs,
            );
        }
        Extend::Parentless(inner) => {
            implementation(inner, path, resolution, external, layout, active, outputs)
        }
        Extend::Concatenation(items) | Extend::Parallel(items) => {
            for (index, item) in items.iter().enumerate() {
                implementation(
                    item,
                    &format!("{path}[{index}]"),
                    resolution,
                    external,
                    layout,
                    active,
                    outputs,
                );
            }
        }
        Extend::None | Extend::Unresolved(_) => {}
    }
}

fn footprint(
    r: &super::ResolvedAddress,
    model: &ModelNode,
    layout: AddressLayout,
) -> Option<(Range<i128>, Range<i128>)> {
    if r.addr < 0 || r.bit.is_some_and(|b| !(0..64).contains(&b)) {
        return None;
    }
    let is_bit = matches!(r.ty, TypeNode::Bit | TypeNode::Bool);
    let bit = i128::from(r.bit.unwrap_or(0));
    match layout {
        AddressLayout::CHal(float) => {
            let base = i128::from(r.addr) * 8;
            if is_bit {
                let bytes = if bit < 8 {
                    1
                } else if bit < 16 {
                    2
                } else if bit < 32 {
                    4
                } else {
                    8
                };
                let little = base + bit;
                let big = base + (bytes - 1 - bit / 8) * 8 + bit % 8;
                return Some((little..little + 1, big..big + 1));
            }
            // HAL не использует :bit для числовых портов. Массив идёт с шагом ширины
            // элемента, а упакованный бит-вектор занимает машинное слово.
            let bits = c_storage_bits(&r.ty, model, float)?;
            Some((base..base + bits, base..base + bits))
        }
        AddressLayout::StAt => {
            let width = if is_bit {
                1
            } else {
                storage_bits(&r.ty, model, 64)?
            };
            let start = if is_bit { bit } else { 0 };
            Some((start..start + width, start..start + width))
        }
        AddressLayout::SvMmio | AddressLayout::Unspecified => {
            let width = match &r.ty {
                TypeNode::Enum(name) => i128::from(model.search_enum(name)?.facts()?.min_bits),
                other => i128::from(crate::generator::address_scalar_width(other)?),
            };
            if width == 0 || bit + width > 64 {
                return None;
            }
            Some((bit..bit + width, bit..bit + width))
        }
    }
}

fn storage_bits(ty: &TypeNode, model: &ModelNode, float: i128) -> Option<i128> {
    if matches!(ty, TypeNode::Rational) {
        return Some(float);
    }
    crate::semantic::scalar_port::scalar_repr(ty, model).map(|r| i128::from(r.bits))
}

fn c_storage_bits(ty: &TypeNode, model: &ModelNode, float: FloatWidth) -> Option<i128> {
    if let TypeNode::Array(count, element) = ty
        && crate::semantic::bit_vector::is_bit_vector(ty).is_none()
    {
        return c_storage_bits(element, model, float)?.checked_mul(i128::from(*count));
    }
    storage_bits(
        ty,
        model,
        match float {
            FloatWidth::W32 => 32,
            FloatWidth::W64 => 64,
        },
    )
}
