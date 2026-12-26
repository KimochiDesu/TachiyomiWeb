package eu.kanade.tachiyomi.data.anime

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class TwNsfwTest {
    @Test
    fun `tagged entries show only in the NSFW view, the others only outside it`() {
        fun shown(on: Boolean) = TwNsfw.Shown(on, sources = setOf(7), manga = setOf(1)).let { s -> listOf(1L to 5L, 2L to 7L, 3L to 5L).filter { s.manga(it.first, it.second) }.map { it.first } }
        assertEquals(listOf(3L), shown(false))
        assertEquals(listOf(1L, 2L), shown(true))
    }
}
