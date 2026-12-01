package org.takt.intellij

import com.intellij.util.xmlb.XmlSerializer
import junit.framework.TestCase
import org.takt.intellij.highlight.TaktPaletteSettings

class TaktPaletteSettingsTest : TestCase() {
    fun testDefaultAndUnknownUseCopper() {
        val settings = TaktPaletteSettings()
        assertEquals("c", settings.paletteId)
        settings.loadState(TaktPaletteSettings.State().apply { paletteId = "future" })
        assertEquals("c", settings.paletteId)
        settings.paletteId = ""
        assertEquals("c", settings.paletteId)
    }

    fun testEachChoiceSurvivesXmlAndKeepsProfilesIndependent() {
        for (id in listOf("a", "b", "c")) {
            val first = TaktPaletteSettings().apply { paletteId = id }
            val xml = XmlSerializer.serialize(first.state)
            val restarted = TaktPaletteSettings()
            restarted.loadState(XmlSerializer.deserialize(xml, TaktPaletteSettings.State::class.java))
            assertEquals(id, restarted.paletteId)
            assertEquals("c", TaktPaletteSettings().paletteId)
        }
    }
}
