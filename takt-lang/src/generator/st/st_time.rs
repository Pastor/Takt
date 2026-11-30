//! Механизм времени цели `st` (IEC 61131-3).
//!
//! Два профиля:
//! - **"часы"** - штатный `TON` (IEC-таймер): экземпляр в `VAR` владельца,
//!   `dwell(IN := TRUE, PT := T#Nms);` каждый скан в состоянии, условие `dwell.Q`,
//!   сброс при смене состояния и взвод в скане входа. Самопереход сохраняет отсчёт.
//! - **"такты"** - счётчик сканов `takt_dwell` (как цель `c`), условие `>= D`.
//!
//! MatIEC: экземпляр `TON` - это `VAR` (не `VAR CONSTANT`), порядок секций сохраняется
//! автоматически (VAR идёт раньше). Имя экземпляра уникализируется состоянием и
//! индексом ребра - чтобы не столкнуться с `var` пользователя.

use super::st_model::{BodyOutput, StateTable};
use super::st_stmt::Hoisted;
use crate::generator::indent::Printer;
use crate::generator::st::st_map::StMap;
use crate::semantic::duration::TimeProfile;
use crate::semantic::minimap::Name;
use crate::semantic::time_ast::{
    model_uses_duration_after, model_uses_every, model_uses_tick_after,
};
use crate::semantic::{ModelNode, StatementNode, type_node::TypeNode};

/// Имя поля-счётчика сканов, проведённых в текущем состоянии.
pub(super) const DWELL_FIELD: &str = "takt_dwell";
/// Имя поля "состояние на конец предыдущего скана".
pub(super) const PREV_STATE_FIELD: &str = "takt_prev_state";
/// Стандартный тип IEC таймера включения.
pub(super) const TON_TYPE: &str = "TON";

/// Профиль модели - "часы"?
pub(super) fn is_clock(map: &StMap) -> bool {
    matches!(map.time_profile(), TimeProfile::Clock)
}

/// Длительностный `after Nms` **или** периодический `every Nms`: обе величины меряются
/// длительностью; в профиле "такты" им нужен счётчик сканов.
fn uses_duration_time(model: &ModelNode) -> bool {
    model_uses_duration_after(model) || model_uses_every(model)
}

/// Нужен ли счётчик сканов `takt_dwell`: тактовая выдержка `after Nt` (в любом профиле)
/// либо длительностный `after Nms`/`every Nms` в профиле "такты".
pub(super) fn needs_dwell(map: &StMap, model: &ModelNode) -> bool {
    model_uses_tick_after(model) || (!is_clock(map) && uses_duration_time(model))
}

/// Имя переменной-аккумулятора `every`-блока (профиль "такты").
pub(super) fn every_field(idx: usize) -> String {
    format!("takt_every{idx}")
}

/// Имя экземпляра самосбрасывающегося `TON` для `every`-блока (профиль "часы").
pub(super) fn every_timer(idx: usize) -> String {
    format!("takt_every_ton{idx}")
}

/// Тип аккумулятора `every` - как `takt_dwell` (`UDINT`).
pub(super) fn every_field_type() -> TypeNode {
    dwell_type()
}

/// Периодический блок `every` модели: индекс, состояние, период, тело.
pub(super) struct EveryBlock<'a> {
    pub(super) idx: usize,
    pub(super) state: String,
    pub(super) period_nanos: i64,
    pub(super) body: &'a StatementNode,
}

/// Перечисляет `every`-блоки модели со сквозным индексом (детерминированно).
pub(super) fn model_every(model: &ModelNode) -> Vec<EveryBlock<'_>> {
    let mut out = Vec::new();
    let mut idx = 0usize;
    for (name, state) in &model.states {
        for block in state.named_blocks() {
            if let Some((period_nanos, _)) = block.every_period()
                && let Some(body) = block.statement()
            {
                out.push(EveryBlock {
                    idx,
                    state: name.clone(),
                    period_nanos,
                    body,
                });
                idx += 1;
            }
        }
    }
    out
}

/// Тип счётчика `takt_dwell` - `UDINT` (32 бита): диапазон с запасом, тип IEC без риска
/// `ST-013` (в отличие от 64-битного `LINT`).
pub(super) fn dwell_type() -> TypeNode {
    TypeNode::Integer {
        bits: 32,
        signed: false,
    }
}

/// Тип метки предыдущего состояния - `USINT` (как поле `state`).
pub(super) fn prev_state_type() -> TypeNode {
    TypeNode::Integer {
        bits: 8,
        signed: false,
    }
}

/// Имя экземпляра `TON` для выдержки состояния (профиль "часы").
///
/// Уникально по состоянию и индексу ребра: `<state>_dwell<idx>` - суффиксация, как у
/// прочих синтетических имён st (`main_step`, `a0`). Столкнуться с `var` пользователя
/// не может: у пользовательских имён нет суффикса `_dwellN`.
pub(super) fn timer_name(state: &Name, idx: usize) -> String {
    format!("{}_dwell{}", state.local_lowercase_snakecase(), idx)
}

/// TON здесь служит непрерывным источником прошедшего времени, а не мигателем.
/// Максимальный горизонт соответствует диапазону наносекунд семантического слоя.
/// Период поглощается аккумулятором: один блок на скан, с сохранением долга.
pub(super) fn emit_every_clock(p: &mut Printer, timer: &str) {
    p.ident(&format!("{timer}(IN := TRUE, PT := T#9223372036854ms);"))
        .nl();
}

fn arm_state(p: &mut Printer, model: &ModelNode, name: &Name) {
    if let Some(state) = model.states.get(name.local()) {
        for (idx, edge) in state.references().iter().enumerate() {
            if let crate::semantic::ConditionNode::After(nanos) = edge.cond {
                p.ident(&format!(
                    "{}(IN := TRUE, PT := {});",
                    timer_name(name, idx),
                    crate::semantic::duration::time_literal(nanos)
                ))
                .nl();
            }
        }
    }
    for e in model_every(model)
        .iter()
        .filter(|e| e.state == name.local())
    {
        emit_every_clock(p, &every_timer(e.idx));
    }
}

pub(super) fn emit_initial(p: &mut Printer, map: &StMap, model: &ModelNode, start: &Name) {
    if is_clock(map) && uses_duration_time(model) {
        arm_state(p, model, start);
        p.ident(&format!("{PREV_STATE_FIELD} := state;")).nl();
    }
}

/// Единая граница смены состояния для CASE и таблицы. Самопереход не сбрасывает
/// время; реальная смена сбрасывает все старые таймеры и взводит новые в том же скане.
pub(super) fn emit_update(
    p: &mut Printer,
    map: &StMap,
    model: &ModelNode,
    table: &StateTable,
    out: &mut BodyOutput,
) {
    let dwell = needs_dwell(map, model);
    let clock = is_clock(map) && uses_duration_time(model);
    if !dwell && !clock {
        return;
    }
    p.ident(&format!("IF state <> {PREV_STATE_FIELD} THEN"))
        .nl();
    p.up();
    if dwell {
        p.ident(&format!("{DWELL_FIELD} := 1;")).nl();
        if !is_clock(map) {
            for e in model_every(model) {
                p.ident(&format!("{} := 0;", every_field(e.idx))).nl();
            }
        }
        out.stmt.hoisted.push(Hoisted {
            name: DWELL_FIELD.to_string(),
            ty: dwell_type(),
        });
    }
    if clock {
        for name in &table.ordered {
            if let Some(state) = model.states.get(name.local()) {
                for (idx, edge) in state.references().iter().enumerate() {
                    if matches!(edge.cond, crate::semantic::ConditionNode::After(_)) {
                        p.ident(&format!("{}(IN := FALSE);", timer_name(name, idx)))
                            .nl();
                    }
                }
            }
        }
        for e in model_every(model) {
            p.ident(&format!("{}(IN := FALSE);", every_timer(e.idx)))
                .nl();
            p.ident(&format!("{} := T#0ms;", every_field(e.idx))).nl();
        }
        for name in &table.ordered {
            let mut body = String::new();
            let mut inner = p.fork(&mut body);
            inner.up();
            arm_state(&mut inner, model, name);
            if !body.is_empty() {
                p.ident(&format!(
                    "IF state = {} THEN",
                    table.number_of(name.unique()).expect("состояние таблицы")
                ))
                .nl();
                p.print(&body);
                p.ident("END_IF;").nl();
            }
        }
    }
    p.down();
    if dwell {
        p.ident("ELSE").nl();
        p.up();
        p.ident(&format!("{DWELL_FIELD} := {DWELL_FIELD} + 1;"))
            .nl();
        p.down();
    }
    p.ident("END_IF;").nl();
    p.ident(&format!("{PREV_STATE_FIELD} := state;")).nl();
    out.stmt.hoisted.push(Hoisted {
        name: PREV_STATE_FIELD.to_string(),
        ty: prev_state_type(),
    });
}
