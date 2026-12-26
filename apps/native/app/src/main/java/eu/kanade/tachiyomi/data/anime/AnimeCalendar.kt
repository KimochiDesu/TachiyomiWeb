package eu.kanade.tachiyomi.data.anime

import kotlinx.coroutines.withTimeoutOrNull
import java.text.DateFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Date

/**
 * Tachiyomi Web: when each show in the library is likely to have its next episode, from how often it has come out so
 * far (as the website's src/lib/calendar.ts). Only a guess: shows that ended or are on hiatus, haven't come out for a
 * long while or have too few dated episodes are left out. What airs within a week, AniList knows exactly ([TwAniList]):
 * that replaces the guess.
 */
object AnimeCalendar {

    data class Upcoming(
        val anime: AnimeRec,
        val date: LocalDate,
        /** typical days between episodes */
        val interval: Int,
        /** the latest episode's number, below 0 when unknown */
        val lastNumber: Double,
        /** when it airs, if AniList knows */
        val airs: TwAniList.Airing? = null,
    )

    /** release days used for the gap */
    private const val LOOK_BACK = 12
    private const val MIN_RELEASES = 3
    private const val MAX_GAP = 60

    /** completed, licensed, finished airing, cancelled, on hiatus */
    private val ended = setOf(2, 3, 4, 5, 6)

    fun load(airing: List<TwAniList.Airing> = emptyList(), today: LocalDate = LocalDate.now(), nsfw: Boolean = TwNsfw.on.value): List<Upcoming> {
        val db = AnimeLibrary.db
        val byName = HashMap<String, MutableList<TwAniList.Airing>>()
        airing.filter { dayOf(it.at) >= today }.forEach { x -> x.names.forEach { byName.getOrPut(it) { mutableListOf() } += x } }
        val (exact, guessed) = AnimeLibrary.shownLibrary(nsfw).filter { it.fetchType != "seasons" }.map { it to byName[TwAniList.fold(it.title)] }.partition { it.second != null }
        return (
            exact.flatMap { (a, list) -> list!!.map { Upcoming(a, dayOf(it.at), 7, -1.0, it) } } +
                guessed.map { it.first }.filter { it.status !in ended }.mapNotNull { a -> guess(a, db.episodes(a.id), today) }
            ).sortedWith(compareBy({ it.date }, { it.airs?.at ?: Long.MAX_VALUE }, { it.anime.title.lowercase() }))
    }

    /** What comes out today, with what to say about it: the Today page and the widget. */
    suspend fun outToday(nsfw: Boolean = TwNsfw.on.value): List<Pair<Upcoming, String>> {
        val airing = withTimeoutOrNull(5000) { runCatching { TwAniList.airing() }.getOrNull() }.orEmpty()
        val now = System.currentTimeMillis()
        return load(airing, nsfw = nsfw).filter { it.date == LocalDate.now() }.map { u ->
            u to (
                u.airs?.let { "Episode ${it.episode} ${if (it.at > now) "airs" else "aired"} at ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(it.at))}" }
                    ?: "Probably a new episode"
                )
        }
    }

    private fun dayOf(at: Long): LocalDate = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).toLocalDate()

    private fun guess(a: AnimeRec, episodes: List<EpisodeRec>, today: LocalDate): Upcoming? {
        val (interval, last) = pattern(episodes.map { if (it.dateUpload > 0) it.dateUpload else it.dateFetch }) ?: return null
        // more than three episodes and three weeks late: probably over
        if (ChronoUnit.DAYS.between(last, today) > maxOf(3 * interval, 21)) return null
        return Upcoming(a, next(last, interval, today), interval, episodes.maxOf { it.episodeNumber })
    }

    /** The typical gap in days between release days, and the last of them; null when there's too little to go on. */
    internal fun pattern(times: List<Long>): Pair<Int, LocalDate>? {
        val zone = ZoneId.systemDefault()
        val days = times.filter { it > 0 }.map { Instant.ofEpochMilli(it).atZone(zone).toLocalDate() }.distinct().sorted().takeLast(LOOK_BACK)
        if (days.size < MIN_RELEASES) return null
        val gaps = days.zipWithNext { a, b -> ChronoUnit.DAYS.between(a, b).toInt() }.sorted()
        val interval = gaps[gaps.size / 2]
        return if (interval > MAX_GAP) null else interval to days.last()
    }

    /** The next expected day from [today] on. */
    internal fun next(last: LocalDate, interval: Int, today: LocalDate): LocalDate {
        val behind = ChronoUnit.DAYS.between(last, today)
        val k = maxOf(1L, (behind + interval - 1) / interval)
        return last.plusDays(k * interval)
    }

    fun intervalText(days: Int) = when {
        days == 1 -> "daily"
        days == 7 -> "weekly"
        days == 14 -> "every 2 weeks"
        days % 7 == 0 -> "every ${days / 7} weeks"
        days in 28..31 -> "monthly"
        else -> "every $days days"
    }
}
