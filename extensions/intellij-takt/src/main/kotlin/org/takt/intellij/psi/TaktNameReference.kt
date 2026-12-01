package org.takt.intellij.psi

import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiReferenceBase

/**
 * Мягкая ссылка на готовую семантическую цель. Разрешение не ждёт CLI/LSP:
 * снимок строится в фоне. При активном LSP4IJ навигация принадлежит серверу.
 * Переименование обслуживает LSPRenameHandler; PsiNamedElement здесь нет.
 */
class TaktNameReference(element: TaktNameRef) :
    PsiReferenceBase<TaktNameRef>(element, TextRange(0, element.textLength), /* soft = */ true) {

    override fun resolve(): PsiElement? {
        val leaf = org.takt.intellij.navigation.TaktDefinitionNavigation.resolve(element) ?: return null
        return leaf.parent as? TaktNameDecl ?: leaf
    }
}
