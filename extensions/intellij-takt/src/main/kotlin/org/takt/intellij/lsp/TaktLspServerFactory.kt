package org.takt.intellij.lsp

import org.takt.intellij.tools.TaktToolCompatibility
import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.redhat.devtools.lsp4ij.LanguageServerFactory
import com.redhat.devtools.lsp4ij.server.OSProcessStreamConnectionProvider
import com.redhat.devtools.lsp4ij.server.StreamConnectionProvider

internal const val TAKT_LSP_ID = "lamLsp"

/**
 * Фабрика языкового сервера Takt для LSP4IJ.
 *
 * Регистрируется точкой расширения `com.redhat.devtools.lsp4ij.server`
 * (`takt-lsp4ij.xml`) и сопоставляется языку Takt через `languageMapping`. Поднимает
 * готовый сервер `takt-lsp` по stdio - семантическую подсветку,
 * форматирование, hover и пр. отдаёт он, дублирования семантики на Kotlin нет
 * (единый источник - крейт `takt-lang`, драйвер 2 ADR).
 *
 * Интерфейс сервера добавляет к стандартным запросам граф модели для панели схемы.
 */
class TaktLspServerFactory : LanguageServerFactory {
    override fun getServerInterface() = TaktGraphLanguageServer::class.java

    override fun createConnectionProvider(project: Project): StreamConnectionProvider =
        TaktLspConnectionProvider()
}

/**
 * Транспорт запуска `takt-lsp` (stdio) поверх [OSProcessStreamConnectionProvider]
 * (рекомендован LSP4IJ - использует `OSProcessHandler` для отслеживания процесса).
 *
 * Перед каждым стартом проверяет текущий путь и контракт инструмента. При отказе
 * причина с путём и версиями передаётся LSP4IJ как IOException; транспорт не
 * открывается. Лексическая подсветка остаётся доступной без сервера.
 *
 * [getInitializationOptions] отдаёт серверу каталоги импортов (`-I`)
 * из настроек как `initializationOptions.searchPaths` - иначе импорт из
 * общих библиотек в редакторе не разрешается. Пустой список ⇒ `null` (прежнее
 * поведение).
 */
class TaktLspConnectionProvider : OSProcessStreamConnectionProvider() {
    override fun start() {
        val checked = TaktToolCompatibility.check(TaktLspSettings.getInstance().serverPath,
            TaktToolCompatibility.Tool.LSP)
        if (!checked.compatible) throw java.io.IOException(checked.message)
        commandLine = GeneralCommandLine(checked.path!!)
        super.start()
    }

    /**
     * `initializationOptions` для сервера: `{ "searchPaths": [<каталоги -I>] }`
     * из настроек плагина. `rootUri` не используется -
     * относительные пути разрешает сам сервер от корня рабочей области.
     */
    override fun getInitializationOptions(rootUri: VirtualFile?): Any? =
        TaktInitOptions.build(TaktLspSettings.getInstance().includeDirs)
}
