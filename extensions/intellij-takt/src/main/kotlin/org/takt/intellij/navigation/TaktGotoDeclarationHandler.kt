package org.takt.intellij.navigation

import com.intellij.codeInsight.navigation.actions.GotoDeclarationHandler
import com.intellij.openapi.editor.Editor
import com.intellij.psi.PsiElement
import org.takt.intellij.psi.TaktFile
import org.takt.intellij.psi.TaktTokenTypes

/**
 * Переход к декларации имени Takt.
 *
 * Читает готовый семантический снимок и отдаёт платформе точный идентификатор
 * как цель `Go to Declaration` (`Ctrl/Cmd+B`, `Ctrl/Cmd+Click`). На самой
 * декларации и на не-идентификаторах молчит, не мешая штатному поведению.
 *
 * Дополнительно обрабатывает строки-пути директив `import` ([TaktImports]):
 * `Ctrl/Cmd+Click` по пути открывает соответствующий файл `.takt`.
 */
class TaktGotoDeclarationHandler : GotoDeclarationHandler {

    override fun getGotoDeclarationTargets(
        sourceElement: PsiElement?,
        offset: Int,
        editor: Editor?,
    ): Array<PsiElement>? {
        val element = sourceElement ?: return null

        // Путь import -> сам файл.
        if (element.node?.elementType == TaktTokenTypes.STRING) {
            val path = TaktImports.pathOf(element) ?: return null
            val target = TaktImports.resolve(element, path) ?: return null
            return arrayOf(target)
        }

        if (element.node?.elementType != TaktTokenTypes.IDENTIFIER) return null
        val file = element.containingFile as? TaktFile ?: return null

        if (TaktDefinitionNavigation.ownedByLsp(file)) return null
        val target = TaktDefinitionNavigation.resolve(element)
        if (target == null) return null
        if (target.containingFile == file && target.textRange == element.textRange) return null
        return arrayOf(target)
    }
}
