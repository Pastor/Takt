package org.takt.intellij.highlight

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage
import com.intellij.openapi.components.RoamingType

/** Личный выбор редактора; не синхронизируется и не записывается в проект. */
@State(name = "TaktPaletteSettings", storages = [Storage(value = "takt-palette.xml", roamingType = RoamingType.DISABLED)])
class TaktPaletteSettings : PersistentStateComponent<TaktPaletteSettings.State> {
    class State {
        @JvmField var paletteId: String = "c"
    }

    private var stored = State()
    override fun getState(): State = stored
    override fun loadState(state: State) {
        stored = State().apply { paletteId = normalize(state.paletteId) }
    }

    var paletteId: String
        get() = normalize(stored.paletteId)
        set(value) { stored.paletteId = normalize(value) }

    companion object {
        fun normalize(value: String): String = if (value in listOf("a", "b", "c")) value else "c"
        fun getInstance(): TaktPaletteSettings =
            ApplicationManager.getApplication().getService(TaktPaletteSettings::class.java)
    }
}
