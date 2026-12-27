package tachiyomiweb

import eu.kanade.tachiyomi.ui.anime.player.SubtitleDrawingsInterceptor
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class SubtitleDrawingsTest {
    @Test
    fun `drawings and repeated cues go, words stay`() {
        val sign = "04:04.970 --> 04:08.270\n<b><u>Master Creation (Uses: 3/3)</u>"
        val line = "04:05.100 --> 04:08.270\n<b>m, 3 items I want!</b>"
        val box = "04:04.970 --> 04:08.270\n<b>m 0 0 l 295 0 295 30 0 30</b>"
        val raw = listOf("WEBVTT", sign, box, sign, line).joinToString("\n\n").replace("\n", "\r\n")
        assertEquals(listOf("WEBVTT", sign, line).joinToString("\n\n"), SubtitleDrawingsInterceptor.withoutDrawings(raw))
    }
}
