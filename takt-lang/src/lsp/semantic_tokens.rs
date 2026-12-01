//! Семантическая подсветка.
//!
//! Часть модуля `lsp`.
//!
//! Разбор токена исчерпывающ: подстановочной ветки по
//! [`Token`](crate::parser::lexer::Token) здесь нет, и `deny` ниже не даёт её вернуть.
//! Новый токен языка валит сборку - автор обязан назвать его категорию подсветки, а не
//! промолчать. Ветка `_ => continue` оставила бы непокрытый токен без подсветки при
//! зелёной сборке. Токен, который не подсвечивается намеренно (пунктуация),
//! перечисляется явной веткой: "не подсвечиваем" тоже решение.
//!
//! Тот же приём - `eval/` симулятора и `semantic/usages/walk.rs`.
#![deny(clippy::wildcard_enum_match_arm)]

use super::*;
use crate::semantic::usages::{SymbolKind, UsageKind, UsageTable};
use std::collections::{HashMap, HashSet};

/// Семантический вид определяется конкретным вхождением, а не глобальным именем.
/// Не используем inclusive `usage_at`: смежная позиция не принадлежит идентификатору.
fn identifier_role(refs: Option<&UsageTable>, start: u32, end: u32) -> (u32, u32) {
    let Some(refs) = refs else {
        return (TT_VARIABLE, 0);
    };
    let usage = refs
        .usages()
        .iter()
        .find(|u| u.start == start && u.end == end);
    let declaration = usage.is_some_and(|u| u.kind == UsageKind::Declaration);
    let mut modifiers = u32::from(declaration);
    let ty = if refs.is_type_position(start, end) {
        TT_TYPE
    } else if let Some(kind) = refs
        .syntax_kind_at(start, end)
        .or_else(|| usage.map(|u| u.symbol_kind))
    {
        match kind {
            SymbolKind::Variable | SymbolKind::Local | SymbolKind::Imported => TT_VARIABLE,
            SymbolKind::Const => {
                modifiers |= 1 << 1;
                TT_VARIABLE
            }
            SymbolKind::Port => {
                modifiers |= 1 << 2;
                TT_VARIABLE
            }
            SymbolKind::Parameter | SymbolKind::ModelParameter => TT_PARAMETER,
            SymbolKind::Function => TT_FUNCTION,
            SymbolKind::State | SymbolKind::Model => TT_CLASS,
            SymbolKind::TypeAlias | SymbolKind::Enum | SymbolKind::Struct => TT_TYPE,
            SymbolKind::EnumVariant => TT_ENUM_MEMBER,
            SymbolKind::Condition => TT_VARIABLE,
        }
    } else {
        TT_VARIABLE
    };
    (ty, modifiers)
}

/// Только недостающий в usages атрибут порта. Грамматику не повторяет;
/// индекс по позиции объявления не смешивает одноимённые порты разных моделей.
fn port_directions(model: &crate::ast::Model, directions: &mut HashMap<u32, u32>) {
    use crate::ast::{ModelElement, PortDirection, VariableDefine};
    use crate::diagnostics::Location;
    for element in &model.elements {
        if let ModelElement::Model(child) = element {
            port_directions(child, directions);
        } else if let ModelElement::Variable(def) = element
            && let VariableDefine::Port {
                name: Some(name),
                direction,
                ..
            } = def.as_ref()
            && let Location::Source(_, start, _) = name.loc
        {
            let bit = match direction {
                PortDirection::In => 3,
                PortDirection::Out => 4,
                PortDirection::InOut => 5,
            };
            directions.insert(start, 1 << bit);
        }
    }
}

/// Только позиции имён стандартных блоков, подтверждённые AST. Реестр общий
/// с SE-045; совпадение текста в иной позиции не делает имя ключевым словом.
fn block_keywords(model: &crate::ast::Model, positions: &mut HashSet<(u32, u32)>) {
    use crate::ast::{ModelElement, StateElement};
    use crate::diagnostics::Location;
    let mut note = |def: &crate::ast::NamedBlockCodeDefine| {
        if let Some(name) = &def.name
            && crate::ast_lints::KNOWN_NAMED_BLOCKS.contains(&name.name.as_str())
            && let Location::Source(_, start, end) = name.loc
        {
            positions.insert((start, end));
        }
    };
    for element in &model.elements {
        match element {
            ModelElement::NamedBlockCode(def) => note(def),
            ModelElement::State(state) => {
                for element in &state.elements {
                    if let StateElement::NamedBlockCode(def) = element {
                        note(def);
                    }
                }
            }
            _ => {}
        }
    }
    for element in &model.elements {
        if let ModelElement::Model(child) = element {
            block_keywords(child, positions);
        }
    }
}

/// Генерирует семантические токены для подсветки синтаксиса документа.
///
/// Использует лексер Takt для токенизации и семантическую модель для уточнения типов
/// идентификаторов (функции, типы, состояния, варианты перечислений и т.д.). Результат
/// передаётся редактору в ответ на `textDocument/semanticTokens/full`.
pub fn semantic_tokens(source: &str) -> SemanticTokens {
    use crate::ast::Comment;
    use crate::diagnostics::Location;
    use crate::parser::lexer::{Lexer, Token};

    let parsed = crate::parse(source, 0).ok();
    let refs = parsed
        .as_ref()
        .map(|(ast, _)| semantic::usages::collect_usages(ast));
    let mut directions = HashMap::new();
    let mut blocks = HashSet::new();
    if let Some((ast, _)) = &parsed {
        port_directions(ast, &mut directions);
        block_keywords(ast, &mut blocks);
    }

    // Собираем токены и комментарии через лексер
    let mut comments: Vec<Comment> = Vec::new();
    let mut lex_errors = Vec::new();
    let token_results: Vec<_> = Lexer::new(source, 0, &mut comments, &mut lex_errors).collect();

    let mut raw: Vec<(usize, usize, u32, u32)> = Vec::new();

    for (start, token, end) in token_results {
        let tt = match token {
            Token::Identifier(_) => {
                let (ty, mut modifiers) = if blocks.contains(&(start as u32, end as u32)) {
                    (TT_KEYWORD, 0)
                } else {
                    identifier_role(refs.as_ref(), start as u32, end as u32)
                };
                if let Some(usage) = refs.as_ref().and_then(|r| r.usages().iter().find(|u| u.start == start as u32 && u.end == end as u32))
                    && usage.symbol_kind == SymbolKind::Port
                {
                    modifiers |= directions.get(&usage.symbol.start).copied().unwrap_or(0);
                }
                raw.push((start, end, ty, modifiers));
                continue;
            }
            Token::Model
            | Token::State
            | Token::Start
            | Token::Variable
            | Token::Constant
            | Token::Parameter
            | Token::PortIn
            | Token::PortOut
            | Token::PortInOut
            | Token::Address
            | Token::At
            | Token::Function
            | Token::Extern
            | Token::Enum
            | Token::Struct
            | Token::Type
            | Token::Loop
            | Token::While
            | Token::Match
            | Token::Wildcard
            | Token::Continue
            | Token::Break
            | Token::Return
            | Token::If
            | Token::Else
            | Token::For
            | Token::Import
            | Token::As
            | Token::From
            | Token::Assembly
            | Token::Formula
            | Token::Condition
            | Token::Next
            | Token::Reference
            // Ключевые слова времени: объявление частоты и выдержки.
            | Token::Clock
            | Token::After
            | Token::Every
            // Инвариант состояния и модели.
            | Token::Invariant
            // Операторы LTL и типы формул: `X F G U R`, `[LTL]`, `[Guard]`.
            // Однобуквенные - но это ключевые слова языка, а не идентификаторы.
            | Token::LtlNext
            | Token::LtlFinally
            | Token::LtlGlobally
            | Token::LtlUntil
            | Token::LtlRelease
            | Token::TypeLtl
            | Token::TypeGuard
            | Token::True
            | Token::False => TT_KEYWORD,
            // Литералы времени: длительность (`3s`), частота (`1kHz`), такты (`3t`) -
            // подсвечиваются как числа.
            Token::Number(_)
            | Token::RationalNumber(..)
            | Token::AddressLiteral(_)
            | Token::Duration(..)
            | Token::Frequency(..)
            | Token::Ticks(..) => TT_NUMBER,
            Token::StringLiteral(..) => TT_STRING,
            Token::Equal
            | Token::NotEqual
            | Token::Assign
            | Token::PortWrite
            | Token::ColonAssign
            | Token::Add
            | Token::Subtract
            | Token::Mul
            | Token::Divide
            | Token::Modulo
            | Token::Power
            | Token::And
            | Token::Or
            | Token::Not
            | Token::BitwiseAnd
            | Token::BitwiseOr
            | Token::BitwiseXor
            | Token::BitwiseNot
            | Token::ShiftLeft
            | Token::ShiftRight
            | Token::Less
            | Token::LessEqual
            | Token::More
            | Token::MoreEqual
            | Token::PeirceArrow
            // Стрелки и тернарный знак: подсвечиваются наравне с `-->` выше. `->` (тип
            // возврата), `=>` (ветка `match`) и `?` - такие же знаки языка, и
            // разнобой в их окраске был бы случайностью, а не решением.
            | Token::Arrow
            | Token::FatArrow
            | Token::Question
            | Token::Member => TT_OPERATOR,
            // `#` открывает обращение к ячейке по адресу - это оператор, а не знак
            // препинания: автор обязан видеть, где начинается доступ к памяти. Плагин
            // IntelliJ трактует его так же (`TaktLexer`: `#` -> `OPERATOR`), и
            // расхождения между слоями редактора здесь быть не должно.
            | Token::Sharp => TT_OPERATOR,
            // Пунктуация - Не подсвечивается намеренно. Ветка явная: "не подсвечиваем" -
            // решение, а не умолчание, и новый знак препинания придётся внести сюда
            // руками.
            Token::Semicolon
            | Token::Comma
            | Token::Colon
            | Token::OpenParenthesis
            | Token::CloseParenthesis
            | Token::OpenCurlyBrace
            | Token::CloseCurlyBrace
            | Token::OpenBracket
            | Token::CloseBracket => continue,
        };
        raw.push((start, end, tt, 0));
    }

    // Добавляем комментарии (лексер накапливает их отдельно, не как токены)
    for comment in &comments {
        let loc = match comment {
            Comment::Line(loc, _) | Comment::DocLine(loc, _) | Comment::Block(loc, _) => loc,
        };
        if let Location::Source(_, start, end) = loc {
            raw.push((*start as usize, *end as usize, TT_COMMENT, 0));
        }
    }

    // Сортируем по байтовому смещению
    raw.sort_unstable_by_key(|&(s, _, _, _)| s);

    // Кодируем в дельта-формат LSP SemanticTokens
    let mut data = Vec::with_capacity(raw.len());
    let mut prev_line = 0u32;
    let mut prev_start = 0u32;

    for (start, end, tt, modifiers) in raw {
        // LSP требует длину токена в кодовых единицах UTF-16, а не в байтах. Для ASCII
        // (большинство идентификаторов Takt) оба значения совпадают; различие возникает
        // для кириллицы, CJK и прочих многобайтовых символов.
        let length: u32 = if end > start
            && end <= source.len()
            && source.is_char_boundary(start)
            && source.is_char_boundary(end)
        {
            source[start..end]
                .chars()
                .map(|c| c.len_utf16() as u32)
                .sum()
        } else {
            end.saturating_sub(start) as u32
        };
        if length == 0 {
            continue;
        }
        let pos = offset_to_position(source, start);
        let delta_line = pos.line - prev_line;
        let delta_start = if delta_line == 0 {
            pos.character.saturating_sub(prev_start)
        } else {
            pos.character
        };
        data.push(SemanticToken {
            delta_line,
            delta_start,
            length,
            token_type: tt,
            token_modifiers_bitset: modifiers,
        });
        prev_line = pos.line;
        prev_start = pos.character;
    }

    SemanticTokens {
        result_id: None,
        data,
    }
}

#[cfg(test)]
mod tests;
