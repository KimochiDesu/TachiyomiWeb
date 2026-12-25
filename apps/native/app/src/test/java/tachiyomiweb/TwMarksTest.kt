package tachiyomiweb

import eu.kanade.tachiyomi.data.anime.TwMarks
import eu.kanade.tachiyomi.data.anime.TwMarks.Mark
import eu.kanade.tachiyomi.data.anime.TwMarks.Marked
import eu.kanade.tachiyomi.data.anime.TwMarks.Words
import io.kotest.matchers.shouldBe
import org.junit.jupiter.api.Test

/** Tachiyomi Web: messages read the same as on the website (test/more-ideas.test.mjs). */
class TwMarksTest {

    @Test
    fun `marks in messages`() {
        TwMarks.parse("a **b *c*** d") shouldBe listOf(Words("a "), Marked(Mark.Bold, listOf(Words("b "), Marked(Mark.Italic, listOf(Words("c"))))), Words(" d"))
        TwMarks.parse("2 * 3 * 4 and ** alone") shouldBe listOf(Words("2 * 3 * 4 and ** alone"))
        TwMarks.parse("") shouldBe emptyList()
        TwMarks.plain("**So** ||he dies||, ~~no~~") shouldBe "So (spoiler), no"
    }
}
