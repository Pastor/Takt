package org.takt.intellij.navigation

import com.google.gson.JsonParser

/** Identifier ranges use the same UTF-16 positions as LSP. */
object TaktDefinitionProtocol {
    data class Target(val uri: String, val line: Int, val character: Int,
                      val endLine: Int, val endCharacter: Int)

    fun parse(raw: String): Target? = try {
        val json = JsonParser.parseString(raw)
        if (!json.isJsonObject) null else {
            val obj = json.asJsonObject
            val range = obj.getAsJsonObject("range")
            val start = range.getAsJsonObject("start")
            val end = range.getAsJsonObject("end")
            fun number(point: com.google.gson.JsonObject, key: String): Int {
                val value = point.get(key)
                require(value.isJsonPrimitive && value.asJsonPrimitive.isNumber)
                return value.asBigDecimal.intValueExact().also { require(it >= 0) }
            }
            val uri = obj.get("uri")
            require(uri.isJsonPrimitive && uri.asJsonPrimitive.isString)
            Target(uri.asString, number(start, "line"), number(start, "character"),
                number(end, "line"), number(end, "character")).also {
                require(it.endLine > it.line || it.endLine == it.line && it.endCharacter >= it.character)
            }
        }
    } catch (_: Exception) { null }
}
