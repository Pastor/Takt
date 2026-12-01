package org.takt.intellij

import org.junit.Assert.*
import org.junit.Test
import org.takt.intellij.navigation.TaktDefinitionProtocol

class TaktDefinitionProtocolTest {
    @Test fun exactRangeAndUriSurviveTransport() {
        val target = TaktDefinitionProtocol.parse("""{"uri":"file:///tmp/lib%20one.takt","range":{"start":{"line":2,"character":7},"end":{"line":2,"character":12}}}""")!!
        assertEquals("file:///tmp/lib%20one.takt", target.uri)
        assertEquals(2, target.line)
        assertEquals(7, target.character)
        assertEquals(12, target.endCharacter)
    }
    @Test fun nullIsAnAuthoritativeMissingTarget() {
        assertNull(TaktDefinitionProtocol.parse("null"))
    }
    @Test fun malformedAndReversedRangesAreRejected() {
        for (raw in listOf("{}", "[]", "garbage", """{"uri":"","range":{"start":{"line":-1,"character":0},"end":{"line":0,"character":1}}}""", """{"uri":"","range":{"start":{"line":0,"character":5},"end":{"line":0,"character":2}}}""")) {
            assertNull(TaktDefinitionProtocol.parse(raw))
        }
    }
}
