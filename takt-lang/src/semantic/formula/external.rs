//! Сохранение мест внешних обязательств до понижения АСД.
#![deny(clippy::wildcard_enum_match_arm)]

use crate::diagnostics::Location;
use crate::parser::ast::{self, ModelElement, StateElement, Statement};

/// Внешнее обязательство, которое встроенный верификатор не исполняет.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExternalObligation {
    /// Диалект анализатора; `None` означает отсутствие аннотации.
    pub dialect: Option<String>,
    /// Позиция объявления.
    pub loc: Location,
    /// Состояние объявления либо уровень модели.
    pub state: Option<String>,
}

/// Собирает собственные обязательства модели, не заходя во вложенные модели.
pub(crate) fn collect(model: &ast::Model) -> Vec<ExternalObligation> {
    let mut out = Vec::new();
    for element in &model.elements {
        match element {
            ModelElement::Formula(f) => push(f, None, &mut out),
            ModelElement::Function(f) => {
                if let Some(body) = &f.body {
                    statement(body, None, &mut out);
                }
            }
            ModelElement::NamedBlockCode(b) => statement(&b.statement, None, &mut out),
            ModelElement::Assembly(b) => statement(b, None, &mut out),
            ModelElement::State(s) => {
                let scope = s.name.as_ref().map(|n| n.name.as_str());
                for e in &s.elements {
                    match e {
                        StateElement::Formula(f) => push(f, scope, &mut out),
                        StateElement::NamedBlockCode(b) => statement(&b.statement, scope, &mut out),
                        StateElement::Assembly(b) => statement(b, scope, &mut out),
                        StateElement::Every(e) => statement(&e.body, scope, &mut out),
                        StateElement::Next(_)
                        | StateElement::Reference(..)
                        | StateElement::StraySemicolon(_)
                        | StateElement::InlineFormula(_)
                        | StateElement::Invariant(_) => {}
                    }
                }
            }
            ModelElement::Import(_)
            | ModelElement::Condition(_)
            | ModelElement::Invariant(_)
            | ModelElement::Variable(_)
            | ModelElement::Type(_)
            | ModelElement::Model(_)
            | ModelElement::StraySemicolon(_)
            | ModelElement::Enum(_)
            | ModelElement::Struct(_)
            | ModelElement::InlineFormula(_)
            | ModelElement::Address(_)
            | ModelElement::Clock(_) => {}
        }
    }
    out
}

fn push(f: &ast::FormulaDefine, state: Option<&str>, out: &mut Vec<ExternalObligation>) {
    out.push(ExternalObligation {
        dialect: f.dialect.as_ref().map(|d| d.string.clone()),
        loc: f.loc,
        state: state.map(str::to_owned),
    });
}

fn statement(stmt: &Statement, scope: Option<&str>, out: &mut Vec<ExternalObligation>) {
    match stmt {
        Statement::Formula { loc, dialect, .. } => out.push(ExternalObligation {
            dialect: dialect.as_ref().map(|d| d.string.clone()),
            loc: *loc,
            state: scope.map(str::to_owned),
        }),
        Statement::Block { statements, .. } => {
            for s in statements {
                statement(s, scope, out);
            }
        }
        Statement::If(_, _, then_, else_) => {
            statement(then_, scope, out);
            if let Some(e) = else_ {
                statement(e, scope, out);
            }
        }
        Statement::Loop(_, _, body, _) | Statement::Assembly { block: body, .. } => {
            statement(body, scope, out)
        }
        Statement::For(_, init, _, _, body) => {
            for s in [init, body].into_iter().flatten() {
                statement(s, scope, out);
            }
        }
        Statement::Match(_, _, arms) => {
            for arm in arms {
                statement(&arm.body, scope, out);
            }
        }
        Statement::Args(..)
        | Statement::Expression(..)
        | Statement::Variable(..)
        | Statement::Continue(_)
        | Statement::Break(_)
        | Statement::Return(..)
        | Statement::Error(_)
        | Statement::StraySemicolon(_)
        | Statement::InlineFormula(_) => {}
    }
}
