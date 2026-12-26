package eu.kanade.tachiyomi.data.anime

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneOffset

class TwDaysTest {
    @Test
    fun `habits count hours, weekdays from Monday and the busiest day`() {
        fun at(day: Int, hour: Int) = LocalDateTime.of(2026, 12, day, hour, 5).toInstant(ZoneOffset.UTC).toEpochMilli()
        // the 20th is a Sunday
        val h = TwDays.habits(listOf(at(20, 21), at(20, 21), at(21, 9), 0), ZoneOffset.UTC)
        assertEquals(listOf(21, 6), listOf(h.hour, h.weekday))
        assertEquals(LocalDate.of(2026, 12, 20) to 2, h.best)
        assertEquals(null, TwDays.habits(emptyList()).best)
    }

    @Test
    fun `a streak goes on while today isn't over, and the longest is kept`() {
        assertEquals(3 to 3, TwDays.streak(setOf(7, 8, 9), 10))
        assertEquals(1 to 2, TwDays.streak(setOf(4, 5, 10), 10))
        assertEquals(0 to 2, TwDays.streak(setOf(4, 5), 10))
        assertEquals(0 to 0, TwDays.streak(emptySet(), 10))
    }

    @Test
    fun `genres are counted whatever their capitals, once for each series`() {
        assertEquals(listOf("Action" to 5, "Drama" to 2), TwDays.byGenre(listOf(listOf("Action", "action ") to 3, listOf("ACTION", "Drama", "") to 2, listOf("Horror") to 0)))
    }

    @Test
    fun `a trip takes one chapter of each in turn until the time is full`() {
        assertEquals(listOf(2, 1), TwDays.fillTrip(listOf(10L to 9, 10L to 9), 30))
        assertEquals(listOf(1, 2), TwDays.fillTrip(listOf(10L to 1, 10L to 2), 1000))
        assertEquals(20L, TwDays.pace(listOf(1, 2), listOf(10, 20, 90)))
        assertEquals(2L, TwDays.pace(listOf(1, 2, 900), listOf(10)))
    }
}
