package org.takt.intellij.navigation

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import com.intellij.psi.PsiManager
import com.intellij.util.concurrency.AppExecutorUtil
import org.takt.intellij.lsp.TaktLspSettings
import org.takt.intellij.tools.TaktToolCompatibility
import java.nio.file.Path
import java.net.URI
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

/** Immutable background results. PSI resolution never waits for a process or LSP. */
class TaktDefinitionService(private val project: Project) : Disposable {
    data class Located(val start: Int, val end: Int, val target: TaktDefinitionProtocol.Target)
    data class Reply(val supported: Boolean, val targets: List<Located>, val error: String? = null)
    private data class Entry(val text: String, val settings: String, val epoch: Long, val result: CompletableFuture<Reply>)
    private val entries = ConcurrentHashMap<String, Entry>()
    private val epoch = AtomicLong()

    init {
        EditorFactory.getInstance().eventMulticaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) { invalidate() }
        }, this)
        EditorFactory.getInstance().eventMulticaster.addEditorMouseListener(object : com.intellij.openapi.editor.event.EditorMouseListener {
            override fun mouseReleased(event: com.intellij.openapi.editor.event.EditorMouseEvent) {
                val mouse = event.mouseEvent
                val editor = event.editor
                val modifier = if (com.intellij.openapi.util.SystemInfo.isMac) mouse.isMetaDown else mouse.isControlDown
                if (!modifier || mouse.button != java.awt.event.MouseEvent.BUTTON1 || editor.project != project ||
                    event.area != com.intellij.openapi.editor.event.EditorMouseEventArea.EDITING_AREA) return
                val file = com.intellij.psi.PsiDocumentManager.getInstance(project).getPsiFile(editor.document) ?: return
                if (file.fileType != org.takt.intellij.TaktFileType || TaktDefinitionNavigation.ownedByLsp(file)) return
                val offset = editor.logicalPositionToOffset(editor.xyToLogicalPosition(mouse.point))
                val element = file.findElementAt(offset) ?: return
                if (element.node?.elementType != org.takt.intellij.psi.TaktTokenTypes.IDENTIFIER ||
                    TaktDefinitionNavigation.resolve(element) != null) return
                // A released modifier-click is an explicit navigation gesture.
                TaktDefinitionNavigation.navigateWhenReady(element, editor)
            }
        }, this)
        ApplicationManager.getApplication().messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) {
                if (events.any { it.path.endsWith(".takt") }) invalidate()
            }
        })
    }

    private fun invalidate() { epoch.incrementAndGet(); entries.clear() }
    override fun dispose() { entries.clear() }

    @Synchronized
    fun request(file: PsiFile, retryFailures: Boolean = true): CompletableFuture<Reply> {
        val virtual = file.originalFile.virtualFile ?: file.virtualFile
        val path = virtual?.path.orEmpty()
        val text = file.text
        val settings = TaktLspSettings.getInstance()
        val binary = settings.serverPath
        val dirs = settings.includeDirs.map { it.trim() }.filter { it.isNotEmpty() }.map {
            val dir = java.io.File(it)
            if (dir.isAbsolute) dir.path else java.io.File(project.basePath ?: virtual?.parent?.path ?: ".", it).absolutePath
        }
        val executable = TaktToolCompatibility.resolve(binary, TaktToolCompatibility.Tool.LSP)
        val identity = executable?.let { "${it.absolutePath}:${it.lastModified()}:${it.length()}" }.orEmpty()
        val settingsKey = binary + "\u0000" + identity + "\u0000" + dirs.joinToString("\u0000")
        val version = epoch.get()
        val cached = entries[path]
        if (cached != null && cached.text == text && cached.settings == settingsKey && cached.epoch == version && (!retryFailures || cached.result.getNow(null)?.error == null)) return cached.result
        val overlays = JsonObject()
        val documents = FileDocumentManager.getInstance()
        for (document in documents.unsavedDocuments) {
            documents.getFile(document)?.takeIf { it.extension == "takt" }?.let {
                overlays.addProperty(it.path, document.immutableCharSequence.toString())
            }
        }
        val request = JsonObject().apply {
            addProperty("path", path); addProperty("text", text)
            add("searchPaths", com.google.gson.JsonArray().apply { dirs.forEach { add(it) } })
            add("overlays", overlays)
        }.toString()
        val future = CompletableFuture.supplyAsync({
            check(!ApplicationManager.getApplication().isDispatchThread) { "Definition process on EDT" }
            check(!ApplicationManager.getApplication().isReadAccessAllowed) { "Definition process under read lock" }
            val checked = TaktToolCompatibility.check(binary, TaktToolCompatibility.Tool.LSP, "takt-definition-v1")
            if (!checked.compatible) Reply(false, emptyList(), checked.message) else {
                val handler = CapturingProcessHandler(GeneralCommandLine(checked.path!!, "--definitions")
                    .withCharset(Charsets.UTF_8).withWorkDirectory(
                        sequenceOf(virtual?.parent?.path, project.basePath).filterNotNull().firstOrNull { java.io.File(it).isDirectory }))
                val writer = CompletableFuture.runAsync({
                    handler.process.outputStream.bufferedWriter(Charsets.UTF_8).use { it.write(request) }
                }, AppExecutorUtil.getAppExecutorService())
                val output = handler.runProcess(5000, true)
                writer.get(1, java.util.concurrent.TimeUnit.SECONDS)
                check(!output.isTimeout) { "takt-lsp: превышено время поиска определения" }
                check(output.exitCode == 0) { output.stderr.trim().ifBlank { "takt-lsp: код ${output.exitCode}" } }
                run {
                    val list = JsonParser.parseString(output.stdout).asJsonObject.getAsJsonArray("definitions").mapNotNull { item ->
                        val obj = item.asJsonObject
                        val source = TaktDefinitionProtocol.parse(JsonObject().apply { addProperty("uri", ""); add("range", obj.get("source")) }.toString()) ?: error("takt-lsp: некорректный исходный диапазон")
                        val target = TaktDefinitionProtocol.parse(obj.get("target").toString()) ?: error("takt-lsp: некорректный целевой диапазон")
                        fun offset(line: Int, character: Int): Int? {
                            var start = 0
                            repeat(line) { start = text.indexOf('\n', start).takeIf { it >= 0 }?.plus(1) ?: return null }
                            val end = text.indexOf('\n', start).takeIf { it >= 0 } ?: text.length
                            return (start + character).takeIf { it <= end }
                        }
                        val start = offset(source.line, source.character) ?: return@mapNotNull null
                        val end = offset(source.endLine, source.endCharacter) ?: return@mapNotNull null
                        Located(start, end, target)
                    }
                    Reply(true, list)
                }
            }
        }, AppExecutorUtil.getAppExecutorService()).exceptionally {
            Reply(true, emptyList(), "Не удалось найти определение Takt: ${(it.cause ?: it).message.orEmpty().take(500)}")
        }
        entries[path] = Entry(text, settingsKey, version, future)
        return future
    }

    fun isCurrent(file: PsiFile, future: CompletableFuture<Reply>): Boolean = request(file, false) === future
}

object TaktDefinitionNavigation {
    fun ownedByLsp(file: PsiFile): Boolean =
        file.project.getService(org.takt.intellij.scheme.TaktSchemeGraphSource::class.java)?.ownsNavigation(file) == true

    fun resolve(element: PsiElement): PsiElement? {
        val file = element.containingFile ?: return null
        if (ownedByLsp(file)) return null
        val reply = file.project.getService(TaktDefinitionService::class.java).request(file, false).getNow(null) ?: return null
        return target(element, reply)
    }

    fun navigateWhenReady(element: PsiElement, editor: Editor) {
        val file = element.containingFile ?: return
        val project = file.project
        val service = project.getService(TaktDefinitionService::class.java)
        val future = service.request(file)
        val offset = editor.caretModel.offset
        val stamp = editor.document.modificationStamp
        future.thenAccept { reply -> ApplicationManager.getApplication().invokeLater {
            if (project.isDisposed || editor.isDisposed || editor.document.modificationStamp != stamp || editor.caretModel.offset != offset ||
                FileEditorManager.getInstance(project).selectedTextEditor != editor) return@invokeLater
            if (!ReadAction.compute<Boolean, RuntimeException> { file.isValid && element.isValid && service.isCurrent(file, future) }) return@invokeLater
            if (reply.error != null) {
                com.intellij.codeInsight.hint.HintManager.getInstance().showErrorHint(editor, reply.error)
                return@invokeLater
            }
            val target = ReadAction.compute<PsiElement?, RuntimeException> {
                if (!file.isValid || !element.isValid || !service.isCurrent(file, future)) null else target(element, reply)
            } ?: return@invokeLater
            val vf = target.containingFile.virtualFile ?: return@invokeLater
            OpenFileDescriptor(project, vf, target.textRange.startOffset).navigate(true)
        } }
    }

    private fun target(element: PsiElement, reply: TaktDefinitionService.Reply): PsiElement? {
        val file = element.containingFile ?: return null
        if (!reply.supported) {
            // Bounded offline fallback: never choose among same-name declarations.
            val unique = TaktSymbolScanner.visibleDeclaration(file.text, element.text, element.textRange.startOffset) ?: return null
            return file.findElementAt(unique.range.startOffset)
        }
        val offset = element.textRange.startOffset
        val target = reply.targets.firstOrNull { it.start <= offset && offset < it.end }?.target ?: return null
        val targetFile = if (target.uri.isEmpty()) file else {
            val path = try { Path.of(URI(target.uri)) } catch (_: Exception) { return null }
            val vf = LocalFileSystem.getInstance().findFileByNioFile(path) ?: return null
            PsiManager.getInstance(element.project).findFile(vf) ?: return null
        }
        val document = FileDocumentManager.getInstance().getDocument(targetFile.virtualFile) ?: return null
        if (target.line >= document.lineCount || target.endLine >= document.lineCount) return null
        val start = document.getLineStartOffset(target.line) + target.character
        val end = document.getLineStartOffset(target.endLine) + target.endCharacter
        if (start > document.getLineEndOffset(target.line) || end > document.getLineEndOffset(target.endLine)) return null
        if (start == end) return targetFile.findElementAt(start) ?: targetFile
        val leaf = targetFile.findElementAt(start) ?: return null
        if (leaf.textRange.startOffset != start || leaf.textRange.endOffset != end) return null
        return leaf
    }
}
