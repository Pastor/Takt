package org.takt.intellij.navigation

import com.intellij.openapi.actionSystem.*
import com.intellij.openapi.project.DumbAwareAction
import org.takt.intellij.TaktFileType

/** Explicit shortcut action: unlike a target provider, this is never invoked by hover. */
class TaktGotoDeclarationAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT
    override fun update(event: AnActionEvent) {
        val file = event.getData(CommonDataKeys.PSI_FILE)
        event.presentation.isEnabledAndVisible = file?.fileType == TaktFileType &&
            event.getData(CommonDataKeys.EDITOR) != null && !TaktDefinitionNavigation.ownedByLsp(file)
    }
    override fun actionPerformed(event: AnActionEvent) {
        val file = event.getData(CommonDataKeys.PSI_FILE) ?: return
        val editor = event.getData(CommonDataKeys.EDITOR) ?: return
        if (file.fileType != TaktFileType || TaktDefinitionNavigation.ownedByLsp(file)) return
        com.intellij.psi.PsiDocumentManager.getInstance(file.project).commitAllDocuments()
        val offset = editor.caretModel.offset
        val at = file.findElementAt(offset)
        val element = if (at?.node?.elementType == org.takt.intellij.psi.TaktTokenTypes.IDENTIFIER) at
            else offset.takeIf { it > 0 }?.let { file.findElementAt(it - 1) }?.takeIf {
                it.node?.elementType == org.takt.intellij.psi.TaktTokenTypes.IDENTIFIER && it.textRange.endOffset == offset
            } ?: at ?: return
        if (element.node?.elementType == org.takt.intellij.psi.TaktTokenTypes.STRING) {
            val path = TaktImports.pathOf(element) ?: return
            val target = TaktImports.resolve(element, path) ?: return
            com.intellij.openapi.fileEditor.OpenFileDescriptor(file.project, target.virtualFile).navigate(true)
        } else if (element.node?.elementType == org.takt.intellij.psi.TaktTokenTypes.IDENTIFIER) {
            TaktDefinitionNavigation.navigateWhenReady(element, editor)
        }
    }
}

/** Prefer the Takt shortcut only for Takt without an active LSP navigation owner. */
class TaktNavigationActionPromoter : ActionPromoter {
    private fun applies(context: DataContext): Boolean {
        val file = CommonDataKeys.PSI_FILE.getData(context) ?: return false
        return file.fileType == TaktFileType && !TaktDefinitionNavigation.ownedByLsp(file)
    }
    override fun promote(actions: List<AnAction>, context: DataContext): List<AnAction>? =
        if (applies(context)) actions.filterIsInstance<TaktGotoDeclarationAction>() else null

    override fun suppress(actions: List<AnAction>, context: DataContext): List<AnAction>? =
        if (applies(context) && actions.any { it is TaktGotoDeclarationAction })
            actions.filter { ActionManager.getInstance().getId(it) == "GotoDeclaration" } else null
}
