package org.takt.intellij.highlight

import com.google.gson.JsonParser
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.editor.markup.EffectType
import com.intellij.openapi.editor.markup.TextAttributes
import com.intellij.ui.JBColor
import java.awt.Color
import java.awt.Font
import java.util.function.Supplier

/** Цвета из общего asset. Динамические defaults не записывают атрибуты в схему. */
object TaktPalette {
    private val asset by lazy {
        val stream = checkNotNull(javaClass.getResourceAsStream("/takt/syntax-palettes.json"))
        stream.bufferedReader().use { JsonParser.parseReader(it).asJsonObject }
    }

    fun color(id: String, dark: Boolean, role: String): Color {
        val choice = TaktPaletteSettings.normalize(id)
        val palette = asset.getAsJsonArray("palettes").first { it.asJsonObject["id"].asString == choice }.asJsonObject
        return Color.decode(palette.getAsJsonObject(if (dark) "dark" else "light")[role].asString)
    }

    private fun currentColor(role: String): Color {
        val app = ApplicationManager.getApplication()
        val id = if (app == null || app.isDisposed) "c" else TaktPaletteSettings.getInstance().paletteId
        val dark = if (app == null || app.isDisposed) !JBColor.isBright() else EditorColorsManager.getInstance().isDarkEditor
        return color(id, dark, role)
    }

    fun defaults(role: String, port: Boolean = false): TextAttributes {
        // Flyweight hashing must be stable and must not resolve a service during key <clinit>.
        val foreground = object : JBColor(Supplier { currentColor(role) }) {
            override fun hashCode(): Int = System.identityHashCode(this)
            override fun equals(other: Any?): Boolean = this === other
        }
        return TextAttributes(foreground, null, if (port) foreground else null,
            if (port) EffectType.BOLD_DOTTED_LINE else null, Font.PLAIN)
    }

    fun refreshEditors() {
        EditorFactory.getInstance().refreshAllEditors()
    }
}
