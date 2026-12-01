package org.takt.intellij

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import org.takt.intellij.lsp.TaktLspSettings
import org.takt.intellij.scheme.TaktSchemeGraphSource
import com.intellij.psi.PsiFile
import java.util.concurrent.CompletableFuture

/** Explicit offline fixture: the installed machine's PATH/LSP process is not a test input. */
abstract class TaktOfflineNavigationTestCase : BasePlatformTestCase() {
    private lateinit var previousPath: String
    override fun setUp() {
        super.setUp()
        previousPath = TaktLspSettings.getInstance().serverPath
        TaktLspSettings.getInstance().serverPath = "/nonexistent/takt-offline-test"
        project.replaceService(TaktSchemeGraphSource::class.java,
            object : TaktSchemeGraphSource {
                override fun request(file: PsiFile): CompletableFuture<String> = CompletableFuture.failedFuture(IllegalStateException("offline fixture"))
            }, testRootDisposable)
    }
    override fun tearDown() {
        try { TaktLspSettings.getInstance().serverPath = previousPath } finally { super.tearDown() }
    }
}
