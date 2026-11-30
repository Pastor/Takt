//! Публичный обход проверяемых моделей и формул.

use crate::diagnostics::Diagnostic;
use crate::{diagnostics, parse, parser, semantic, verification};

/// Проверяет LTL-свойство модели методом model checking.
///
/// Это сокращённый API без границ; для полного результата используйте [`PropertyResult::check`].
///
/// Атом формулы - **имя состояния** FSM (абстракция управляющего графа) **или**
/// предикат над данными (`cond`/булев `var`,: вершина - пара `(состояние, оценка
/// отслеживаемых переменных)`). Проверяемы свойства управления (`F Done`, `G(Fault -> F
/// Idle)`) и над данными (`cond Safe = temp <= 100;` затем `G Safe`). Атом, который не
/// имя состояния и не отслеживаемый предикат, даёт [`super::verify::Verdict::Unsupported`] - не
/// молчаливое "ложно".
///
/// Условия переходов абстрагированы (любой `ref` - возможный переход), а ход данных
/// полностью недетерминирован. Вердикт относится к локальному графу, а
/// [`super::verify::Verdict::Violated`] может оказаться абстрактным (недостижимым по данным).
///
/// # Пример
///
/// ```
/// use takt_lang::parse;
/// use takt_lang::semantic::tree::construct_model;
/// use takt_lang::verification::ltl::Ltl;
/// use takt_lang::verification::verify::Verdict;
/// use std::rc::Rc;
///
/// let (ast, _) = parse("start Idle { ref Fault; } state Fault { ref Fault; }", 0).unwrap();
/// let model = construct_model(&ast, None, &[]).unwrap();
///
/// // G(Fault -> F Idle): "после сбоя система обязана вернуться в Idle".
/// let phi = Ltl::Globally(Rc::new(Ltl::Implies(
///     Rc::new(Ltl::Atom("Fault".to_string())),
///     Rc::new(Ltl::Finally(Rc::new(Ltl::Atom("Idle".to_string())))),
/// )));
/// // Нарушено: из Fault нет пути назад - автомат залипает в нём навсегда.
/// assert!(matches!(takt_lang::verify_model(model, &phi), Verdict::Violated(_)));
/// ```
pub fn verify_model(
    model: std::rc::Rc<std::cell::RefCell<semantic::ModelNode>>,
    phi: &verification::ltl::Ltl,
) -> verification::verify::Verdict {
    verification::verify::verify_model(&model.borrow(), phi)
}

/// результат проверки одной LTL-формулы модели.
#[derive(Debug, Clone)]
pub struct PropertyResult {
    /// Имя модели, в которой объявлена формула (пустое - анонимный корень).
    pub model: String,
    /// Проверенная формула.
    pub formula: verification::ltl::Ltl,
    /// Позиция объявления формулы в исходном тексте.
    pub loc: diagnostics::Location,
    /// Вердикт проверки.
    pub verdict: verification::verify::Verdict,
    /// Дамп конвейера для отладки (Крипке, автомат `¬φ`, произведение).
    ///
    /// Заполняется только при `trace = true` в [`verify_all_scoped`]: дамп стоит памяти
    /// и обычному потребителю не нужен.
    pub trace: Option<String>,
    /// Границы интерпретации этого вердикта.
    pub boundary: super::report::Boundary,
}

impl PropertyResult {
    /// Проверяет одну формулу на корне и сохраняет границы интерпретации.
    ///
    /// Позиция синтетическая; обход объявлений заполняет её по исходнику.
    pub fn check(
        model: &semantic::ModelNode,
        formula: &verification::ltl::Ltl,
        trace: bool,
    ) -> Self {
        let (verdict, dump) = if trace {
            let (v, t) = verification::verify::verify_model_traced(model, formula);
            (v, Some(t))
        } else {
            (verification::verify::verify_model(model, formula), None)
        };
        Self {
            model: model.name().into(),
            formula: formula.clone(),
            loc: diagnostics::Location::Implicit,
            verdict,
            trace: dump,
            boundary: super::report::Boundary::ltl(model, formula),
        }
    }
}

/// область проверки - какие модели дерева проверяются.
///
/// Дерево модели содержит и **импортированные** модели: проход 0 кладёт их в тот же
/// [`ModelNode::models`](semantic::ModelNode::models), что и локальные вложенные. Без
/// области нарушенное свойство чужой библиотеки давало ненулевой код возврата тому, кто
/// её лишь импортировал.
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub enum VerifyScope {
    /// Только модели проверяемого файла (умолчание): поддеревья импортов отсекаются
    /// целиком.
    #[default]
    File,
    /// Все модели дерева, включая импортированные (поведение ).
    All,
}

/// итог проверки - вердикты плюс то, что **не** проверялось.
///
/// Пропущенное перечисляется, а не замалчивается: молчаливое сужение области - ровно
/// тот класс дефекта, который закрывала.
#[derive(Debug, Clone, Default)]
pub struct VerifyOutcome {
    /// Вердикты LTL; для полного итога используйте `report()`.
    pub results: Vec<PropertyResult>,
    /// Имена моделей, пропущенных из-за области (пусто при [`VerifyScope::All`]).
    pub skipped: Vec<String>,
    /// Обязательства, которые verify не запускал.
    pub unchecked: Vec<super::report::PropertyReport>,
    /// Выбранная область обхода.
    pub scope: VerifyScope,
    /// Проверяется только свойство CLI на корневой модели.
    pub root_property: bool,
}

/// проверяет LTL-формулы модели и её вложенных моделей.
///
/// Формулы вложенной модели говорят о состояниях **своей** модели, поэтому каждая
/// проверяется против графа той модели, где объявлена, - а не против корневой.
///
/// Область - [`VerifyScope::File`]: импортированные модели **не** проверяются. Их имена
/// доступны через [`verify_all_scoped`]; здесь они отбрасываются ради краткой
/// сигнатуры.
///
/// Порядок результатов детерминирован: модели обходятся `BTreeMap`.
pub fn verify_all(
    model: std::rc::Rc<std::cell::RefCell<semantic::ModelNode>>,
) -> Vec<PropertyResult> {
    verify_all_scoped(model, false, VerifyScope::default()).results
}

/// То же, что [`verify_all`], но с явной областью и трассой.
///
/// При `trace = true` заполняет [`PropertyResult::trace`] дампом конвейера (`taktc
/// verify --trace`).
pub fn verify_all_scoped(
    model: std::rc::Rc<std::cell::RefCell<semantic::ModelNode>>,
    trace: bool,
    scope: VerifyScope,
) -> VerifyOutcome {
    let mut out = VerifyOutcome {
        scope,
        ..VerifyOutcome::default()
    };
    verify_all_inner(&model, trace, scope, &[], &mut out);
    out
}

fn verify_all_inner(
    model: &std::rc::Rc<std::cell::RefCell<semantic::ModelNode>>,
    trace: bool,
    scope: VerifyScope,
    path: &[String],
    out: &mut VerifyOutcome,
) {
    let borrowed = model.borrow();
    let name = borrowed.name().to_string();
    for site in semantic::ltl_check::model_ltl_formulas(&borrowed) {
        let loc = site.loc;
        let state = site.state.clone();
        let formula = scoped_formula(site);
        let mut result = PropertyResult::check(&borrowed, &formula, trace);
        result.model = name.clone();
        result.loc = loc;
        result.boundary.model_path = path.to_vec();
        result.boundary.state = state;
        out.results.push(result);
    }
    use super::report::{Boundary, PropertyReport, Status, source};
    for obligation in &borrowed.external_obligations {
        out.unchecked.push(PropertyReport {
            kind: "external".into(),
            dialect: obligation.dialect.clone(),
            formula: format!(
                "formula {}",
                obligation.dialect.as_deref().unwrap_or("(unspecified)")
            ),
            source: source(obligation.loc),
            status: Status::NotChecked,
            reason: Some("external_analyzer_not_run".into()),
            unsupported_atoms: Vec::new(),
            boundary: Boundary::unexecuted(path, obligation.state.clone()),
            counterexample: None,
        });
    }
    for site in semantic::formula::sites::model_formula_sites(&borrowed) {
        if let semantic::formula::sites::FormulaLeaf::Guard(_) = site.formula {
            out.unchecked.push(PropertyReport {
                kind: "guard".into(),
                dialect: None,
                formula: "runtime guard".into(),
                source: source(site.loc),
                status: Status::NotChecked,
                reason: Some("runtime_guard_not_model_checked".into()),
                unsupported_atoms: Vec::new(),
                boundary: Boundary::unexecuted(path, site.state),
                counterexample: None,
            });
        }
    }
    // Имя берётся ключом словаря, а не полем узла: корень импортированного файла
    // анонимен (`name: None`), и `name()` дал бы пустую строку - пропуск перечислялся
    // бы без имени. Ключ же и есть то имя, под которым модель видна импортёру (`import
    // "badlib.takt";` -> `Badlib`).
    let nested: Vec<_> = borrowed
        .models
        .iter()
        .map(|(key, m)| (key.clone(), std::rc::Rc::clone(m)))
        .collect();
    drop(borrowed);
    for (key, m) in nested {
        // У импортированного узла поддерево отсекается целиком. Проверять `origin`
        // каждого узла по отдельности мало: вложенные модели чужого файла локальны для
        // него и несут `Local` - обход зашёл бы внутрь и проверил их формулы, то есть
        // область бы не работала.
        let mut nested_path = path.to_vec();
        nested_path.push(key.clone());
        if scope == VerifyScope::File && m.borrow().origin == semantic::ModelOrigin::Imported {
            out.skipped.push(nested_path.join("::"));
            continue;
        }
        verify_all_inner(&m, trace, scope, &nested_path, out);
    }
}

/// LTL-формулы, объявленные непосредственно в модели, с позициями и областями
/// ([`LtlSite`](semantic::ltl_check::LtlSite)).
///
/// Формулы отдаются **авторскими**, без десахаризации области: развернуть формулу
/// состояния в `G (Состояние -> φ)` - дело верификатора ([`scoped_formula`]). Вложенные
/// модели не обходятся - их формулы проверяются против своего графа (см.
pub fn model_ltl_formulas(
    model: std::rc::Rc<std::cell::RefCell<semantic::ModelNode>>,
) -> Vec<semantic::ltl_check::LtlSite> {
    semantic::ltl_check::model_ltl_formulas(&model.borrow())
}

/// раскрывает **область** формулы.
///
/// Формула, объявленная в теле состояния `S`, - сокращение для `G (S -> φ)`: "всякий
/// раз, когда автомат в `S`, дальше держится φ". (вариант "б" открытого вопроса 1
/// карточки фичи).
///
/// Без этого `state Fault { : [LTL] F Idle; }` проверялась бы от **стартового**
/// состояния - то есть отвечала бы на вопрос, которого автор не задавал ("достижим ли
/// Idle от старта"), и на модели со стартом `Idle` держалась бы тривиально, даже если
/// из `Fault` возврата нет вовсе.
///
/// Формула уровня модели областью не связана и возвращается как есть.
fn scoped_formula(site: semantic::ltl_check::LtlSite) -> verification::ltl::Ltl {
    use verification::ltl::Ltl;
    match site.state {
        None => site.formula,
        Some(state) => Ltl::Globally(std::rc::Rc::new(Ltl::Implies(
            std::rc::Rc::new(Ltl::Atom(state)),
            std::rc::Rc::new(site.formula),
        ))),
    }
}

/// разбирает LTL-формулу из строки (для `taktc verify --property`).
///
/// Строка разбирается **грамматикой языка** - как тело `: [LTL] φ;`, поэтому синтаксис
/// свойства в командной строке и в `.takt`-файле совпадает буква в букву, а имена
/// состояний могут быть любой длины.
///
/// Не путать с [`verification::ltl::parse_ltl`]: тот - тестовая игрушка (паникует на
/// ошибке, атом - один символ) и в продуктовом пути не участвует.
///
/// # Пример
///
/// ```
/// use takt_lang::parse_ltl_property;
///
/// let phi = parse_ltl_property("G (Fault -> F Idle)").unwrap();
/// assert_eq!(phi.to_string(), "G (Fault -> F Idle)");
/// assert!(parse_ltl_property("G (").is_err());
/// ```
pub fn parse_ltl_property(source: &str) -> Result<verification::ltl::Ltl, Diagnostic> {
    use parser::ast::{InlineFormulaDefine, ModelElement};

    let wrapped = format!(": [LTL] {};", source);
    let (ast, _) = parse(&wrapped, 0).map_err(|diags| {
        diags.into_iter().next().unwrap_or_else(|| {
            Diagnostic::error(
                diagnostics::Location::Implicit,
                crate::msg!(diagnostics::lang::keys::LTL_UNPARSABLE, source = source),
            )
        })
    })?;

    // Разобранное обязано быть ровно одной встроенной формулой. Строка со своей `;`
    // закрывает обёртку досрочно, и хвост становится отдельными элементами файла: `-p
    // "F Done;: [LTL] G Idle"` дал бы "проверено: F Done", умолчав о второй формуле, а
    // `-p "G Idle; start X { ref X; }"` протащил бы объявление состояния. Взять первый
    // элемент и промолчать об остальных - соврать о проверенном (тот же отказ, что и
    // для формы через запятую).
    let [element] = ast.elements.as_slice() else {
        return Err(Diagnostic::error(
            diagnostics::Location::Implicit,
            crate::msg!(
                diagnostics::lang::keys::LTL_SEVERAL_CONSTRUCTS,
                source = source,
                count = ast.elements.len()
            ),
        ));
    };

    let ModelElement::InlineFormula(inline) = element else {
        return Err(Diagnostic::error(
            diagnostics::Location::Implicit,
            crate::msg!(diagnostics::lang::keys::LTL_NOT_A_FORMULA, source = source),
        ));
    };
    let InlineFormulaDefine::Ltl { formulas, loc } = inline.as_ref() else {
        return Err(Diagnostic::error(
            diagnostics::Location::Implicit,
            crate::msg!(diagnostics::lang::keys::LTL_NOT_A_FORMULA, source = source),
        ));
    };

    match formulas.as_slice() {
        [single] => Ok(semantic::formula::ltl_ast_to_semantic(single)),
        // `: [LTL] a, b;` - список формул; какую из них проверять, непонятно.
        _ => Err(Diagnostic::error(
            *loc,
            crate::msg!(
                diagnostics::lang::keys::LTL_SEVERAL_FORMULAS,
                count = formulas.len()
            ),
        )),
    }
}
