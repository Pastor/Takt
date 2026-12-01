package org.takt.intellij

import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.editor.colors.impl.EditorColorsSchemeImpl
import com.intellij.openapi.editor.markup.TextAttributes
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import org.takt.intellij.highlight.*
import org.takt.intellij.lsp.TaktSemanticTokensColorsProvider
import java.awt.Color
import javax.swing.JComboBox

class TaktPaletteTest : BasePlatformTestCase() {
    fun testNativeApplyCancelResetAndDefault() {
        val settings = TaktPaletteSettings()
        var applied = 0
        val page = TaktPaletteConfigurable(settings) { applied++ }
        val panel = page.createComponent() as java.awt.Container
        val combo = panel.components.filterIsInstance<JComboBox<*>>().single()
        assertEquals(2, combo.selectedIndex)
        combo.selectedIndex = 0
        assertTrue(page.isModified)
        assertEquals("c", settings.paletteId)
        page.reset()
        assertEquals(2, combo.selectedIndex)
        combo.selectedIndex = 1
        page.apply()
        assertEquals("b", settings.paletteId)
        assertFalse(page.isModified)
        assertEquals(1, applied)
        combo.selectedIndex = 0
        page.disposeUIResources()
        assertEquals("b", settings.paletteId)
        val second = page.createComponent() as java.awt.Container
        assertEquals(1, second.components.filterIsInstance<JComboBox<*>>().single().selectedIndex)
        page.disposeUIResources()
    }

    fun testAssetColorsAndRolePrecedence() {
        assertEquals(0x874b2a, TaktPalette.color("c", false, "keyword").rgb and 0xffffff)
        assertEquals(0xc58af9, TaktPalette.color("a", true, "keyword").rgb and 0xffffff)
        assertEquals(0x315e8b, TaktPalette.color("b", false, "keyword").rgb and 0xffffff)
        assertEquals(TaktHighlighterColors.PORT, TaktSemanticTokensColorsProvider.keyFor("variable", listOf("readonly", "port", "input")))
        assertEquals(TaktHighlighterColors.CONSTANT, TaktSemanticTokensColorsProvider.keyFor("variable", listOf("readonly", "unknown")))
        assertEquals(TaktHighlighterColors.PARAMETER, TaktSemanticTokensColorsProvider.keyFor("parameter", listOf("declaration")))
        assertEquals(TaktHighlighterColors.IDENTIFIER, TaktSemanticTokensColorsProvider.keyFor("variable", listOf("output", "future")))
    }

    fun testAllPalettesAndThemesMatchTheCanonicalAsset() {
        val stream = javaClass.getResourceAsStream("/takt/syntax-palettes.json")!!
        val asset = stream.bufferedReader().use { com.google.gson.JsonParser.parseReader(it).asJsonObject }
        assertEquals("c", asset["default"].asString)
        for (palette in asset.getAsJsonArray("palettes")) {
            val obj = palette.asJsonObject
            for (theme in listOf("light", "dark")) {
                for ((role, hex) in obj.getAsJsonObject(theme).entrySet()) {
                    assertEquals(hex.asString, "#%06x".format(TaktPalette.color(obj["id"].asString, theme == "dark", role).rgb and 0xffffff))
                }
            }
        }
    }

    fun testPaletteDefaultsAreDynamicAndExplicitOverridesWin() {
        val settings = TaktPaletteSettings.getInstance()
        val manager = EditorColorsManager.getInstance()
        val original = manager.globalScheme
        val old = settings.paletteId
        val scheme = EditorColorsSchemeImpl(original).apply { name = "TAKT-773 isolated test" }
        scheme.setColor(com.intellij.openapi.editor.colors.EditorColors.CARET_ROW_COLOR, Color.WHITE)
        try {
            manager.setGlobalScheme(scheme)
            settings.paletteId = "a"
            val defaults = TaktHighlighterColors.KEYWORD.defaultAttributes
            assertEquals(TaktPalette.color("a", manager.isDarkEditor, "keyword").rgb, defaults.foregroundColor!!.rgb)
            settings.paletteId = "b"
            assertEquals(TaktPalette.color("b", manager.isDarkEditor, "keyword").rgb, defaults.foregroundColor!!.rgb)
            val custom = TextAttributes().apply { foregroundColor = Color.RED }
            scheme.setAttributes(TaktHighlighterColors.KEYWORD, custom)
            settings.paletteId = "c"
            assertEquals(Color.RED, scheme.getAttributes(TaktHighlighterColors.KEYWORD).foregroundColor)
        } finally {
            settings.paletteId = old
            manager.setGlobalScheme(original)
        }
    }
}
