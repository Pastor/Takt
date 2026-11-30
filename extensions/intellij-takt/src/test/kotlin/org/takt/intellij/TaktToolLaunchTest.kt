package org.takt.intellij

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import org.takt.intellij.lsp.TaktLspConnectionProvider
import org.takt.intellij.lsp.TaktLspSettings
import java.nio.file.Files

/** Реальный транспорт не должен запускать сервер без доказанного контракта. */
class TaktToolLaunchTest : BasePlatformTestCase() {
    fun testLegacyServerIsRefusedBeforeTransportLaunch() {
        val dir = Files.createTempDirectory("takt-launch-test").toFile()
        val settings = TaktLspSettings.getInstance()
        val previous = settings.serverPath
        val marker = dir.resolve("started")
        val binary = dir.resolve("takt-lsp").apply {
            writeText("""#!/bin/sh
if [ "${'$'}1" = "--version" ] || [ "${'$'}1" = "--capabilities" ]; then
  echo 'takt-lsp 0.17.0'
  exit 0
fi
touch '${marker.path}'
sleep 20
""")
            setExecutable(true)
        }
        settings.serverPath = binary.path
        val provider = TaktLspConnectionProvider()
        try {
            try {
                provider.start()
                fail("Старый сервер без capabilities был запущен")
            } catch (e: java.io.IOException) {
                assertTrue(e.message.orEmpty().contains(binary.path))
                assertTrue(e.message.orEmpty().contains("0.17.0"))
            }
            assertFalse("Транспорт не должен запускаться", marker.exists())
        } finally {
            provider.stop()
            settings.serverPath = previous
            dir.deleteRecursively()
        }
    }
}
