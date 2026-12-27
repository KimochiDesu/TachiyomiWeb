package tachiyomiweb

import exh.util.looksLikeStrip
import io.kotest.matchers.shouldBe
import org.junit.jupiter.api.Test

/** Tachiyomi Web: a long strip told by its pages, the same as on the website (test/longstrip.test.mjs). */
class LongStripTest {

    @Test
    fun `two tall pages and more than half`() {
        looksLikeStrip(listOf(false, true, true)) shouldBe true
        looksLikeStrip(listOf(true)) shouldBe false
        looksLikeStrip(listOf(false, false, true, true)) shouldBe false
        looksLikeStrip(emptyList()) shouldBe false
    }
}
