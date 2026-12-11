package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.backup.models.BackupFeed
import eu.kanade.tachiyomi.data.backup.models.BackupSavedSearch
import tachiyomi.domain.source.model.FeedSavedSearch
import tachiyomi.domain.source.model.SavedSearch
import tachiyomi.domain.source.repository.FeedSavedSearchRepository
import tachiyomi.domain.source.repository.SavedSearchRepository
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: syncs the Browse → Feed tab with the website's feed. SY's own sync leaves the feed out.
 *
 * Both sides can add and remove rows, so the merge compares each side with the feed as it was after the last
 * sync ([SyncPreferences.feedSynced]): a row one side removed since then is removed, a row one side added is
 * added, and the rest is what the server has.
 */
object TachiyomiWebFeed {

    private val prefs by lazy { Injekt.get<SyncPreferences>() }
    private val feeds by lazy { Injekt.get<FeedSavedSearchRepository>() }
    private val savedSearches by lazy { Injekt.get<SavedSearchRepository>() }

    /** This app's feed, in its order. */
    suspend fun local(): List<BackupFeed> {
        val names = mutableMapOf<Long, String?>()
        return feeds.getGlobal().sortedBy { it.id }.mapNotNull { row ->
            val search = row.savedSearch
            if (search == null) {
                BackupFeed(row.source)
            } else {
                val name = names.getOrPut(search) { savedSearches.getById(search)?.name } ?: return@mapNotNull null
                BackupFeed(row.source, name)
            }
        }
    }

    /**
     * The feed after a sync: what the server has, without what this app removed since the last sync, plus what
     * this app added. [remoteHasFeed] is false when the server sent no feed at all (then this app's stays).
     */
    fun merge(local: List<BackupFeed>, remote: List<BackupFeed>, remoteHasFeed: Boolean): List<BackupFeed> {
        if (!remoteHasFeed) return local
        val base = prefs.feedSynced.get()
        val localKeys = local.map { it.key }.toSet()
        val removedHere = base - localKeys
        val merged = remote.filter { it.key !in removedHere }.toMutableList()
        val mergedKeys = merged.map { it.key }.toMutableSet()
        for (feed in local) {
            if (feed.key !in base && mergedKeys.add(feed.key)) merged += feed
        }
        return merged.distinctBy { it.key }
    }

    /** Remembers the feed both sides now have, for the next merge. */
    fun remember(feed: List<BackupFeed>) {
        prefs.feedSynced.set(feed.map { it.key }.toSet())
    }

    /**
     * Makes this app's feed match [target]: removes the rows it doesn't have, adds the ones missing here. A row
     * showing a saved search this app doesn't have yet gets it from [searches] (the sync's saved searches).
     */
    suspend fun apply(target: List<BackupFeed>, searches: List<BackupSavedSearch>) {
        val wanted = target.map { it.key }.toSet()
        val names = mutableMapOf<Long, String?>()
        val present = mutableSetOf<String>()
        for (row in feeds.getGlobal()) {
            val name = row.savedSearch?.let { id -> names.getOrPut(id) { savedSearches.getById(id)?.name } }
            if (row.savedSearch != null && name == null) continue
            val key = BackupFeed(row.source, name).key
            if (key !in wanted || !present.add(key)) feeds.delete(row.id) // gone on the server, or a duplicate
        }
        for (feed in target) {
            if (feed.key in present) continue
            val searchId = feed.savedSearch?.let { name ->
                savedSearches.getBySourceId(feed.source).firstOrNull { it.name == name }?.id
                    ?: searches.firstOrNull { it.source == feed.source && it.name == name }?.let { s ->
                        savedSearches.insert(
                            SavedSearch(
                                id = -1,
                                source = s.source,
                                name = s.name,
                                query = s.query.ifBlank { null },
                                filtersJson = s.filterList.ifBlank { null }?.takeUnless { it == "[]" },
                            ),
                        )
                    }
            }
            if (feed.savedSearch != null && searchId == null) continue // its saved search isn't here
            feeds.insert(FeedSavedSearch(id = -1, source = feed.source, savedSearch = searchId, global = true))
            present += feed.key
        }
    }
}
