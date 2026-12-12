//! Разрешение полей по типу базы и идентичности её объявления.
use super::*;

fn target_document(doc: &Document, target: &Target, files: &Files<'_>) -> Option<Document> {
    if target.path == doc.path {
        Document::new(&doc.path, &doc.text)
    } else {
        Document::new(&target.path, &files.read(&target.path)?)
    }
}

pub(super) fn expression_type(
    doc: &Document,
    expr: &ast::Expression,
    files: &Files<'_>,
    seen: &mut BTreeSet<(String, usize)>,
) -> Option<(Document, ast::Type)> {
    match expr {
        ast::Expression::Variable(id) => {
            let (start, _) = name_range(id.loc)?;
            let target = resolve(doc, start as usize, files, seen)?;
            let owner = target_document(doc, &target, files)?;
            if let Some((_, ty)) = owner
                .table
                .navigation_types
                .iter()
                .find(|(id, _)| id.start as usize == target.start)
            {
                let ty = ty.clone();
                Some((owner, ty))
            } else {
                let (_, expr) = owner
                    .table
                    .navigation_initializers
                    .iter()
                    .find(|(id, _)| id.start as usize == target.start)?;
                expression_type(&owner, expr, files, seen)
            }
        }
        ast::Expression::Parenthesis(_, inner) => expression_type(doc, inner, files, seen),
        ast::Expression::ArraySubscript(_, base, _) => {
            let (owner, ty) = expression_type(doc, base, files, seen)?;
            if let ast::Type::Array { element_type, .. }
            | ast::Type::ArraySized { element_type, .. } = ty
            {
                Some((owner, *element_type))
            } else {
                None
            }
        }
        ast::Expression::BitAccess(_, base, ast::Member::Identifier(member)) => {
            let (owner, ty) = expression_type(doc, base, files, seen)?;
            let (target, ty) = field_target(&owner, &ty, &member.name, files, seen)?;
            Some((target_document(&owner, &target, files)?, ty))
        }
        ast::Expression::Cast(_, _, ty) => Some((Document::new(&doc.path, &doc.text)?, ty.clone())),
        _ => None,
    }
}

pub(super) fn field_target(
    doc: &Document,
    ty: &ast::Type,
    member: &str,
    files: &Files<'_>,
    seen: &mut BTreeSet<(String, usize)>,
) -> Option<(Target, ast::Type)> {
    let ast::Type::Alias(id) = ty else {
        return None;
    };
    let (start, _) = name_range(id.loc)?;
    let target = resolve(doc, start as usize, files, seen)?;
    let owner = target_document(doc, &target, files)?;
    fn find<'a>(
        model: &'a ast::Model,
        start: usize,
        member: &str,
    ) -> Option<Result<&'a ast::StructField, &'a ast::Type>> {
        for element in &model.elements {
            match element {
                ast::ModelElement::Struct(s)
                    if s.name
                        .as_ref()
                        .and_then(|n| name_range(n.loc))
                        .is_some_and(|(s, _)| s as usize == start) =>
                {
                    return s.fields.iter().find(|f| f.name.name == member).map(Ok);
                }
                ast::ModelElement::Type(t)
                    if name_range(t.name.loc).is_some_and(|(s, _)| s as usize == start) =>
                {
                    return Some(Err(&t.ty));
                }
                ast::ModelElement::Model(m) => {
                    if let Some(found) = find(m, start, member) {
                        return Some(found);
                    }
                }
                _ => {}
            }
        }
        None
    }
    match find(&owner.ast, target.start, member)? {
        Ok(field) => {
            let (s, e) = name_range(field.name.loc)?;
            Some((owner.target(s, e), field.ty.clone()))
        }
        Err(ty) => field_target(&owner, ty, member, files, seen),
    }
}
