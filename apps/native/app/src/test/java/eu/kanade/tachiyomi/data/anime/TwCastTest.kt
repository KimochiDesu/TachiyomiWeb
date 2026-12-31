package eu.kanade.tachiyomi.data.anime

import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import java.io.IOException

class TwCastTest {
    @Test
    fun `a cast message is written as Google's protobuf and read back`() {
        val a = 'a'.code.toByte()
        assertArrayEquals(byteArrayOf(0, 0, 0, 15, 8, 0, 18, 1, a, 26, 1, a, 34, 1, a, 40, 0, 50, 0), CastMessage("a", "a", "a", "").bytes())
        val long = "é".repeat(300)
        val m = CastMessage.read(CastMessage("sender", "receiver-0", "ns", long).bytes().inputStream())
        assertEquals(listOf("sender", "receiver-0", "ns", long), listOf(m.from, m.to, m.namespace, m.text))
    }

    @Test
    fun `the TV starts with the subtitles picked, else English`() {
        val langs = listOf("Arabic", "English - US", "English", "French")
        assertEquals(2, TwCast.subtitleFor(langs, "english"))
        assertEquals(3, TwCast.subtitleFor(langs, "fr"))
        assertEquals(1, TwCast.subtitleFor(langs, null))
        assertEquals(1, TwCast.subtitleFor(langs, "Klingon"))
        assertEquals(-1, TwCast.subtitleFor(langs, ""))
        assertEquals(1, TwCast.subtitleFor(listOf("ara", "eng"), "en"))
        assertEquals(0, TwCast.subtitleFor(listOf("Arabic"), null))
        assertEquals(-1, TwCast.subtitleFor(emptyList(), null))
    }

    @Test
    fun `anything else is refused`() {
        for (b in listOf(byteArrayOf(127, 0, 0, 0), byteArrayOf(0, 0, 0, 2, 50, 100), byteArrayOf(0, 0, 0, 9, 1))) {
            assertThrows(IOException::class.java) { CastMessage.read(b.inputStream()) }
        }
    }
}
