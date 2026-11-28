//! Port writes share their spelling with the already valid comparison `x < -y`.
//!
//! The shared value grammar reads <- as comparison with an implicit unary minus.
//! Only a statement's unparenthesized
//! left spine may become a write. Remove the unary minus at the exact contiguous
//! `<-` source offset, then retain all arithmetic, comparison, logical and ternary
//! tails as the write's value. Parentheses are a boundary: comparisons inside them
//! remain comparisons. Iterative walks also handle input beyond the AST depth cap.
use super::ast::Expression as E;
use super::lex_error::LexicalError;
use crate::diagnostics::Location;

fn end(e: &E) -> usize {
    match e.loc() {
        Location::Source(_, _, b) => b as usize,
        _ => 0,
    }
}

/// Child on the unparenthesized left spine (operators, not postfixes or calls).
macro_rules! left {
    ($e:expr) => {
        match $e {
            E::Power(_, l, _)
            | E::Multiply(_, l, _)
            | E::Divide(_, l, _)
            | E::Modulo(_, l, _)
            | E::Add(_, l, _)
            | E::Subtract(_, l, _)
            | E::ShiftLeft(_, l, _)
            | E::ShiftRight(_, l, _)
            | E::BitwiseAnd(_, l, _)
            | E::BitwiseXor(_, l, _)
            | E::BitwiseOr(_, l, _)
            | E::Cast(_, l, _)
            | E::Less(_, l, _)
            | E::More(_, l, _)
            | E::LessEqual(_, l, _)
            | E::MoreEqual(_, l, _)
            | E::Equal(_, l, _)
            | E::NotEqual(_, l, _)
            | E::And(_, l, _)
            | E::Or(_, l, _)
            | E::ConditionalOperator(_, l, _, _) => Some(l),
            _ => None,
        }
    };
}

fn minus_offset(e: &E, source: &str, lhs_end: usize) -> Option<u32> {
    let mut node = e;
    loop {
        if let E::ArrowNegate(Location::Source(_, minus, _), _, _) = node {
            let pos = *minus as usize;
            return (pos > 0 && source.get(pos - 1..pos + 1) == Some("<-") && pos > lhs_end)
                .then_some(*minus);
        }
        node = left!(node)?;
    }
}

fn arrows(e: &E, source: &str) -> (Option<u32>, usize) {
    let (mut found, mut count) = (None, 0);
    let mut node = e;
    loop {
        if let E::Less(_, lhs, rhs) = node
            && let Some(offset) = minus_offset(rhs, source, end(lhs))
        {
            found = Some(offset);
            count += 1;
        }
        match left!(node) {
            Some(next) => node = next,
            None => return (found, count),
        }
    }
}

fn remove_minus(e: &mut E) -> u32 {
    let mut node = e;
    loop {
        if let E::ArrowNegate(loc, inner, _) = node {
            let value = std::mem::replace(inner, Box::new(E::Bool(*loc, false)));
            let start = match value.loc() {
                Location::Source(_, start, _) => start,
                _ => 0,
            };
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
            E::Power(loc, _, _)
            | E::Multiply(loc, _, _)
            | E::Divide(loc, _, _)
            | E::Modulo(loc, _, _)
            | E::Add(loc, _, _)
            | E::Subtract(loc, _, _)
            | E::ShiftLeft(loc, _, _)
            | E::ShiftRight(loc, _, _)
            | E::BitwiseAnd(loc, _, _)
            | E::BitwiseXor(loc, _, _)
            | E::BitwiseOr(loc, _, _)
            | E::Cast(loc, _, _)
            | E::Less(loc, _, _)
            | E::More(loc, _, _)
            | E::LessEqual(loc, _, _)
            | E::MoreEqual(loc, _, _)
            | E::Equal(loc, _, _)
            | E::NotEqual(loc, _, _)
            | E::And(loc, _, _)
            | E::Or(loc, _, _)
            | E::ConditionalOperator(loc, _, _, _) => {
                if let Location::Source(_, a, _) = loc
                    && *a < start
                {
                    *a = start;
                }
            }
            _ => return,
        }
        match left!(node) {
            Some(next) => node = next,
            None => return,
        }
    }
}

pub(crate) fn port_write_statement(source: &str, mut expr: E) -> Result<E, LexicalError> {
    let loc = expr.loc();
    let (offset, count) = arrows(&expr, source);
    if count > 1 {
        return Err(LexicalError::PortOperatorChain(loc));
    }
    let Some(offset) = offset else {
        return Ok(expr);
    };
    let mut node = &mut expr;
    let (target, start) = loop {
        if let E::Less(loc, lhs, rhs) = node
            && minus_offset(rhs, source, end(lhs)) == Some(offset)
        {
            let start = remove_minus(rhs);
            repair_ranges(rhs, start);
            let target = std::mem::replace(lhs, Box::new(E::Bool(*loc, false)));
            let value = std::mem::replace(rhs, Box::new(E::Bool(*loc, false)));
            *node = *value;
            break (*target, start);
        }
        node = left!(node).expect("port write comparison spine");
    };
    repair_ranges(&mut expr, start);
    Ok(super::ast::Expression::PortWrite(
        loc,
        Box::new(target),
        Box::new(expr),
    ))
}

/// The implicit unary minus belongs to the arrow token, not to the following
/// operand: comments and whitespace between them must not shift its source range.
pub(crate) fn set_arrow_minus(mut expr: E, file: u64, minus: usize, source: &str) -> E {
    let mut node = &mut expr;
    loop {
        if let E::Negate(loc, inner) = node {
            let end = match *loc {
                Location::Source(_, _, end) => end as usize,
                _ => minus + 1,
            };
            let value = std::mem::replace(inner, Box::new(E::Bool(*loc, false)));
            let adjacent = source
                .as_bytes()
                .get(minus + 1)
                .is_some_and(u8::is_ascii_digit);
            *node = super::ast::Expression::ArrowNegate(
                Location::source(file, minus, end),
                value,
                adjacent,
            );
            return expr;
        }
        node = left!(node).expect("implicit port arrow minus");
    }
}

pub(crate) fn has_arrow_minus(expr: &E) -> bool {
    let mut node = expr;
    loop {
        if matches!(node, E::ArrowNegate(..)) {
            return true;
        }
        match left!(node) {
            Some(next) => node = next,
            None => return false,
        }
    }
}

/// Restore the exact former signed-literal node in value contexts. Port writes
/// remove this marker before lowering; their positive u64 maximum stays positive.
pub(crate) fn arrow_minus_value(
    loc: Location,
    value: E,
    adjacent: bool,
) -> Result<E, LexicalError> {
    if adjacent {
        match value {
            E::Number(_, n) => {
                let n = -n;
                if n < super::literal_range::LITERAL_MIN {
                    return Err(LexicalError::NumberOutOfRange(loc, n.to_string()));
                }
                return Ok(E::Number(loc, n));
            }
            E::Rational(_, text, negative) => return Ok(E::Rational(loc, text, !negative)),
            E::Duration(_, _, text) => {
                return Err(LexicalError::InvalidTimeLiteral(loc, format!("-{text}")));
            }
            _ => {}
        }
    }
    Ok(E::Negate(loc, Box::new(value)))
}

/// Conditions have no unary `-` operator: formerly only a signed literal could
/// follow `<-`. Retain that grammar and the priority of its arithmetic tail.
pub(crate) fn condition_arrow_minus(
    mut value: super::ast::Condition,
    file: u64,
    minus: usize,
    source: &str,
) -> Result<super::ast::Condition, LexicalError> {
    use super::ast::Condition as C;
    let mut node = &mut value;
    while let C::Add(_, lhs, _) | C::Subtract(_, lhs, _) = node {
        node = lhs;
    }
    let loc = node.loc();
    let end = match loc {
        Location::Source(_, _, end) => end as usize,
        _ => minus + 1,
    };
    let loc = Location::source(file, minus, end);
    if !source
        .as_bytes()
        .get(minus + 1)
        .is_some_and(u8::is_ascii_digit)
    {
        return Err(LexicalError::UnrecognisedToken(loc, "-".to_owned()));
    }
    match node {
        C::Number(at, n) => {
            *n = -*n;
            if *n < super::literal_range::LITERAL_MIN {
                return Err(LexicalError::NumberOutOfRange(loc, n.to_string()));
            }
            *at = loc;
        }
        C::Rational(at, _, negative) => {
            *negative = !*negative;
            *at = loc;
        }
        C::Duration(_, _, text) => {
            return Err(LexicalError::InvalidTimeLiteral(loc, format!("-{text}")));
        }
        _ => unreachable!("condition arrow literal grammar"),
    }
    Ok(value)
}
