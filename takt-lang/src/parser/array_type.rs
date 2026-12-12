use super::ast;
/// Сохраняет прежний АСД литерального размера, не усекая ошибочные числа.
pub(crate) fn array_type(
    loc: crate::diagnostics::Location,
    ty: ast::Type,
    count: ast::Expression,
) -> ast::Type {
    if let ast::Expression::Number(_, n) = count
        && let Ok(element_count) = u16::try_from(n)
    {
        return ast::Type::Array {
            loc,
            element_count,
            element_type: Box::new(ty),
        };
    }
    ast::Type::ArraySized {
        loc,
        element_count: Box::new(count),
        element_type: Box::new(ty),
    }
}
