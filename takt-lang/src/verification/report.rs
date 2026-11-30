//! Версионированный машиночитаемый контракт; вердикты относятся только к названной абстракции.

use super::data_kripke::EDGE_LIMIT;
use super::ltl::Ltl;
use super::verify::{Counterexample, UnsupportedReason, Verdict};
use crate::semantic::ModelNode;
use crate::{PropertyResult, VerifyOutcome, VerifyScope};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// Состояние отдельного обязательства; пропуск не является доказательством.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// Доказано только в указанной абстракции.
    Proven,
    /// Найдено абстрактное лассо, не обязательно исполнимое прошивкой.
    Violated,
    /// Обязательство не запускалось.
    NotChecked,
    /// Вид свойства или атом вне поддержанного подмножества.
    Unsupported,
    /// Превышен инженерный потолок числа рёбер data-Kripke.
    BudgetExhausted,
}

/// Выбранная абстракция либо отсутствие запуска анализатора.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Abstraction {
    /// Только управляющие состояния и недетерминированные рёбра.
    ControlKripke,
    /// Управляющее состояние и оценка переменных формулы.
    DataKripke,
    /// Проверка не запускалась.
    None,
}

/// Границы интерпретации, сопровождающие каждый результат.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Boundary {
    /// Полный путь декларации модели от корня; пустой путь означает корень файла.
    pub model_path: Vec<String>,
    /// Область объявления состояния, если есть.
    pub state: Option<String>,
    /// Выбранная абстракция, в том числе при отказе её построения.
    pub abstraction: Abstraction,
    /// Имена атомов проверяемой формулы.
    pub atoms: Vec<String>,
    /// Стабильные коды ограничений интерпретации.
    pub limitations: Vec<String>,
    /// Потолок только data-Kripke; это не общий лимит времени или памяти.
    pub data_edge_limit: Option<u128>,
}

impl Boundary {
    /// Границы для проверки одной формулы на собственном графе модели.
    pub fn ltl(model: &ModelNode, formula: &Ltl) -> Self {
        let mut atoms = BTreeSet::new();
        crate::semantic::ltl_check::collect_atoms(formula, &mut atoms);
        let data = atoms.iter().any(|a| !model.states.contains_key(a));
        let mut limitations = vec![
            "guards_ignored",
            "nested_implementations_not_expanded",
            "local_model_graph_only",
            "not_firmware_verification",
            "counterexample_may_be_spurious",
            "terminal_states_stutter",
        ];
        if data {
            limitations.extend([
                "assignments_not_executed",
                "data_nondeterministic_each_step",
                "predicate_subset_only",
                "parameters_use_declaration_defaults",
            ]);
        }
        Self {
            model_path: Vec::new(),
            state: None,
            abstraction: if data {
                Abstraction::DataKripke
            } else {
                Abstraction::ControlKripke
            },
            atoms: atoms.into_iter().collect(),
            limitations: limitations.into_iter().map(str::to_owned).collect(),
            data_edge_limit: data.then_some(EDGE_LIMIT),
        }
    }

    /// Границы обязательства, которое встроенный анализатор не исполняет.
    pub(crate) fn unexecuted(path: &[String], state: Option<String>) -> Self {
        Self {
            model_path: path.to_vec(),
            state,
            abstraction: Abstraction::None,
            atoms: Vec::new(),
            limitations: vec!["not_executed_by_verify".into()],
            data_edge_limit: None,
        }
    }
}

/// Результат одного свойства, пригодный для JSON и будущего веб-интерфейса.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyReport {
    /// Диалект: `ltl`, `guard` или `external`.
    pub kind: String,
    /// Явная аннотация диалекта внешнего обязательства, если она есть.
    pub dialect: Option<String>,
    /// Проверенная формула либо описание внешнего обязательства.
    pub formula: String,
    /// Позиция в исходнике: file/start/end, либо `null` для синтетического свойства.
    pub source: Option<SourceRange>,
    /// Результат без двусмысленного логического флага успеха.
    pub status: Status,
    /// Стабильный код причины отказа либо `null`.
    pub reason: Option<String>,
    /// Имена неподдержанных атомов.
    pub unsupported_atoms: Vec<String>,
    /// Границы результата, включая выбор модели и абстракции.
    pub boundary: Boundary,
    /// Абстрактное лассо только при `violated`.
    pub counterexample: Option<Counterexample>,
}

/// Байтовый диапазон исходника; номера файлов принадлежат таблице файлов компиляции.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceRange {
    /// Номер файла таблицы компиляции.
    pub file: u32,
    /// Начальное смещение в байтах.
    pub start: u32,
    /// Конечное смещение в байтах.
    pub end: u32,
}

pub(crate) fn source(loc: crate::diagnostics::Location) -> Option<SourceRange> {
    match loc {
        crate::diagnostics::Location::Source(file, start, end) => {
            Some(SourceRange { file, start, end })
        }
        _ => None,
    }
}

impl PropertyReport {
    fn from_result(r: &PropertyResult) -> Self {
        let (status, reason, unsupported_atoms, counterexample) = match &r.verdict {
            Verdict::Holds => (Status::Proven, None, Vec::new(), None),
            Verdict::Violated(c) => (Status::Violated, None, Vec::new(), Some(c.clone())),
            Verdict::NoStartState => (
                Status::NotChecked,
                Some("no_start_state".into()),
                Vec::new(),
                None,
            ),
            Verdict::Unsupported { atoms, reason } => {
                let (status, code) = match reason {
                    UnsupportedReason::UnknownAtom => (Status::Unsupported, "unknown_atom"),
                    UnsupportedReason::PredicateOutsideSubset => {
                        (Status::Unsupported, "predicate_outside_subset")
                    }
                    UnsupportedReason::DomainNotEnumerable => {
                        (Status::Unsupported, "domain_not_enumerable")
                    }
                    UnsupportedReason::SizeOverLimit => {
                        (Status::BudgetExhausted, "data_edge_limit")
                    }
                    UnsupportedReason::InitialValueUnknown => {
                        (Status::NotChecked, "initial_value_unknown")
                    }
                };
                (status, Some(code.into()), atoms.clone(), None)
            }
        };
        Self {
            kind: "ltl".into(),
            dialect: None,
            formula: r.formula.to_string(),
            source: source(r.loc),
            status,
            reason,
            unsupported_atoms,
            boundary: r.boundary.clone(),
            counterexample,
        }
    }
}

/// Общий итог: даже пустая выборка не получает `proven`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Summary {
    /// Все запрошенные свойства доказаны в названных абстракциях.
    Proven,
    /// Есть нарушение; непроверенных свойств нет.
    Violated,
    /// Есть непроверенные свойства либо свойств нет.
    Incomplete,
}

/// Корневой JSON-контракт версии 1. Потребитель обязан проверять версию и итог.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerificationReport {
    /// Версия структуры и смысла полей.
    pub schema_version: u32,
    /// Явно выбранная область: `file`, `all` или `root_property`.
    pub scope: String,
    /// Общий итог только для запрошенной области.
    pub summary: Summary,
    /// Свойства с границами и индивидуальными статусами.
    pub properties: Vec<PropertyReport>,
    /// Полные пути исключённых поддеревьев импортов; они вне запрошенной области.
    pub excluded_models: Vec<String>,
}

impl VerifyOutcome {
    /// Снимок отчёта; старые `results` сохранены как API только для LTL.
    pub fn report(&self) -> VerificationReport {
        let mut properties: Vec<_> = self
            .results
            .iter()
            .map(PropertyReport::from_result)
            .collect();
        properties.extend(self.unchecked.iter().cloned());
        let summary = if properties.is_empty()
            || properties
                .iter()
                .any(|p| !matches!(p.status, Status::Proven | Status::Violated))
        {
            Summary::Incomplete
        } else if properties.iter().any(|p| p.status == Status::Violated) {
            Summary::Violated
        } else {
            Summary::Proven
        };
        VerificationReport {
            schema_version: 1,
            scope: if self.root_property {
                "root_property"
            } else {
                match self.scope {
                    VerifyScope::File => "file",
                    VerifyScope::All => "all",
                }
            }
            .into(),
            summary,
            properties,
            excluded_models: self.skipped.clone(),
        }
    }
}
