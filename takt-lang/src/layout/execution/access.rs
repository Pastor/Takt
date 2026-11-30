//! Доступы через разрешённые переменные и тела локальных функций.
#![deny(clippy::wildcard_enum_match_arm)]
use super::*;
use crate::semantic::{
    ConditionNode as C, ExpressionNode as E, FunctionDefinitionNode as F, StatementNode as S,
};

pub(super) fn collect(model: &ModelNode, env: &Environment, out: &mut Instance) {
    let mut scan = Scan {
        env,
        out,
        functions: BTreeSet::new(),
    };
    for block in &model.named_blocks {
        if let Some(s) = block.statement() {
            scan.statement(s);
        }
    }
    for state in model.states.values() {
        for block in state.named_blocks() {
            if let Some(s) = block.statement() {
                scan.statement(s);
            }
        }
        for reference in state.references() {
            scan.condition(&reference.cond);
        }
    }
}

struct Scan<'a> {
    env: &'a Environment,
    out: &'a mut Instance,
    functions: BTreeSet<usize>,
}
impl Scan<'_> {
    fn statement(&mut self, stmt: &S) {
        match stmt {
            S::Block(items) => {
                for s in items {
                    self.statement(s);
                }
            }
            S::Expression(e, _) => self.expression(e, false),
            S::If {
                cond, then_, else_, ..
            } => {
                self.expression(cond, false);
                self.statement(then_);
                if let Some(s) = else_ {
                    self.statement(s);
                }
            }
            S::Loop { cond, body, .. } => {
                if let Some(e) = cond {
                    self.expression(e, false);
                }
                self.statement(body);
            }
            S::For {
                init,
                cond,
                step,
                body,
                ..
            } => {
                if let Some(s) = init {
                    self.statement(s);
                }
                if let Some(e) = cond {
                    self.expression(e, false);
                }
                if let Some(e) = step {
                    self.expression(e, false);
                }
                self.statement(body);
            }
            S::Variable(_, _, init, _) | S::Return(init, _) => {
                if let Some(e) = init {
                    self.expression(e, false);
                }
            }
            S::Assembly { body, .. } => {
                self.out.unknown.insert("assembly".into());
                self.statement(body);
            }
            S::Match { expr, arms, .. } => {
                self.expression(expr, false);
                for arm in arms {
                    self.statement(&arm.body);
                }
            }
            S::Unresolved(_) => {
                self.out.unknown.insert("unresolved".into());
            }
            S::None | S::Continue(_) | S::Break(_) | S::Formula(_) | S::InlineFormula(_) => {}
        }
    }
    fn expression(&mut self, expr: &E, write: bool) {
        match expr {
            E::Assign(a, b) => {
                self.expression(a, true);
                self.expression(b, false);
            }
            E::Variable(v) => {
                if let Some(name) = variable(v, self.env) {
                    if write {
                        self.out.writes.insert(name);
                    } else {
                        self.out.reads.insert(name);
                    }
                }
            }
            E::ArraySubscript(a, b) => {
                self.expression(a, write);
                self.expression(b, false);
            }
            E::ArraySlice(a, _, _) | E::Parenthesis(a) | E::BitAccess(a, _) => {
                self.expression(a, write)
            }
            E::Function(f, args) => {
                self.function(f);
                for a in args {
                    self.expression(a, false);
                }
            }
            E::CodeBlock(e, s) => {
                self.expression(e, false);
                self.statement(s);
            }
            E::Condition(c) => self.condition(&c.borrow().value),
            E::Model(m) => {
                self.out
                    .observes
                    .insert(m.borrow().name.clone().unwrap_or_default());
            }
            E::Not(a) | E::BitwiseNot(a) | E::UnaryPlus(a) | E::Negate(a) | E::Cast(a, _) => {
                self.expression(a, false)
            }
            E::Power(a, b)
            | E::Multiply(a, b)
            | E::Divide(a, b)
            | E::Modulo(a, b)
            | E::Add(a, b)
            | E::Subtract(a, b)
            | E::ShiftLeft(a, b)
            | E::ShiftRight(a, b)
            | E::BitwiseAnd(a, b)
            | E::BitwiseXor(a, b)
            | E::BitwiseOr(a, b)
            | E::Less(a, b)
            | E::More(a, b)
            | E::LessEqual(a, b)
            | E::MoreEqual(a, b)
            | E::Equal(a, b)
            | E::NotEqual(a, b)
            | E::And(a, b)
            | E::Or(a, b) => {
                self.expression(a, false);
                self.expression(b, false);
            }
            E::ConditionalOperator(a, b, c) => {
                self.expression(a, false);
                self.expression(b, false);
                self.expression(c, false);
            }
            E::Array(items) | E::Initializer(items) => {
                for e in items {
                    self.expression(e, false);
                }
            }
            E::AnonPort(p) => {
                let name = format!("#{}:{}", p.addr, p.bit);
                if write {
                    self.out.writes.insert(name);
                } else {
                    self.out.reads.insert(name);
                }
                self.out.unknown.insert("address-alias".into());
            }
            E::Unresolved(_) | E::NamedFunctionBox(_, _) => {
                self.out.unknown.insert("unresolved".into());
            }
            E::None
            | E::Number(_)
            | E::Duration(_)
            | E::Rational(_, _)
            | E::String(_)
            | E::Type(_)
            | E::Address(_, _)
            | E::Bool(_)
            | E::List(_) => {}
        }
    }
    fn function(&mut self, function: &Rc<RefCell<F>>) {
        if !self.functions.insert(Rc::as_ptr(function) as usize) {
            return;
        }
        match &*function.borrow() {
            F::Local { body, .. } => self.statement(body),
            F::External { name, .. } => {
                self.out.unknown.insert(format!("extern:{name}"));
            }
            F::None | F::Unresolved(_) => {
                self.out.unknown.insert("unresolved".into());
            }
            F::Builtin(_, _, _) => {}
        }
    }
    fn condition(&mut self, cond: &C) {
        // Правая часть S(M) = State — имя состояния, в том числе сохранённое
        // как Unresolved AST. Это законный паттерн эталона, не неизвестный код.
        if let C::Equal(left, _) | C::NotEqual(left, _) = cond
            && let Some(model) = crate::semantic::condition::state_of::state_of_model(left)
        {
            self.out
                .observes
                .insert(model.borrow().name.clone().unwrap_or_default());
            return;
        }
        match cond {
            C::Variable(v, _) => {
                if let Some(name) = variable(v, self.env) {
                    self.out.reads.insert(name);
                }
            }
            C::Function(f, args, _) => {
                self.function(f);
                for arg in args {
                    self.condition(arg);
                }
            }
            C::Model(m, _) => {
                self.out
                    .observes
                    .insert(m.borrow().name.clone().unwrap_or_default());
            }
            C::ArraySubscript(a, b)
            | C::Add(a, b)
            | C::Subtract(a, b)
            | C::And(a, b)
            | C::Or(a, b)
            | C::Less(a, b)
            | C::More(a, b)
            | C::LessEqual(a, b)
            | C::MoreEqual(a, b)
            | C::Equal(a, b)
            | C::NotEqual(a, b) => {
                self.condition(a);
                self.condition(b);
            }
            C::Parenthesis(a) | C::Not(a) | C::BitAccess(a, _) | C::AfterExpr(a) => {
                self.condition(a)
            }
            C::AnonPort(p) => {
                self.out.reads.insert(format!("#{}:{}", p.addr, p.bit));
                self.out.unknown.insert("address-alias".into());
            }
            C::Unresolved(_) => {
                self.out.unknown.insert("unresolved".into());
            }
            C::None
            | C::Number(_)
            | C::Duration(_)
            | C::After(_)
            | C::AfterTicks(_)
            | C::Rational(_, _)
            | C::String(_)
            | C::Bool(_)
            | C::State(_, _)
            | C::EnumVariant(_, _, _) => {}
        }
    }
}
