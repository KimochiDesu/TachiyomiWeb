package eu.kanade.tachiyomi.data.anime

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import eu.kanade.domain.source.service.SourcePreferences
import eu.kanade.tachiyomi.animesource.model.AnimeFilterList
import eu.kanade.tachiyomi.animesource.model.FetchType
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.data.novel.isNovel
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.model.SManga
import exh.source.MERGED_SOURCE_ID
import exh.source.isEhBasedManga
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import mihon.domain.manga.model.toDomainManga
import mihon.domain.migration.usecases.MigrateMangaUseCase
import mihon.domain.source.interactor.UpdateMangaFromRemote
import tachiyomi.domain.chapter.interactor.GetChaptersByMangaId
import tachiyomi.domain.chapter.model.Chapter
import tachiyomi.domain.chapter.service.ChapterRecognition
import tachiyomi.domain.manga.interactor.GetManga
import tachiyomi.domain.manga.interactor.NetworkToLocalManga
import tachiyomi.domain.manga.model.Manga
import tachiyomi.domain.source.service.SourceManager
import tachiyomi.source.local.isLocal
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.text.Normalizer
import kotlin.math.abs

/**
 * Tachiyomi Web: when a chapter or episode won't load, the same series is looked up on the other installed sources
 * and each close match is checked for that chapter or episode (as the website's src/lib/switchSource.ts does). It
 * can then be opened there this once, or the library entry moves there for good, as Migrate does.
 */
object TwSwitchSource {

    enum class Check { CHECKING, YES, NO, FAILED }

    /** The series on another source: [manga] or [anime] is set. */
    class Found(
        val sourceId: Long,
        val sourceName: String,
        val title: String,
        val cover: String?,
        /** the same title (ignoring case and punctuation), not just a similar one */
        val exact: Boolean,
        val manga: SManga? = null,
        val anime: SAnime? = null,
    ) {
        val key get() = "$sourceId"

        /** whether it has the chapter or episode */
        var check by mutableStateOf(Check.CHECKING)

        /** the highest number it has, when it doesn't have the one asked for */
        var newest by mutableStateOf<Double?>(null)
    }

    private const val SEARCH_TIMEOUT = 25_000L
    private const val CHECK_TIMEOUT = 30_000L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Extensions may block without noticing they were cancelled: they're left to finish by themselves. */
    private suspend fun <T> limited(ms: Long, block: suspend () -> T): T {
        val job = scope.async { block() }
        try {
            return withTimeout(ms) { job.await() }
        } catch (e: TimeoutCancellationException) {
            throw IllegalStateException("No answer in time")
        } finally {
            job.cancel()
        }
    }

    private val punctuation = Regex("[^\\p{L}\\p{N}]+")

    private fun norm(t: String) = Normalizer.normalize(t, Normalizer.Form.NFKC).lowercase()
        .replace(Regex("[’‘`´]"), "'").replace(punctuation, " ").trim()

    /** How alike two titles are: 2 the same, 1 one contains the other, 0 not alike. */
    private fun likeness(a: String, b: String): Int {
        val x = norm(a)
        val y = norm(b)
        return when {
            x.isEmpty() || y.isEmpty() -> 0
            x == y -> 2
            x.length > 3 && y.length > 3 && (x in y || y in x) -> 1
            else -> 0
        }
    }

    private fun <T> best(hits: List<T>, titles: List<String>, title: (T) -> String): Pair<T, Int>? = hits
        .map { h -> h to titles.maxOf { likeness(it, title(h)) } }
        .filter { it.second > 0 }
        .maxByOrNull { it.second }

    // ---------- manga ----------

    /** Whether other sources can have this manga (not a local one or a gallery). */
    fun canSwitch(m: Manga?): Boolean = m != null && !m.isLocal() && !m.isEhBasedManga()

    fun mangaSources(skip: Long): List<Source> {
        val prefs = Injekt.get<SourcePreferences>()
        val languages = prefs.enabledLanguages.get()
        val disabled = prefs.disabledSources.get()
        return Injekt.get<SourceManager>().getVisibleSources()
            .filter { it.id != skip && !it.isLocal() && it.id != MERGED_SOURCE_ID && isNovel(it.id) == isNovel(skip) && (it.lang in languages || isNovel(it.id)) && "${it.id}" !in disabled }
    }

    suspend fun search(source: Source, titles: List<String>): Found? {
        val hits = limited(SEARCH_TIMEOUT) { source.getSearchManga(1, titles.first(), source.getFilterList()).mangas }
        val (hit, score) = best(hits, titles) { it.title } ?: return null
        val name = source.name + if (source.lang.isNotBlank() && source.lang != "all") " (${source.lang.uppercase()})" else ""
        return Found(source.id, name, hit.title, hit.thumbnail_url, score == 2, manga = hit)
    }

    // ---------- anime ----------

    fun animeSources(skip: Long) = AnimeSources.entries.value.map { it.source }.filter { it.id != skip }

    suspend fun searchAnime(sourceId: Long, titles: List<String>): Found? {
        val source = AnimeSources.get(sourceId) ?: return null
        val hits = limited(SEARCH_TIMEOUT) {
            source.getSearchAnime(1, titles.first(), runCatching { source.getFilterList() }.getOrDefault(AnimeFilterList())).animes
        }.filter { runCatching { it.fetch_type }.getOrNull() != FetchType.Seasons }
        val (hit, score) = best(hits, titles) { it.title } ?: return null
        val name = source.name + if (source.lang.isNotBlank() && source.lang != "all") " (${source.lang.uppercase()})" else ""
        return Found(source.id, name, hit.title, runCatching { hit.thumbnail_url }.getOrNull(), score == 2, anime = hit)
    }

    // ---------- both ----------

    /** Fills in whether [f] has number [n] (below 0: unknown, any will do). */
    suspend fun check(f: Found, n: Double) {
        try {
            val numbers = limited(CHECK_TIMEOUT) {
                val manga = f.manga
                if (manga != null) {
                    val source = Injekt.get<SourceManager>().get(f.sourceId) ?: error("Source not installed")
                    source.getMangaUpdate(manga, emptyList(), false, true).chapters.map {
                        ChapterRecognition.parseChapterNumber(f.title, it.name, it.chapter_number.toDouble())
                    }
                } else {
                    val source = AnimeSources.get(f.sourceId) ?: error("Source not installed")
                    source.getAnimeEpisodeUpdate(f.anime!!, emptyList(), false, true).episodes.map { it.episode_number.toDouble() }
                }
            }
            val known = numbers.filter { it >= 0 }
            val has = if (n < 0) numbers.isNotEmpty() else known.any { same(it, n) }
            if (!has) f.newest = known.maxOrNull()
            f.check = if (has) Check.YES else Check.NO
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            f.check = Check.FAILED
        } catch (e: LinkageError) {
            // an extension made for another version
            f.check = Check.FAILED
        }
    }

    // sources give numbers as floats: 12.1f isn't 12.1
    private fun same(a: Double, b: Double) = abs(a - b) < 1e-4

    private fun <T> pick(list: List<T>, n: Double, name: String, number: (T) -> Double, title: (T) -> String): T? =
        list.takeIf { n >= 0 }?.find { same(number(it), n) } ?: list.find { norm(title(it)).isNotEmpty() && norm(title(it)) == norm(name) }

    /** The manga on [f]'s source and the chapter there (null when it hasn't got it); [move]: the library entry goes there too. */
    suspend fun openManga(from: Manga, chapter: Chapter, f: Found, move: Boolean): Pair<Long, Long?> = withContext(Dispatchers.IO) {
        val getManga = Injekt.get<GetManga>()
        val target = Injekt.get<NetworkToLocalManga>()(f.manga!!.toDomainManga(f.sourceId))
        Injekt.get<UpdateMangaFromRemote>()(target, fetchDetails = !target.initialized, fetchChapters = true).getOrThrow()
        if (move && target.id != from.id) {
            Injekt.get<MigrateMangaUseCase>()(from, getManga.await(target.id) ?: target, replace = true)
            // it doesn't say when it failed
            if (getManga.await(target.id)?.favorite != true) error("Couldn't move it to ${f.sourceName}")
        }
        val list = Injekt.get<GetChaptersByMangaId>().await(target.id)
        target.id to pick(list, chapter.chapterNumber, chapter.name, { it.chapterNumber }, { it.name })?.id
    }

    /** As [openManga]: the show there, and the episode. */
    suspend fun openAnime(from: AnimeRec, episode: EpisodeRec, f: Found, move: Boolean): Pair<AnimeRec, EpisodeRec?> = withContext(Dispatchers.IO) {
        val target = if (move && from.favorite == 1) {
            AnimeLibrary.migrate(from, f.sourceId, f.anime!!)
        } else {
            AnimeLibrary.upsert(f.sourceId, f.anime!!).also { AnimeLibrary.refresh(it, details = !it.initialized) }
        }
        target to pick(AnimeLibrary.db.episodes(target.id), episode.episodeNumber, episode.name, { it.episodeNumber }, { it.name })
    }
}
