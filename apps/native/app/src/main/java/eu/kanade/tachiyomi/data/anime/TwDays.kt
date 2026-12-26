package eu.kanade.tachiyomi.data.anime

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** Tachiyomi Web: when you read and what fits in the time you have, as the website counts it (src/lib/days.ts, trip.ts, timeLeft.ts). */
object TwDays {
    /** How often in each hour and on each weekday (from Monday), and the busiest day. */
    class Habits(val hours: List<Int>, val weekdays: List<Int>, val best: Pair<LocalDate, Int>?) {
        val hour get() = hours.indexOf(hours.max())
        val weekday get() = weekdays.indexOf(weekdays.max())
    }

    fun habits(times: List<Long>, zone: ZoneId = ZoneId.systemDefault()): Habits {
        val hours = IntArray(24)
        val weekdays = IntArray(7)
        val days = HashMap<LocalDate, Int>()
        for (t in times) {
            if (t <= 0) continue
            val d = Instant.ofEpochMilli(t).atZone(zone)
            hours[d.hour]++
            weekdays[d.dayOfWeek.value - 1]++
            days.merge(d.toLocalDate(), 1, Int::plus)
        }
        // of equally busy days, the latest
        val best = days.entries.maxWithOrNull(compareBy({ it.value }, { it.key }))
        return Habits(hours.toList(), weekdays.toList(), best?.toPair())
    }

    /** Days in a row up to [today], and the most there ever were. Today not done yet doesn't break it. [days]: day numbers. */
    fun streak(days: Set<Long>, today: Long): Pair<Int, Int> {
        fun run(from: Long, step: Int): Int {
            var n = 0
            while (from + n * step in days) n++
            return n
        }
        return run(if (today in days) today else today - 1, -1) to (days.filter { it - 1 !in days }.maxOfOrNull { run(it, 1) } ?: 0)
    }

    /** How many chapters and episodes of each genre, the most first. A series counts in each of its genres. */
    fun byGenre(series: List<Pair<List<String>, Int>>): List<Pair<String, Int>> {
        val names = HashMap<String, String>()
        val count = HashMap<String, Int>()
        for ((genres, n) in series) {
            // the sources write the same genre in different ways
            for ((key, name) in genres.map { it.trim() }.filter { it.isNotEmpty() }.distinctBy { it.lowercase() }.map { it.lowercase() to it }) {
                names.putIfAbsent(key, name)
                count.merge(key, n, Int::plus)
            }
        }
        return count.filterValues { it > 0 }.map { (k, n) -> names.getValue(k) to n }.sortedWith(compareByDescending<Pair<String, Int>> { it.second }.thenBy { it.first })
    }

    /** The middle value: one chapter left open for an hour doesn't count for much. */
    fun median(list: List<Long>): Long {
        val s = list.sorted()
        return if (s.isEmpty()) 0 else (s[(s.size - 1) / 2] + s[s.size / 2]) / 2
    }

    /** Your usual time for one: this series' own when a few are known, else all of them. */
    fun pace(own: List<Long>, all: List<Long>) = median(if (own.size >= 3) own else all)

    /** What to take on a trip of [ms]: how many of each series ([each]: ms for one, and how many there are), one of each in turn. */
    fun fillTrip(list: List<Pair<Long, Int>>, ms: Long): List<Int> {
        val out = IntArray(list.size)
        var left = ms
        var any = true
        while (any && left > 0) {
            any = false
            for ((i, x) in list.withIndex()) {
                val (each, count) = x
                if (left <= 0) break
                if (out[i] >= count || each <= 0) continue
                out[i]++
                left -= each
                any = true
            }
        }
        return out.toList()
    }
}
