package org.takt.intellij.tools

import com.google.gson.JsonParser
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.util.ThrowableComputable
import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import java.io.File
import com.intellij.openapi.util.Key
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicBoolean

/** Локальная проверка контракта; результат не кешируется между запусками и путями. */
object TaktToolCompatibility {
    enum class Tool(val executable: String, val capability: String) {
        COMPILER("taktc", "compile-v1"),
        SIMULATOR("takt-sim", "simulate-v1"),
        LSP("takt-lsp", "lsp-3.17"),
    }

    data class Result(val path: String?, val compatible: Boolean, val message: String)
    data class Output(val exitCode: Int, val text: String, val timeout: Boolean = false)

    fun resolve(path: String, tool: Tool, pathEnv: String? = System.getenv("PATH")): File? {
        val chosen = path.trim()
        if (chosen.isNotEmpty() && (chosen.contains('/') || chosen.contains('\\'))) {
            return File(chosen).takeIf { it.isFile && it.canExecute() }?.absoluteFile
        }
        val name = chosen.ifEmpty { tool.executable }
        return pathEnv.orEmpty().split(File.pathSeparatorChar).filter { it.isNotBlank() }
            .map { File(it, name) }.firstOrNull { it.isFile && it.canExecute() }?.absoluteFile
    }

    fun check(path: String, tool: Tool, capability: String = tool.capability): Result {
        // IDE runners may call startProcess on EDT. Probe on the progress worker so
        // a slow or incompatible executable cannot freeze the event queue.
        if (ApplicationManager.getApplication()?.isDispatchThread == true) {
            return ProgressManager.getInstance().runProcessWithProgressSynchronously(
                ThrowableComputable<Result, RuntimeException> { probe(path, tool, capability) },
                "Проверка совместимости Takt", true, null,
            )
        }
        return probe(path, tool, capability)
    }

    private fun probe(path: String, tool: Tool, capability: String): Result {
        val file = resolve(path, tool) ?: return Result(null, false,
            "${tool.executable}: ${path.ifBlank { "PATH" }} — инструмент не найден или не исполняемый. $HINT")
        return inspect(file.absolutePath, tool, capability) { flag ->
            val size = AtomicInteger()
            val overflow = AtomicBoolean()
            val handler = object : CapturingProcessHandler(GeneralCommandLine(file.absolutePath, flag)
                .withCharset(Charsets.UTF_8)) {
                override fun notifyTextAvailable(text: String, outputType: Key<*>) {
                    if (size.addAndGet(text.length) > 16384) {
                        overflow.set(true)
                        destroyProcess()
                    } else super.notifyTextAvailable(text, outputType)
                }
            }
            val output = handler.runProcess(3000, true)
            require(!overflow.get()) { "ответ превышает 16 КиБ" }
            Output(output.exitCode, output.stdout, output.isTimeout)
        }
    }

    fun inspect(path: String, tool: Tool, capability: String = tool.capability,
                run: (String) -> Output): Result {
        var version = "не установлена"
        var language = "не установлена"
        var reason: String
        try {
            val output = run("--capabilities")
            require(!output.timeout) { "истекло ожидание --capabilities (3 с)" }
            require(output.exitCode == 0) { "--capabilities: код ${output.exitCode}" }
            val json = JsonParser.parseString(output.text).asJsonObject
            version = json.get("version")?.asString ?: version
            language = json.get("languageVersion")?.asString ?: language
            require(version != "не установлена" && language != "не установлена") { "нет версий в контракте" }
            require(json.get("tool")?.asString == tool.executable) { "ответ другого инструмента" }
            require(json.get("contract")?.toString() == "1") { "поддерживается contract=1" }
            val capabilities = json.getAsJsonArray("capabilities")
                ?: throw IllegalArgumentException("нет capabilities; совместимость не доказана")
            require(capabilities.any { it.isJsonPrimitive && it.asString == capability }) {
                "нет возможности $capability"
            }
            return Result(path, true, "${tool.executable}: $path; версия $version, язык $language; contract=1, $capability — совместим.")
        } catch (e: Exception) {
            reason = e.message.orEmpty().take(240)
        }
        if (version == "не установлена") {
            try {
                val old = run("--version")
                if (!old.timeout && old.exitCode == 0) version = old.text.trim().take(240)
            } catch (_: Exception) {
                // Отказ второго запроса не превращает отсутствие контракта в совместимость.
            }
        }
        return Result(path, false,
            "${tool.executable}: $path; версия $version, язык $language; совместимость не подтверждена: $reason. " +
                "Плагин требует contract=1 и $capability. $HINT")
    }

    private const val HINT = "Выберите другой исполняемый файл в Settings | Tools | Takt Language Server и повторите проверку."
}
