package tachiyomiweb

import eu.kanade.tachiyomi.data.anime.TwAniList
import io.kotest.matchers.shouldBe
import org.junit.jupiter.api.Test
import java.time.LocalDate

/** Tachiyomi Web: titles fold as on the server (server/anilist.mjs, covergame.mjs), or air times find no show. */
class TwAniListTest {

    @Test
    fun `titles fold like the server's`() {
        TwAniList.fold("Pokémon: Horizons (Dub)") shouldBe "pokemon horizons"
        TwAniList.fold("Re:ZERO -Starting Life- [Uncensored]") shouldBe "re zero starting life"
        TwAniList.fold("葬送のフリーレン") shouldBe TwAniList.fold("葬送のフリーレン ")
    }

    @Test
    fun `times read well`() {
        TwAniList.inText(30 * 60_000L, 0) shouldBe "in 30 minutes"
        TwAniList.inText(47 * 3600_000L, 0) shouldBe "in 47 hours"
        TwAniList.inText(3 * 86400_000L + 3600_000L, 0) shouldBe "in 3 days"
        TwAniList.inText(0, 3600_000L) shouldBe "1 hour ago"
    }

    @Test
    fun `the season after fall is next winter`() {
        val fall = TwAniList.seasonOf(LocalDate.of(2026, 12, 25))
        TwAniList.seasonName(fall) shouldBe "Fall 2026"
        TwAniList.seasonName(fall + 1) shouldBe "Winter 2027"
    }
}
