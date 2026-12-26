package eu.kanade.tachiyomi.data.anime

import tachiyomi.domain.manga.model.MangaCover
import tachiyomi.domain.updates.interactor.GetUpdates
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/** Tachiyomi Web: the series with new chapters or episodes: the Today page and the "New for you" widget. */
object TwFresh {
    /** [manga] or [anime], whichever it is. */
    class Item(val title: String, val sub: String, val at: Long, val manga: MangaCover? = null, val anime: AnimeRec? = null)

    suspend fun load(since: Long, nsfw: Boolean = TwNsfw.on.value): List<Item> {
        val shown = TwNsfw.now(nsfw)
        fun count(n: Int, what: String, one: String) = if (n == 1) one else "$n new ${what}s"
        val chapters = Injekt.get<GetUpdates>().await(read = false, after = since).filter { shown.manga(it.mangaId, it.sourceId) }.groupBy { it.mangaId }.values.map { list ->
            val x = list.maxBy { it.dateFetch }
            Item(x.mangaTitle, count(list.size, "chapter", x.chapterName), x.dateFetch, manga = x.coverData)
        }
        val episodes = AnimeLibrary.shownLibrary(nsfw).mapNotNull { a ->
            // all of a show that was only just added is new, and isn't news
            val list = AnimeLibrary.db.episodes(a.id).filter { !it.seen && it.dateFetch > since && it.dateFetch > a.dateAdded + 60_000 }
            val e = list.maxByOrNull { it.dateFetch } ?: return@mapNotNull null
            Item(a.title, count(list.size, "episode", AnimeLibrary.label(e)), e.dateFetch, anime = a)
        }
        return (chapters + episodes).sortedByDescending { it.at }
    }
}
