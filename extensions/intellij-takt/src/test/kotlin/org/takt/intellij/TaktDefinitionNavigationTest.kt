package org.takt.intellij

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.psi.PsiDocumentManager
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import com.intellij.util.ui.UIUtil
import org.takt.intellij.lsp.TaktLspSettings
import org.takt.intellij.navigation.TaktDefinitionNavigation
import org.takt.intellij.navigation.TaktDefinitionService
import java.nio.file.Files
import java.util.concurrent.TimeUnit

/** The fixture is a transport peer, not a second implementation of symbol resolution. */
class TaktDefinitionNavigationTest : BasePlatformTestCase() {
    private lateinit var previousPath: String
    private lateinit var previousDirs: MutableList<String>
    private lateinit var root: java.nio.file.Path

    override fun setUp() {
        super.setUp()
        val settings = TaktLspSettings.getInstance()
        previousPath = settings.serverPath
        previousDirs = settings.includeDirs.toMutableList()
        project.replaceService(org.takt.intellij.scheme.TaktSchemeGraphSource::class.java,
            object : org.takt.intellij.scheme.TaktSchemeGraphSource {
                override fun request(file: com.intellij.psi.PsiFile): java.util.concurrent.CompletableFuture<String> = java.util.concurrent.CompletableFuture.failedFuture(IllegalStateException("transport fixture"))
            }, testRootDisposable)
        root = Files.createTempDirectory("takt-definition-test-")
        Files.writeString(root.resolve("response.json"), """{"definitions":[{"source":{"start":{"line":1,"character":7},"end":{"line":1,"character":12}},"target":{"uri":"","range":{"start":{"line":0,"character":5},"end":{"line":0,"character":10}}}}]}""")
        val script = root.resolve("takt-lsp").toFile()
        script.writeText("""#!/bin/sh
if [ "${'$'}1" = "--capabilities" ]; then
  printf '%s\n' '{"tool":"takt-lsp","version":"fixture","languageVersion":"0.19.0","contract":1,"capabilities":["lsp-3.17","takt-definition-v1"]}'
else
  cat > '${root.resolve("request.json")}'
  sleep 0.2
  cat '${root.resolve("response.json")}'
fi
""")
        check(script.setExecutable(true))
        settings.serverPath = script.absolutePath
        settings.includeDirs = mutableListOf()
    }

    override fun tearDown() {
        try {
            TaktLspSettings.getInstance().serverPath = previousPath
            TaktLspSettings.getInstance().includeDirs = previousDirs
            root.toFile().deleteRecursively()
        } finally { super.tearDown() }
    }

    private fun service() = project.getService(TaktDefinitionService::class.java)
    private fun configure() {
        myFixture.configureByText("main.takt", "type Thing = u8;\nvar x: Th<caret>ing;")
    }

    fun testResolveDoesNotWaitOnEdtOrUnderReadLock() {
        configure()
        val leaf = myFixture.file.findElementAt(myFixture.caretOffset)!!
        val future = service().request(myFixture.file)
        assertFalse("slow peer must still be pending", future.isDone)
        assertNull("PSI resolve must not wait", TaktDefinitionNavigation.resolve(leaf))
        val reply = future.get(10, TimeUnit.SECONDS)
        assertTrue(reply.supported)
        assertEquals(1, reply.targets.size)
        val target = TaktDefinitionNavigation.resolve(leaf)!!
        assertEquals("Thing", target.text)
        assertEquals(5, target.textRange.startOffset)
    }

    fun testImportedDocumentAndSettingsInvalidateSnapshot() {
        val library = myFixture.addFileToProject("lib.takt", "type Old = u8;")
        configure()
        val first = service().request(myFixture.file)
        first.get(10, TimeUnit.SECONDS)
        val document = FileDocumentManager.getInstance().getDocument(library.virtualFile)!!
        WriteCommandAction.runWriteCommandAction(project) { document.insertString(0, "// shifted library\n") }
        PsiDocumentManager.getInstance(project).commitAllDocuments()
        val second = service().request(myFixture.file)
        assertNotSame("import changes must invalidate the unchanged root", first, second)
        second.get(10, TimeUnit.SECONDS)
        assertTrue(Files.readString(root.resolve("request.json")).contains("shifted library"))
        TaktLspSettings.getInstance().includeDirs = mutableListOf(root.toString())
        val third = service().request(myFixture.file)
        assertNotSame(second, third)
        third.get(10, TimeUnit.SECONDS)
        val copy = root.resolve("another-lsp").toFile()
        root.resolve("takt-lsp").toFile().copyTo(copy)
        check(copy.setExecutable(true))
        TaktLspSettings.getInstance().serverPath = copy.absolutePath
        val fourth = service().request(myFixture.file)
        assertNotSame(third, fourth)
        fourth.get(10, TimeUnit.SECONDS)
    }

    fun testPendingNavigationDoesNotMoveAnotherEditor() {
        configure()
        val file = myFixture.file
        val editor = myFixture.editor
        val leaf = file.findElementAt(myFixture.caretOffset)!!
        val future = service().request(file)
        TaktDefinitionNavigation.navigateWhenReady(leaf, editor)
        myFixture.configureByText("other.takt", "start Ot<caret>her;")
        val selected = myFixture.editor
        val offset = selected.caretModel.offset
        future.get(10, TimeUnit.SECONDS)
        UIUtil.dispatchAllInvocationEvents()
        assertSame(selected, myFixture.editor)
        assertEquals(offset, selected.caretModel.offset)
    }
    fun testColdHoverDoesNotNavigateWhenIndexArrives() {
        configure()
        val editor = myFixture.editor
        val initial = editor.caretModel.offset
        val leaf = myFixture.file.findElementAt(initial)!!
        val future = service().request(myFixture.file)
        org.takt.intellij.navigation.TaktGotoDeclarationHandler().getGotoDeclarationTargets(leaf, initial, editor)
        future.get(10, TimeUnit.SECONDS)
        UIUtil.dispatchAllInvocationEvents()
        assertEquals("hover lookup must never navigate", initial, editor.caretModel.offset)
    }

    fun testTransientFailureCanBeRetriedWithoutDocumentEdit() {
        configure()
        val script = root.resolve("takt-lsp").toFile()
        script.writeText(script.readText().replace("  cat >", "  if [ ! -e '${root.resolve("failed-once")}' ]; then touch '${root.resolve("failed-once")}'; exit 1; fi\n  cat >"))
        val first = service().request(myFixture.file)
        assertTrue(first.get(10, TimeUnit.SECONDS).targets.isEmpty())
        val second = service().request(myFixture.file)
        assertNotSame("an explicit retry must recover from process failure", first, second)
        assertEquals(1, second.get(10, TimeUnit.SECONDS).targets.size)
    }

    fun testMalformedAndTimeoutFailuresCanBeRetried() {
        configure()
        val response = root.resolve("response.json")
        val valid = Files.readString(response)
        Files.writeString(response, "malformed")
        val malformed = service().request(myFixture.file)
        assertNotNull(malformed.get(10, TimeUnit.SECONDS).error)
        Files.writeString(response, valid)
        val recovered = service().request(myFixture.file)
        assertEquals(1, recovered.get(10, TimeUnit.SECONDS).targets.size)
        val script = root.resolve("takt-lsp").toFile()
        script.writeText(script.readText().replace("  cat >", "  if [ ! -e '${root.resolve("slept-once")}' ]; then touch '${root.resolve("slept-once")}'; sleep 7; fi\n  cat >"))
        val timeout = service().request(myFixture.file)
        assertNotNull(timeout.get(12, TimeUnit.SECONDS).error)
        assertEquals(1, service().request(myFixture.file).get(10, TimeUnit.SECONDS).targets.size)
    }

    fun testSuccessfulEmptyReplyIsCachedAndSamePathReplacementIsDetected() {
        configure()
        val response = root.resolve("response.json")
        val valid = Files.readString(response)
        Files.writeString(response, "{\"definitions\":[]}")
        val empty = service().request(myFixture.file)
        assertNull(empty.get(10, TimeUnit.SECONDS).error)
        assertSame(empty, service().request(myFixture.file))
        val script = root.resolve("takt-lsp").toFile()
        val compatible = script.readText()
        script.writeText(compatible.replace("takt-definition-v1", "unsupported"))
        val unsupported = service().request(myFixture.file, false)
        assertFalse(unsupported.get(10, TimeUnit.SECONDS).supported)
        Files.writeString(response, valid)
        script.writeText(compatible)
        check(script.setLastModified(System.currentTimeMillis() + 2000))
        val replaced = service().request(myFixture.file, false)
        assertNotSame(unsupported, replaced)
        assertEquals(1, replaced.get(10, TimeUnit.SECONDS).targets.size)
    }

    fun testExplicitShortcutNavigatesAfterColdBackgroundRequest() {
        configure()
        myFixture.testAction(org.takt.intellij.navigation.TaktGotoDeclarationAction())
        service().request(myFixture.file, false).get(10, TimeUnit.SECONDS)
        UIUtil.dispatchAllInvocationEvents()
        assertEquals(5, myFixture.editor.caretModel.offset)
    }

    fun testExplicitShortcutFallsBackWhenCliIsMissing() {
        TaktLspSettings.getInstance().serverPath = root.resolve("missing-cli").toString()
        configure()
        myFixture.testAction(org.takt.intellij.navigation.TaktGotoDeclarationAction())
        service().request(myFixture.file, false).get(10, TimeUnit.SECONDS)
        UIUtil.dispatchAllInvocationEvents()
        assertEquals(5, myFixture.editor.caretModel.offset)
    }

    fun testExplicitShortcutFallsBackWhenCliIsUnsupportedButRejectsAmbiguity() {
        val script = root.resolve("takt-lsp").toFile()
        script.writeText(script.readText().replace("takt-definition-v1", "unsupported"))
        myFixture.configureByText("main.takt", "var count: u8;\nstart Run { always { co<caret>unt := 1; } }")
        myFixture.testAction(org.takt.intellij.navigation.TaktGotoDeclarationAction())
        service().request(myFixture.file, false).get(10, TimeUnit.SECONDS)
        UIUtil.dispatchAllInvocationEvents()
        assertEquals(4, myFixture.editor.caretModel.offset)
        myFixture.configureByText("ambiguous.takt", "var count: u8;\nvar count: u8;\nstart Run { always { co<caret>unt := 1; } }")
        val initial = myFixture.caretOffset
        myFixture.testAction(org.takt.intellij.navigation.TaktGotoDeclarationAction())
        service().request(myFixture.file, false).get(10, TimeUnit.SECONDS)
        UIUtil.dispatchAllInvocationEvents()
        assertEquals(initial, myFixture.editor.caretModel.offset)
    }

    fun testExplicitShortcutResolvesRightBoundaryOfIdentifier() {
        myFixture.configureByText("main.takt", "type Thing = u8;\nvar x: Thing<caret>;")
        myFixture.testAction(org.takt.intellij.navigation.TaktGotoDeclarationAction())
        service().request(myFixture.file, false).get(10, TimeUnit.SECONDS)
        UIUtil.dispatchAllInvocationEvents()
        assertEquals(5, myFixture.editor.caretModel.offset)
    }

    fun testExplicitClickStillNavigatesWhenCacheBecomesReadyBeforeRelease() {
        configure()
        val editor = myFixture.editor
        val offset = myFixture.caretOffset
        val point = editor.offsetToXY(offset)
        val modifiers = if (com.intellij.openapi.util.SystemInfo.isMac) java.awt.event.InputEvent.META_DOWN_MASK else java.awt.event.InputEvent.CTRL_DOWN_MASK
        fun event(id: Int) = com.intellij.openapi.editor.event.EditorMouseEvent(editor,
            java.awt.event.MouseEvent(editor.contentComponent, id, System.currentTimeMillis(), modifiers, point.x, point.y, 1, false, java.awt.event.MouseEvent.BUTTON1),
            com.intellij.openapi.editor.event.EditorMouseEventArea.EDITING_AREA)
        val listener = org.takt.intellij.navigation.TaktDefinitionClickListener(project)
        listener.mousePressed(event(java.awt.event.MouseEvent.MOUSE_PRESSED))
        service().request(myFixture.file, false).get(10, TimeUnit.SECONDS)
        listener.mouseReleased(event(java.awt.event.MouseEvent.MOUSE_RELEASED))
        UIUtil.dispatchAllInvocationEvents()
        assertEquals(5, editor.caretModel.offset)
    }

}
