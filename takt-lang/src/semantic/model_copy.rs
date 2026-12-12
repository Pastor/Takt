//! Копия модели и её семантическая идентичность.
//!
//! Диагностические позиции и имена подключений не меняют поведение модели.

use super::ModelNode;
use std::cell::RefCell;
use std::rc::Rc;

impl ModelNode {
    pub(crate) fn copy(
        &self,
        new_name: Option<String>,
        upper: Option<Rc<RefCell<ModelNode>>>,
    ) -> ModelNode {
        let name = if new_name.is_none() {
            self.name.clone()
        } else {
            new_name.clone()
        };
        ModelNode {
            name,
            loc: self.loc,
            upper: upper.map(|p| Rc::downgrade(&p)),
            models: self.models.clone(),
            library_imports: self.library_imports.clone(),
            named_blocks: self.named_blocks.clone(),
            functions: self.functions.clone(),
            variables: self.variables.clone(),
            // Параметры - свойство модели, а не имени, под которым она видна (тот же
            // довод, что у `origin` и `clock_hz` ниже).
            parameters: self.parameters.clone(),
            types: self.types.clone(),
            type_locs: self.type_locs.clone(),
            raw_type_defs: self.raw_type_defs.clone(),
            type_diagnostics: self.type_diagnostics.clone(),
            named_block_raw: self.named_block_raw.clone(),
            conditions: self.conditions.clone(),
            enums: self.enums.clone(),
            structs: self.structs.clone(),
            states: self.states.clone(),
            implements: self.implements.clone(),
            doc: self.doc.clone(),
            docs: self.docs.clone(),
            formulas: self.formulas.clone(),
            external_obligations: self.external_obligations.clone(),
            address_defs: self.address_defs.clone(),
            // Копия наследует происхождение: переименование модели её источник не
            // меняет.
            origin: self.origin,
            // ...и частоту тактирования: она свойство модели, а не имени, под которым
            // модель видна импортёру.
            clock_hz: self.clock_hz,
        }
    }
}

impl PartialEq for ModelNode {
    fn eq(&self, other: &Self) -> bool {
        // upper, loc, type_locs игнорируются: не являются частью идентичности модели
        self.name == other.name
            && self.models == other.models
            && self.named_blocks == other.named_blocks
            && self.functions == other.functions
            && self.variables == other.variables
            && self.types == other.types
            && self.conditions == other.conditions
            && self.enums == other.enums
            && self.states == other.states
            && self.implements == other.implements
            && self.formulas == other.formulas
    }
}

impl Eq for ModelNode {}
