package org.takt.intellij.navigation

import com.intellij.openapi.editor.Editor
import com.intellij.openapi.editor.event.EditorMouseEvent
import com.intellij.openapi.editor.event.EditorMouseEventArea
import com.intellij.openapi.editor.event.EditorMouseListener
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.SystemInfo
import com.intellij.psi.PsiDocumentManager
import com.intellij.psi.PsiElement
import org.takt.intellij.TaktFileType
import org.takt.intellij.psi.TaktTokenTypes
import java.awt.Point
import java.awt.event.MouseEvent

/** Captures an explicit click's source before native navigation can change the viewport. */
internal class TaktDefinitionClickListener(private val project: Project) : EditorMouseListener {
    private data class Press(val editor: Editor, val element: PsiElement, val point: Point, val stamp: Long)
    private var press: Press? = null

    private fun explicit(event: EditorMouseEvent): Boolean {
        val mouse = event.mouseEvent
        val modifier = if (SystemInfo.isMac) mouse.isMetaDown else mouse.isControlDown
        return modifier && mouse.button == MouseEvent.BUTTON1 && event.editor.project == project &&
            event.area == EditorMouseEventArea.EDITING_AREA
    }

    override fun mousePressed(event: EditorMouseEvent) {
        press = null
        if (!explicit(event)) return
        val editor = event.editor
        val documents = PsiDocumentManager.getInstance(project)
        // Imported target buffers must be committed as well as the root. Otherwise
        // document offsets and the target PSI may refer to different library versions.
        documents.commitAllDocuments()
        val file = documents.getPsiFile(editor.document) ?: return
        if (file.fileType != TaktFileType || TaktDefinitionNavigation.ownedByLsp(file)) return
        val offset = editor.logicalPositionToOffset(editor.xyToLogicalPosition(event.mouseEvent.point))
        val element = file.findElementAt(offset) ?: return
        if (element.node?.elementType != TaktTokenTypes.IDENTIFIER) return
        press = Press(editor, element, event.mouseEvent.point, editor.document.modificationStamp)
    }

    override fun mouseReleased(event: EditorMouseEvent) {
        val source = press
        press = null
        if (source == null || !explicit(event) || source.editor != event.editor ||
            source.stamp != event.editor.document.modificationStamp ||
            source.point.distance(event.mouseEvent.point) > 5) return
        // The cache may have become ready since the native provider returned null.
        // Completion belongs to this explicit release, independently of cache timing.
        TaktDefinitionNavigation.navigateWhenReady(source.element, event.editor)
    }
}
