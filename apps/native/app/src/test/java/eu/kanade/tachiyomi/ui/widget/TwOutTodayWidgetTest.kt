package eu.kanade.tachiyomi.ui.widget

import io.kotest.matchers.shouldBe
import org.junit.jupiter.api.Test

class TwOutTodayWidgetTest {
    @Test
    fun `the big panel is the next episode, else the last one that aired`() {
        TwOutTodayWidget.lead(listOf(10, 20, 30, 0), now = 15) shouldBe 1
        TwOutTodayWidget.lead(listOf(10, 20, 30, 0), now = 40) shouldBe 2
        TwOutTodayWidget.lead(listOf(0, 0), now = 40) shouldBe 0
        TwOutTodayWidget.lead(emptyList(), now = 40) shouldBe 0
    }
}
