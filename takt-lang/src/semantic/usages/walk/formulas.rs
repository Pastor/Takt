//! Обход LTL, Guard и блоков формул для сбора вхождений имён.

use super::{Namespace, Scopes, UsageTable, VALUE_SPACES, ast, reference, walk_condition};

/// Формула LTL/Guard: атом - использование переменной или имени состояния.
///
/// уже установила, что имя в формуле есть **использование** (иначе `SE-036` даёт ложное
/// предупреждение). Пропустив формулы, переименование оставило бы их со старым именем.
fn walk_ltl(expr: &ast::LtlExpr, scopes: &mut Scopes, table: &mut UsageTable) {
    match expr {
        ast::LtlExpr::Atom(name) => reference(
            name,
            &[Namespace::Value, Namespace::Condition, Namespace::State],
            scopes,
            table,
        ),
        ast::LtlExpr::Not(_, inner)
        | ast::LtlExpr::Next(_, inner)
        | ast::LtlExpr::Finally(_, inner)
        | ast::LtlExpr::Globally(_, inner)
        | ast::LtlExpr::Parenthesis(_, inner) => walk_ltl(inner, scopes, table),
        ast::LtlExpr::And(_, lhs, rhs)
        | ast::LtlExpr::Or(_, lhs, rhs)
        | ast::LtlExpr::Until(_, lhs, rhs)
        | ast::LtlExpr::Release(_, lhs, rhs)
        | ast::LtlExpr::Implies(_, lhs, rhs) => {
            walk_ltl(lhs, scopes, table);
            walk_ltl(rhs, scopes, table);
        }
        ast::LtlExpr::True(_) | ast::LtlExpr::False(_) => {}
    }
}

/// Встроенная формула `: [LTL] φ;` / `: [Guard] φ;`.
pub(super) fn walk_inline_formula(
    def: &ast::InlineFormulaDefine,
    scopes: &mut Scopes,
    table: &mut UsageTable,
) {
    match def {
        // `: условия;` и `: [Guard] условия;` - обычные условия перехода.
        ast::InlineFormulaDefine::Guard { conditions, .. } => {
            for cond in conditions {
                walk_condition(cond, scopes, table);
            }
        }
        ast::InlineFormulaDefine::Ltl { formulas, .. } => {
            for formula in formulas {
                walk_ltl(formula, scopes, table);
            }
        }
    }
}

/// Блок `formula { ... }`.
pub(super) fn walk_formula_block(
    block: &ast::FormulaBlock,
    scopes: &mut Scopes,
    table: &mut UsageTable,
) {
    for stmt in &block.statements {
        match stmt {
            ast::FormulaStatement::Expression(_, expr) => walk_formula_expr(expr, scopes, table),
            ast::FormulaStatement::Block(inner) => walk_formula_block(inner, scopes, table),
            ast::FormulaStatement::Function(f) => {
                for arg in &f.arguments {
                    walk_formula_expr(arg, scopes, table);
                }
            }
            ast::FormulaStatement::Error(loc) => table.push_unsupported(*loc),
        }
    }
}

/// Выражение внутри блока формулы.
fn walk_formula_expr(expr: &ast::FormulaExpression, scopes: &mut Scopes, table: &mut UsageTable) {
    match expr {
        ast::FormulaExpression::Variable(name) => reference(name, VALUE_SPACES, scopes, table),
        ast::FormulaExpression::Function(f) => {
            for arg in &f.arguments {
                walk_formula_expr(arg, scopes, table);
            }
        }
        ast::FormulaExpression::SuffixAccess(_, base, _) => walk_formula_expr(base, scopes, table),
        ast::FormulaExpression::Parenthesis(_, inner) => walk_formula_expr(inner, scopes, table),
        ast::FormulaExpression::Bool(_, _, _)
        | ast::FormulaExpression::Number(_, _, _)
        | ast::FormulaExpression::String(_, _) => {}
    }
}
