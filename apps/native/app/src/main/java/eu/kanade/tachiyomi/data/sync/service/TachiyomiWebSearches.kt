package eu.kanade.tachiyomi.data.sync.service

import app.cash.sqldelight.async.coroutines.awaitAsList
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.backup.models.BackupSavedSearch
import eu.kanade.tachiyomi.data.backup.restore.restorers.SavedSearchRestorer
import tachiyomi.data.Database
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: saved searches deleted on one side stay deleted on both. SY's sync only ever adds them, so a
 * deleted one came back from the other side. As with the feed ([TachiyomiWebFeed]), each side is compared with
 * the searches as they were after the last sync ([SyncPreferences.searchesSynced]).
 */
object TachiyomiWebSearches {

    private val prefs by lazy { Injekt.get<SyncPreferences>() }
    private val database by lazy { Injekt.get<Database>() }

    private fun key(source: Long, name: String) = "$source|$name"
    private val BackupSavedSearch.key get() = key(source, name)

    fun merge(local: List<BackupSavedSearch>, remote: List<BackupSavedSearch>): List<BackupSavedSearch> {
        val base = prefs.searchesSynced.get()
        val here = local.map { it.key }.toSet()
        val there = remote.map { it.key }.toSet()
        return (
            local.filter { it.key in there || it.key !in base } +
                remote.filter { it.key !in here && it.key !in base }
            ).distinctBy { it.key }
    }

    /** Makes this app's saved searches match [target], and remembers them for the next merge. */
    suspend fun apply(target: List<BackupSavedSearch>) {
        val wanted = target.map { it.key }.toSet()
        val gone = database.saved_searchQueries.selectAll().awaitAsList().filter { key(it.source, it.name) !in wanted }
        if (gone.isNotEmpty()) {
            database.transaction { gone.forEach { database.saved_searchQueries.deleteById(it._id) } }
        }
        SavedSearchRestorer(database).restoreSavedSearches(target)
        prefs.searchesSynced.set(wanted)
    }

    /** Whether one was added or deleted here since the last sync. */
    suspend fun changed(): Boolean =
        database.saved_searchQueries.selectNamesAndSources().awaitAsList().map { key(it.source, it.name) }.toSet() !=
            prefs.searchesSynced.get()
}
