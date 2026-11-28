//! Check the storage carriers before lowering arrows to ordinary assignments.
use super::*;

fn carrier(e: &ExpressionNode) -> Option<&Rc<RefCell<VariableNode>>> {
    match e {
        ExpressionNode::Variable(var) => Some(var),
        ExpressionNode::Parenthesis(inner)
        | ExpressionNode::BitAccess(inner, _)
        | ExpressionNode::ArraySubscript(inner, _)
        | ExpressionNode::ArraySlice(inner, _, _) => carrier(inner),
        _ => None,
    }
}

fn require_port(expr: &ExpressionNode, loc: Location) -> Result<(), Diagnostic> {
    if carrier(expr).is_some_and(|var| matches!(*var.borrow(), VariableNode::Port { .. })) {
        Ok(())
    } else {
        Err(
            Diagnostic::error(loc, msg!(keys::SE_134_PORT_OPERATOR_PORT_REQUIRED))
                .with_code("SE-134"),
        )
    }
}

pub(super) fn write(
    port: ast::Expression,
    value: ast::Expression,
    params: Vec<(String, TypeNode)>,
    model: Rc<RefCell<ModelNode>>,
) -> Result<ExpressionNode, Diagnostic> {
    let loc = port.loc();
    let port = construct_expression(port, params.clone(), model.clone())?;
    require_port(&port, loc)?;
    let value = construct_expression(value, params, model)?;
    // Existing assignment judges retain direction, type, place and writer policy.
    Ok(ExpressionNode::Assign(Box::new(port), Box::new(value)))
}

pub(super) fn read(
    port: ast::Expression,
    target: ast::Expression,
    params: Vec<(String, TypeNode)>,
    model: Rc<RefCell<ModelNode>>,
) -> Result<ExpressionNode, Diagnostic> {
    let port_loc = port.loc();
    let target_loc = target.loc();
    let port = construct_expression(port, params.clone(), model.clone())?;
    require_port(&port, port_loc)?;
    let target = construct_expression(target, params, model)?;
    if !carrier(&target).is_some_and(|var| matches!(*var.borrow(), VariableNode::Simple { .. })) {
        return Err(
            Diagnostic::error(target_loc, msg!(keys::SE_135_PORT_READ_VARIABLE_REQUIRED))
                .with_code("SE-135"),
        );
    }
    Ok(ExpressionNode::Assign(Box::new(target), Box::new(port)))
}
