package org.takt.intellij

import junit.framework.TestCase
import org.takt.intellij.tools.TaktToolCompatibility as Compatibility
import java.nio.file.Files

/** Контракт проверяется по возможностям, независимо от совпадения версий пакетов. */
class TaktToolCompatibilityTest : TestCase() {
    private fun response(tool: Compatibility.Tool, contract: String = "1", caps: String = "\"${tool.capability}\"") =
        """{"tool":"${tool.executable}","contract":$contract,"version":"91.2.3","languageVersion":"0.19.7","capabilities":[$caps]}"""

    fun testDifferentVersionsWithSupportedContractAreCompatible() {
        for (tool in Compatibility.Tool.entries) {
            val result = Compatibility.inspect("/tools/${tool.executable}", tool) {
                Compatibility.Output(0, response(tool))
            }
            assertTrue(result.message, result.compatible)
            assertTrue(result.message.contains("91.2.3"))
        }
    }

    fun testIncompatibleContractMissingCapabilityAndWrongToolAreRefused() {
        val tool = Compatibility.Tool.COMPILER
        for (json in listOf(response(tool, "2"), response(tool, caps = ""), response(Compatibility.Tool.LSP))) {
            val result = Compatibility.inspect("/tools/taktc", tool) { Compatibility.Output(0, json) }
            assertFalse(result.compatible)
            assertTrue(result.message.contains("/tools/taktc"))
            assertTrue(result.message.contains("91.2.3"))
            assertTrue(result.message.contains("Settings | Tools"))
        }
    }

    fun testLegacyVersionDoesNotProveCompatibility() {
        for (text in listOf("taktc 0.17.0", """{"tool":"taktc","contract":1,"version":"0.17.0","languageVersion":"0.19.0"}""")) {
            val result = Compatibility.inspect("/legacy/taktc", Compatibility.Tool.COMPILER) { flag ->
                Compatibility.Output(0, if (flag == "--version") "taktc 0.17.0" else text)
            }
            assertFalse(result.compatible)
            assertTrue(result.message.contains("0.17.0"))
        }
    }

    fun testTimeoutFailureAndMalformedResponseAreRefused() {
        for (output in listOf(Compatibility.Output(0, "", true), Compatibility.Output(2, ""),
            Compatibility.Output(0, "[]"), Compatibility.Output(0, "{broken"))) {
            assertFalse(Compatibility.inspect("/tool", Compatibility.Tool.COMPILER) { output }.compatible)
        }
    }

    fun testMissingExecutableIsNotCompatible() {
        assertFalse(Compatibility.check("/missing-takt-750/taktc", Compatibility.Tool.COMPILER).compatible)
        assertNull(Compatibility.resolve("", Compatibility.Tool.COMPILER, ""))
    }

    fun testRealProcessAndPathChangeAreRechecked() {
        val dir = Files.createTempDirectory("takt-tools-test").toFile()
        try {
            val good = dir.resolve("compatible tool").apply {
                writeText("#!/bin/sh\nprintf '%s\\n' '${response(Compatibility.Tool.COMPILER)}'\n")
                setExecutable(true)
            }
            val old = dir.resolve("legacy").apply {
                writeText("#!/bin/sh\nprintf 'taktc 0.1.0\\n'\n")
                setExecutable(true)
            }
            assertTrue(Compatibility.check(good.path, Compatibility.Tool.COMPILER).compatible)
            assertFalse(Compatibility.check(old.path, Compatibility.Tool.COMPILER).compatible)
            good.writeText(old.readText())
            assertFalse(Compatibility.check(good.path, Compatibility.Tool.COMPILER).compatible)
        } finally { dir.deleteRecursively() }
    }
}
