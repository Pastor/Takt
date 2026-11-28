//! Один экземпляр-писатель на переменную окружения, любое число читателей.
//!
//! Анализ консервативный: все состояния и ветви исполняемых экземпляров могут
//! писать. Порядок композиции и взаимоисключение условий не отменяют правило.
use crate::diagnostics::lang::keys;
use crate::diagnostics::{Diagnostic, Location};
use crate::msg;
use crate::semantic::extend::Extend;
use crate::semantic::{
    ConditionNode, ExpressionNode, FunctionDefinitionNode, ModelNode, StateNode, StatementNode,
    VariableNode,
};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashSet};
use std::rc::Rc;

type Model = Rc<RefCell<ModelNode>>;
type Environment = BTreeMap<usize, String>;

#[derive(Default)]
struct Access {
    declaration: Location,
    writers: BTreeMap<String, Location>,
}

#[derive(Default)]
struct Analysis {
    variables: BTreeMap<(String, String), Access>,
    active: HashSet<usize>,
    instances: BTreeMap<String, Location>,
}

pub(super) fn check(root: &Model) -> Vec<Diagnostic> {
    let mut analysis = Analysis::default();
    analysis.model(root, "root".into(), &Environment::new(), Location::Implicit);
    analysis
        .variables
        .into_iter()
        .filter_map(|((_owner, name), access)| {
            if access.writers.len() < 2 {
                return None;
            }
            let writers = access
                .writers
                .keys()
                .cloned()
                .collect::<Vec<_>>()
                .join(", ");
            let mut d = Diagnostic::error(
                access.declaration,
                msg!(
                    keys::SE_133_MULTIPLE_WRITERS,
                    name = name,
                    writers = writers
                ),
            )
            .with_code("SE-133");
            for (writer, loc) in access.writers {
                d.notes.push(crate::diagnostics::Note {
                    loc,
                    message: msg!(keys::SE_133_WRITER, writer = writer),
                });
            }
            Some(d)
        })
        .collect()
}

impl Analysis {
    fn model(&mut self, model: &Model, path: String, parent: &Environment, site: Location) {
        let ptr = Rc::as_ptr(model) as usize;
        // Семантика отдельно отвергает циклические реализации. Защита нужна и для
        // дерева, собранного внешним потребителем вручную.
        if !self.active.insert(ptr) {
            return;
        }
        self.instances.insert(path.clone(), site);
        let mut environment = parent.clone();
        environment.insert(ptr, path.clone());
        let mut functions = HashSet::new();
        let node = model.borrow();
        for var in node.variables.values() {
            if let VariableNode::Simple { expr, .. } = var {
                self.expression(expr, &path, &environment, site, &mut functions);
            }
        }
        for block in &node.named_blocks {
            if let Some(stmt) = block.statement() {
                self.statement(stmt, &path, &environment, &mut functions);
            }
        }
        for (name, state) in &node.states {
            for block in state.named_blocks() {
                if let Some(stmt) = block.statement() {
                    self.statement(stmt, &path, &environment, &mut functions);
                }
            }
            for reference in state.references() {
                self.condition(&reference.cond, &path, &environment, &mut functions);
            }
            if let StateNode::Implement { implements, .. } = state {
                self.implementation(implements, &format!("{path}/{name}"), &environment);
            }
        }
        self.implementation(
            &node.implements,
            &format!("{path}/implements"),
            &environment,
        );
        self.active.remove(&ptr);
    }

    fn implementation(&mut self, implementation: &Extend, path: &str, environment: &Environment) {
        match implementation {
            Extend::Model(model, loc, _) => {
                let name = model.borrow().name.clone().unwrap_or_default();
                self.model(model, format!("{path}:{name}"), environment, *loc);
            }
            Extend::Parentless(inner) => self.implementation(inner, path, environment),
            Extend::Concatenation(items) | Extend::Parallel(items) => {
                for (index, item) in items.iter().enumerate() {
                    self.implementation(item, &format!("{path}[{index}]"), environment);
                }
            }
            Extend::None | Extend::Unresolved(_) => {}
        }
    }

    fn statement(
        &mut self,
        stmt: &StatementNode,
        writer: &str,
        environment: &Environment,
        functions: &mut HashSet<String>,
    ) {
        crate::semantic::walk::walk_stmt_exprs(stmt, &mut |expr| {
            self.visit(expr, writer, environment, stmt.loc(), functions);
        });
    }

    fn expression(
        &mut self,
        expr: &ExpressionNode,
        writer: &str,
        environment: &Environment,
        loc: Location,
        functions: &mut HashSet<String>,
    ) {
        let mut expr = expr.clone();
        crate::semantic::walk::walk_expr_mut(&mut expr, &mut |e| {
            self.visit(e, writer, environment, loc, functions)
        });
    }

    fn visit(
        &mut self,
        expr: &ExpressionNode,
        writer: &str,
        environment: &Environment,
        loc: Location,
        functions: &mut HashSet<String>,
    ) {
        match expr {
            ExpressionNode::Assign(left, _) => self.write(left, writer, environment, loc),
            ExpressionNode::Condition(condition) => {
                self.condition(&condition.borrow().value, writer, environment, functions);
            }
            ExpressionNode::Function(function, _) => {
                self.function(function, writer, environment, functions)
            }
            ExpressionNode::CodeBlock(_, body) => {
                self.statement(body, writer, environment, functions)
            }
            _ => {}
        }
    }

    fn function(
        &mut self,
        function: &Rc<RefCell<FunctionDefinitionNode>>,
        writer: &str,
        environment: &Environment,
        functions: &mut HashSet<String>,
    ) {
        if let FunctionDefinitionNode::Local {
            name,
            loc: declaration,
            body,
            ..
        } = &*function.borrow()
            && functions.insert(format!("{declaration:?}:{name}"))
        {
            // Тело функции принадлежит вызывающему экземпляру, даже когда
            // функция объявлена в общем лексическом окружении.
            self.statement(body, writer, environment, functions);
        }
    }

    fn write(
        &mut self,
        target: &ExpressionNode,
        writer: &str,
        environment: &Environment,
        loc: Location,
    ) {
        match target {
            ExpressionNode::Parenthesis(base)
            | ExpressionNode::BitAccess(base, _)
            | ExpressionNode::ArraySubscript(base, _)
            | ExpressionNode::ArraySlice(base, _, _) => self.write(base, writer, environment, loc),
            ExpressionNode::Variable(var) => {
                let var = var.borrow();
                if !matches!(
                    &*var,
                    VariableNode::Simple { .. } | VariableNode::Port { .. }
                ) {
                    return;
                }
                let Some(owner) = var.upper() else {
                    return;
                };
                let Some(declared) = owner.borrow().variables.get(var.name()).cloned() else {
                    return;
                };
                // Локальная переменная или параметр функции может совпадать именем
                // с переменной модели, но не является той же ячейкой.
                if declared.loc() != var.loc() {
                    return;
                }
                let Some(instance) = environment.get(&(Rc::as_ptr(&owner) as usize)) else {
                    return;
                };
                let access = self
                    .variables
                    .entry((instance.clone(), var.name().to_string()))
                    .or_default();
                access.declaration = var.loc();
                access
                    .writers
                    .entry(writer.into())
                    .or_insert(self.instances.get(writer).copied().unwrap_or(loc));
            }
            _ => {}
        }
    }

    fn condition(
        &mut self,
        cond: &ConditionNode,
        writer: &str,
        environment: &Environment,
        functions: &mut HashSet<String>,
    ) {
        match cond {
            ConditionNode::Function(function, args, _) => {
                self.function(function, writer, environment, functions);
                for arg in args {
                    self.condition(arg, writer, environment, functions);
                }
            }
            ConditionNode::ArraySubscript(a, b)
            | ConditionNode::Add(a, b)
            | ConditionNode::Subtract(a, b)
            | ConditionNode::And(a, b)
            | ConditionNode::Or(a, b)
            | ConditionNode::Less(a, b)
            | ConditionNode::More(a, b)
            | ConditionNode::LessEqual(a, b)
            | ConditionNode::MoreEqual(a, b)
            | ConditionNode::Equal(a, b)
            | ConditionNode::NotEqual(a, b) => {
                self.condition(a, writer, environment, functions);
                self.condition(b, writer, environment, functions);
            }
            ConditionNode::Parenthesis(a)
            | ConditionNode::Not(a)
            | ConditionNode::BitAccess(a, _)
            | ConditionNode::AfterExpr(a) => self.condition(a, writer, environment, functions),
            _ => {}
        }
    }
}
