package org.takt.intellij.scheme

import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.components.JBLabel
import com.intellij.ui.content.ContentFactory
import java.awt.BorderLayout
import javax.swing.JPanel

/** The factory must load even when the optional JCEF module is unavailable. */
class TaktSchemeToolWindowFactory : ToolWindowFactory {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val panel = JPanel(BorderLayout())
        val content = ContentFactory.getInstance().createContent(panel, "", false)
        val status = JBLabel()
        panel.add(status, BorderLayout.NORTH)
        try {
            addJcefScheme(project, status, panel, content)
        } catch (error: LinkageError) {
            status.text = "JCEF недоступен: ${error.javaClass.simpleName}. Проверьте плагин Web Browser (JCEF)."
        } catch (error: Exception) {
            status.text = "Не удалось открыть схему Takt: ${error.message}"
        }
        toolWindow.contentManager.addContent(content)
    }
}
