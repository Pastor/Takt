package org.takt.intellij.highlight

import com.intellij.openapi.editor.HighlighterColors
import com.intellij.openapi.editor.colors.TextAttributesKey

/**
 * Ключи атрибутов текста для подсветки Takt.
 *
 * Значения по умолчанию следуют личной палитре и фону редактора. Страница
 * настройки цветов (`TaktColorSettingsPage`) переиспользует эти
 * же ключи, давая пользователю переопределять цвета по группам.
 */
object TaktHighlighterColors {
    private fun key(name: String, role: String): TextAttributesKey =
        TextAttributesKey.createTextAttributesKey(name, TaktPalette.defaults(role))

    @JvmField val KEYWORD = key("TAKT_KEYWORD", "keyword")
    @JvmField val IDENTIFIER = key("TAKT_IDENTIFIER", "variable")
    @JvmField val NUMBER = key("TAKT_NUMBER", "number")
    @JvmField val STRING = key("TAKT_STRING", "string")
    @JvmField val LINE_COMMENT = key("TAKT_LINE_COMMENT", "comment")
    @JvmField val DOC_COMMENT = key("TAKT_DOC_COMMENT", "comment")
    @JvmField val BLOCK_COMMENT = key("TAKT_BLOCK_COMMENT", "comment")
    @JvmField val OPERATOR = key("TAKT_OPERATOR", "operator")
    @JvmField val SEMICOLON = key("TAKT_SEMICOLON", "variable")
    @JvmField val COMMA = key("TAKT_COMMA", "variable")
    @JvmField val COLON = key("TAKT_COLON", "variable")
    @JvmField val DOT = key("TAKT_DOT", "operator")
    @JvmField val PARENTHESES = key("TAKT_PARENTHESES", "variable")
    @JvmField val BRACES = key("TAKT_BRACES", "variable")
    @JvmField val BRACKETS = key("TAKT_BRACKETS", "variable")
    @JvmField val BAD_CHARACTER = TextAttributesKey.createTextAttributesKey("TAKT_BAD_CHARACTER", HighlighterColors.BAD_CHARACTER)

    @JvmField val PARAMETER = key("TAKT_PARAMETER", "parameter")
    @JvmField val CONSTANT = key("TAKT_CONSTANT", "constant")
    @JvmField val PORT = TextAttributesKey.createTextAttributesKey("TAKT_PORT", TaktPalette.defaults("port", port = true))

    // ── Семантические ключи: различают имена по смыслу, чего
    // лексический слой дать не может (лексер видит любое имя как IDENTIFIER).
    // Накладываются поверх лексики LSP4IJ-слоем (TaktSemanticTokensColorsProvider),
    // используют те же значения палитры, что и лексический слой.
    @JvmField val FUNCTION = key("TAKT_FUNCTION", "function")
    @JvmField val TYPE = key("TAKT_TYPE", "type")
    @JvmField val ENUM_MEMBER = key("TAKT_ENUM_MEMBER", "constant")
    @JvmField val CLASS = key("TAKT_CLASS", "class")
}
