//! Port writes share their spelling with the already valid comparison `x < -y`.
//!
//! Keep the lexer and value grammar intact. Only a statement's unparenthesized
//! left spine may become a write. Remove the unary minus at the exact contiguous
//! `<-` source offset, then retain all arithmetic, comparison, logical and ternary
//! tails as the write's value. Parentheses are a boundary: comparisons inside them
//! remain comparisons. Iterative walks also handle input beyond the AST depth cap.
use super::ast::Expression as E;
use super::lex_error::LexicalError;
use crate::diagnostics::Location;

fn end(e: &E) -> usize {
    match e.loc() { Location::Source(_, _, b) => b as usize, _ => 0 }
}

/// Child on the unparenthesized left spine (operators, not postfixes or calls).
macro_rules! left { ($e:expr) => {     match $e {
        E::Power(_, l, _) | E::Multiply(_, l, _) | E::Divide(_, l, _)
        | E::Modulo(_, l, _) | E::Add(_, l, _) | E::Subtract(_, l, _)
        | E::ShiftLeft(_, l, _) | E::ShiftRight(_, l, _) | E::BitwiseAnd(_, l, _)
        | E::BitwiseXor(_, l, _) | E::BitwiseOr(_, l, _) | E::Cast(_, l, _)
        | E::Less(_, l, _) | E::More(_, l, _) | E::LessEqual(_, l, _)
        | E::MoreEqual(_, l, _) | E::Equal(_, l, _) | E::NotEqual(_, l, _)
        | E::And(_, l, _) | E::Or(_, l, _) | E::ConditionalOperator(_, l, _, _) => Some(l),
        _ => None,
    } }; }

fn minus_offset(e: &E, source: &str, lhs_end: usize) -> Option<u32> {
    let mut node = e;
    loop {
        if let E::Negate(Location::Source(_, minus, _), _) = node {
            let pos = *minus as usize;
            return (pos > 0 && source.get(pos - 1..pos + 1) == Some("<-")
                && source.get(lhs_end..pos - 1).is_some_and(|gap| gap.trim().is_empty()))
                .then_some(*minus);
        }
        match left!(node) { Some(next) => node = next, None => return None }
    }
}

fn arrows(e: &E, source: &str) -> (Option<u32>, usize) {
    let (mut found, mut count) = (None, 0);
    let mut node = e;
    loop {
        if let E::Less(_, lhs, rhs) = node {
            if let Some(offset) = minus_offset(rhs, source, end(lhs)) {
                found = Some(offset);
                count += 1;
            }
        }
        match left!(node) { Some(next) => node = next, None => return (found, count) }
    }
}

fn remove_minus(e: &mut E) -> u32 {
    let mut node = e;
    loop {
        if let E::Negate(loc, inner) = node {
            let value = std::mem::replace(inner, Box::new(E::Bool(*loc, false)));
            let start = match value.loc() { Location::Source(_, start, _) => start, _ => 0 };
            *node = *value;
            return start;
        }
        // Called only after minus_offset found this same spine.
        node = left!(node).expect("port write unary minus");
    }
}

fn repair_ranges(e: &mut E, start: u32) {
    let mut node = e;
    loop {
        match node {
            E::Power(loc, _, _) | E::Multiply(loc, _, _) | E::Divide(loc, _, _)
            | E::Modulo(loc, _, _) | E::Add(loc, _, _) | E::Subtract(loc, _, _)
            | E::ShiftLeft(loc, _, _) | E::ShiftRight(loc, _, _) | E::BitwiseAnd(loc, _, _)
            | E::BitwiseXor(loc, _, _) | E::BitwiseOr(loc, _, _) | E::Cast(loc, _, _)
            | E::Less(loc, _, _) | E::More(loc, _, _) | E::LessEqual(loc, _, _)
            | E::MoreEqual(loc, _, _) | E::Equal(loc, _, _) | E::NotEqual(loc, _, _)
            | E::And(loc, _, _) | E::Or(loc, _, _) | E::ConditionalOperator(loc, _, _, _) => {
                if let Location::Source(_, a, _) = loc { if *a < start { *a = start; } }
            }
            _ => return,
        }
        match left!(node) { Some(next) => node = next, None => return }
    }
}

pub(crate) fn port_write_statement(source: &str, mut expr: E) -> Result<E, LexicalError> {
    let loc = expr.loc();
    let (offset, count) = arrows(&expr, source);
    if count > 1 { return Err(LexicalError::PortOperatorChain(loc)); }
    let Some(offset) = offset else { return Ok(expr) };
    let mut node = &mut expr;
    let (target, start) = loop {
        if let E::Less(loc, lhs, rhs) = node {
            if minus_offset(rhs, source, end(lhs)) == Some(offset) {
                let start = remove_minus(rhs);
                repair_ranges(rhs, start);
                let target = std::mem::replace(lhs, Box::new(E::Bool(*loc, false)));
                let value = std::mem::replace(rhs, Box::new(E::Bool(*loc, false)));
                *node = *value;
                break (*target, start);
            }
        }
        node = left!(node).expect("port write comparison spine");
    };
    repair_ranges(&mut expr, start);
    Ok(E::PortWrite(loc, Box::new(target), Box::new(expr)))
}
