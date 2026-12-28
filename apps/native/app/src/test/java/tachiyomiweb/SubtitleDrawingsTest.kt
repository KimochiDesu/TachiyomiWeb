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
        assertEquals(listOf("WEBVTT", sign, line).joinToString("\n\n"), SubtitleDrawingsInterceptor.cleanCues(raw))
    }

    @Test
    fun `ASS spaces are read, signs go to the top`() {
        fun cue(words: String, place: String = "") = "07:17.000 --> 07:20.000$place\n$words"
        val raw = listOf("WEBVTT", cue("<b>From\\h\\hGrid</b>"), cue("One\\N\\NTwo"), cue("Three"))
        val want = listOf("WEBVTT", cue("<b>From Grid</b>", " line:0"), cue("One Two"), cue("Three"))
        assertEquals(want.joinToString("\n\n"), SubtitleDrawingsInterceptor.cleanCues(raw.joinToString("\n\n")))
    }
}
