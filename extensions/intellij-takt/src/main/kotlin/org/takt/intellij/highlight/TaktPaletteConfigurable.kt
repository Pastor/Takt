package org.takt.intellij.highlight

import com.intellij.openapi.options.Configurable
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel

/** Apply фиксирует выбор; Reset/Cancel оставляют сохранённое значение. */
class TaktPaletteConfigurable(
    private val settings: TaktPaletteSettings = TaktPaletteSettings.getInstance(),
    private val changed: () -> Unit = { TaktPalette.refreshEditors() },
) : Configurable {
    private var choices: JComboBox<String>? = null
    override fun getDisplayName(): String = "Takt Syntax Colors"

    override fun createComponent(): JComponent {
        val panel = JPanel(GridBagLayout())
        val combo = JComboBox(arrayOf("A · Чертёжная", "B · Графитовая", "C · Медная"))
        choices = combo
        val label = JLabel("Палитра Takt:").apply { labelFor = combo }
        panel.add(label, GridBagConstraints().apply { gridx = 0; gridy = 0; insets = Insets(4, 4, 4, 8) })
        panel.add(combo, GridBagConstraints().apply { gridx = 1; gridy = 0; weightx = 1.0; fill = GridBagConstraints.HORIZONTAL })
        panel.add(JLabel("<html>Личный выбор для всех проектов этой IDE. По умолчанию C · Медная.<br>Светлые/тёмные цвета следуют фону редактора.<br>Переопределения Editor → Color Scheme → Takt имеют приоритет.<br>Без LSP4IJ подсветка лексическая: имена остаются нейтральными.</html>"),
            GridBagConstraints().apply { gridx = 0; gridy = 1; gridwidth = 2; weighty = 1.0; anchor = GridBagConstraints.NORTHWEST; insets = Insets(12, 4, 4, 4) })
        reset()
        return panel
    }

    override fun isModified(): Boolean = choices?.let { selectedId() != settings.paletteId } ?: false
    override fun apply() {
        if (choices == null) return
        settings.paletteId = selectedId()
        changed()
    }
    override fun reset() { choices?.selectedIndex = IDS.indexOf(settings.paletteId) }
    override fun disposeUIResources() { choices = null }
    private fun selectedId(): String = IDS.getOrElse(choices?.selectedIndex ?: -1) { "c" }

    private companion object { val IDS = listOf("a", "b", "c") }
}
