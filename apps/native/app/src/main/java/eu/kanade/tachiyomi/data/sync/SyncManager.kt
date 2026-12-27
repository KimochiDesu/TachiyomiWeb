package eu.kanade.tachiyomi.data.sync

import android.content.Context
import android.net.Uri
import app.cash.sqldelight.async.coroutines.awaitAsList
import app.cash.sqldelight.async.coroutines.awaitAsOne
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.backup.create.BackupCreator
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebFeed
import eu.kanade.tachiyomi.data.backup.create.BackupOptions
import eu.kanade.tachiyomi.data.backup.models.Backup
import eu.kanade.tachiyomi.data.backup.models.BackupChapter
import eu.kanade.tachiyomi.data.backup.models.BackupManga
import eu.kanade.tachiyomi.data.backup.restore.BackupRestoreJob
import eu.kanade.tachiyomi.data.backup.restore.RestoreOptions
import eu.kanade.tachiyomi.data.backup.restore.restorers.MangaRestorer
import eu.kanade.tachiyomi.data.sync.service.GoogleDriveSyncService
import eu.kanade.tachiyomi.data.sync.service.SyncData
import eu.kanade.tachiyomi.data.sync.service.SyncYomiSyncService
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebSearches
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebSyncCheck
import eu.kanade.tachiyomi.data.sync.service.readSince
import kotlinx.serialization.json.Json
import kotlinx.serialization.protobuf.ProtoBuf
import logcat.LogPriority
import logcat.logcat
import tachiyomi.core.common.util.system.logcat
import tachiyomi.data.Chapters
import tachiyomi.data.Database
import tachiyomi.data.manga.MangaMapper.mapManga
import tachiyomi.domain.category.interactor.GetCategories
import tachiyomi.domain.manga.interactor.SetCustomMangaInfo
import tachiyomi.domain.manga.model.CustomMangaInfo
import tachiyomi.domain.manga.model.Manga
import tachiyomi.source.local.isLocal
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.File
import java.io.IOException
import java.util.Date
import kotlin.system.measureTimeMillis

/**
 * A manager to handle synchronization tasks in the app, such as updating
 * sync preferences and performing synchronization with a remote server.
 *
 * @property context The application context.
 */
class SyncManager(
    private val context: Context,
    private val database: Database = Injekt.get(),
    private val syncPreferences: SyncPreferences = Injekt.get(),
    private var json: Json = Json {
        encodeDefaults = true
        ignoreUnknownKeys = true
    },
    private val getCategories: GetCategories = Injekt.get(),
) {
    private val backupCreator: BackupCreator = BackupCreator(context, false)
    private val notifier: SyncNotifier = SyncNotifier(context)
    private val mangaRestorer: MangaRestorer = MangaRestorer()
    private val setCustomMangaInfo: SetCustomMangaInfo = Injekt.get()

    enum class SyncService(val value: Int) {
        NONE(0),
        SYNCYOMI(1),
        GOOGLE_DRIVE(2),
        ;

        companion object {
            fun fromInt(value: Int) = entries.firstOrNull { it.value == value } ?: NONE
        }
    }

    private companion object {
        /** A quick automatic sync is allowed this long after the last full one. */
        const val FULL_SYNC_EVERY = 6 * 60 * 60 * 1000L

        /** Settings that are this device's sync bookkeeping: never taken from a sync. */
        val SYNC_STATE_KEYS = setOf(
            "sync_etag",
            "tw_feed_synced",
            "tw_searches_synced",
            "tw_sync_account",
            "sync_client_host",
            "sync_service",
            "sync_interval",
        )
    }

    /**
     * Syncs data with a sync service.
     *
     * This function retrieves local data (favorites, manga, extensions, and categories)
     * from the database using the BackupManager, then synchronizes the data with a sync service.
     */
    /**
     * Tachiyomi Web: [manual] is a sync the user started (Sync now). Automatic ones (opening the app, reading)
     * run quietly: no "sync complete" or library-update notifications, only errors.
     */
    suspend fun syncData(manual: Boolean = true) {
        // Tachiyomi Web: the sync counts from when it started, so changes made elsewhere while it runs are
        // newer than it (SY took the time at the end, which could treat those as removed here)
        val syncStartedAt = Date().time
        // Tachiyomi Web: get the whole library once more, for the history older versions of the app left out
        if (!syncPreferences.outsideLibrarySynced.get()) syncPreferences.lastSyncEtag.set("")
        // Tachiyomi Web: an automatic sync with nothing to do (no change here since the last sync, and none on the
        // server) stops here, without building the library copy: most syncs on opening the app are like that
        if (!manual && quickSyncPossible()) {
            logcat(LogPriority.DEBUG) { "Sync: nothing changed on either side" }
            syncPreferences.synced(syncStartedAt)
            syncPreferences.lastSyncError.set("")
            return
        }
        // Reset isSyncing in case it was left over or failed syncing during restore.
        database.transaction {
            database.mangasQueries.resetIsSyncing()
            database.chaptersQueries.resetIsSyncing()
            database.categoriesQueries.resetIsSyncing()
        }

        val syncOptions = syncPreferences.getSyncSettings()
        // Tachiyomi Web: this phone's own files (books, CBZ) stay on it, their names too
        val toServer = SyncService.fromInt(syncPreferences.syncService.get()) == SyncService.SYNCYOMI
        val databaseManga = getAllMangaThatNeedsSync().filterNot { toServer && it.isLocal() }

        val backupOptions = BackupOptions(
            libraryEntries = syncOptions.libraryEntries,
            categories = syncOptions.categories,
            chapters = syncOptions.chapters,
            tracking = syncOptions.tracking,
            history = syncOptions.history,
            extensionStores = syncOptions.extensionStores,
            appSettings = syncOptions.appSettings,
            sourceSettings = syncOptions.sourceSettings,
            privateSettings = syncOptions.privateSettings,

            // SY -->
            customInfo = syncOptions.customInfo,
            readEntries = syncOptions.readEntries,
            savedSearches = syncOptions.savedSearches,
            // SY <--
        )

        logcat(LogPriority.DEBUG) { "Begin create backup" }
        val backupManga = backupCreator.backupMangas(databaseManga, backupOptions)
        val backup = Backup(
            backupManga = backupManga,
            backupCategories = backupCreator.backupCategories(backupOptions),
            backupSources = backupCreator.backupSources(backupManga),
            backupPreferences = backupCreator.backupAppPreferences(backupOptions),
            backupSourcePreferences = backupCreator.backupSourcePreferences(backupOptions),
            backupExtensionStores = backupCreator.backupExtensionStores(backupOptions),

            // SY -->
            backupSavedSearches = backupCreator.backupSavedSearches(backupOptions),
            // SY <--
            backupFeeds = TachiyomiWebFeed.local(),
            hasFeeds = true,
            hasSearches = syncOptions.savedSearches,
        )
        logcat(LogPriority.DEBUG) { "End create backup" }

        // Create the SyncData object
        val syncData = SyncData(
            deviceId = syncPreferences.uniqueDeviceID(),
            backup = backup,
        )

        // Handle sync based on the selected service
        val syncService = when (val syncService = SyncService.fromInt(syncPreferences.syncService.get())) {
            SyncService.SYNCYOMI -> {
                SyncYomiSyncService(
                    context,
                    json,
                    syncPreferences,
                    notifier,
                    quiet = !manual,
                )
            }

            SyncService.GOOGLE_DRIVE -> {
                GoogleDriveSyncService(context, json, syncPreferences)
            }

            else -> {
                logcat(LogPriority.ERROR) { "Invalid sync service type: $syncService" }
                null
            }
        }

        val remoteBackup = syncService?.doSync(syncData)
        if (remoteBackup != null) {
            syncPreferences.lastFullSync.set(syncStartedAt)
            syncPreferences.outsideLibrarySynced.set(true)
            syncPreferences.lastSyncError.set("")
        }

        if (remoteBackup == null) {
            logcat(LogPriority.DEBUG) { "Skip restore due to network issues" }
            // should we call showSyncError?
            return
        }

        // Tachiyomi Web: the saved searches both sides now have (before the feed, which shows some of them)
        if (syncOptions.savedSearches) TachiyomiWebSearches.apply(remoteBackup.backupSavedSearches)

        // Tachiyomi Web: the feed both sides now have; this app's is made to match it below
        TachiyomiWebFeed.remember(remoteBackup.backupFeeds)
        if (remoteBackup.backupFeeds.map { it.key } != syncData.backup?.backupFeeds.orEmpty().map { it.key }) {
            TachiyomiWebFeed.apply(remoteBackup.backupFeeds, remoteBackup.backupSavedSearches)
        }

        if (remoteBackup === syncData.backup) {
            // nothing changed
            logcat(LogPriority.DEBUG) { "Skip restore due to remote was overwrite from local" }
            syncPreferences.synced(syncStartedAt)
            return
        }

        // Stop the sync early if the remote backup is null or empty
        if (remoteBackup.backupManga.isEmpty() && remoteBackup.backupCategories.isEmpty() && remoteBackup.backupSources.isEmpty()) {
            notifier.syncFailed("No data found on remote server.", quiet = !manual)
            return
        }

        // Tachiyomi Web: SY skipped restoring on the first sync of a device that already had a library.
        // The server's library (from the website) then never reached it, and the next sync, sending only
        // this device's library, would remove the rest from the server. Apply the merged library here too.

        applyRemovals(remoteBackup, syncService?.customInfoCleared.orEmpty())

        val (filteredFavorites, nonFavorites) = filterFavoritesAndNonFavorites(remoteBackup)
        updateNonFavorites(nonFavorites)
        val toRestore = filteredFavorites + readElsewhere(nonFavorites)

        // Tachiyomi Web: your server doesn't keep settings, so the merged ones are only this device's from the
        // start of the sync, and applying them would undo every change since: the sync's own position
        // (sync_etag) among them, which made every sync download the whole library again. Other sync services
        // keep settings, but never this device's sync bookkeeping.
        val syncsSettings = syncPreferences.syncService.get() != SyncService.SYNCYOMI.value
        val remotePreferences = if (syncsSettings) {
            remoteBackup.backupPreferences.filterNot { it.key in SYNC_STATE_KEYS }
        } else {
            emptyList()
        }
        val remoteSourcePreferences = if (syncsSettings) remoteBackup.backupSourcePreferences else emptyList()

        val newSyncData = backup.copy(
            backupManga = toRestore,
            backupCategories = remoteBackup.backupCategories,
            backupSources = remoteBackup.backupSources,
            backupPreferences = remotePreferences,
            backupSourcePreferences = remoteSourcePreferences,
            backupExtensionStores = remoteBackup.backupExtensionStores,

            // SY -->
            backupSavedSearches = remoteBackup.backupSavedSearches,
            // SY <--
        )

        val hasMangaChanges = toRestore.isNotEmpty()
        val hasCategoryChanges = remoteBackup.backupCategories != backup.backupCategories
        val hasSourceChanges = remoteBackup.backupSources != backup.backupSources
        val hasPreferenceChanges = remotePreferences.isNotEmpty() && remotePreferences != backup.backupPreferences
        val hasSourcePreferenceChanges = remoteSourcePreferences.isNotEmpty() &&
            remoteSourcePreferences != backup.backupSourcePreferences
        val hasExtensionRepoChanges = remoteBackup.backupExtensionStores != backup.backupExtensionStores
        val hasSavedSearchChanges = remoteBackup.backupSavedSearches != backup.backupSavedSearches

        if (!hasMangaChanges && !hasCategoryChanges && !hasSourceChanges &&
            !hasPreferenceChanges && !hasSourcePreferenceChanges &&
            !hasExtensionRepoChanges && !hasSavedSearchChanges
        ) {
            // update the sync timestamp
            syncPreferences.synced(syncStartedAt)
            return
        }

        if (syncOptions.categories) {
            val mergedUids = newSyncData.backupCategories.map { it.uid }.toSet()
            val mergedNames = newSyncData.backupCategories.map { it.name }.toSet()
            val localCategories = getCategories.await().filterNot { it.id == 0L } // Exclude system category
            val categoriesToDelete = localCategories.filter {
                it.uid !in mergedUids && it.name !in mergedNames
            }
            if (categoriesToDelete.isNotEmpty()) {
                database.transaction {
                    categoriesToDelete.forEach {
                        database.categoriesQueries.delete(it.id)
                    }
                }
            }
        }

        val backupUri = writeSyncDataToCache(context, newSyncData)
        logcat(LogPriority.DEBUG) { "Got Backup Uri: $backupUri" }
        if (backupUri != null) {
            BackupRestoreJob.start(
                context,
                backupUri,
                sync = true,
                quiet = !manual,
                options = RestoreOptions(
                    appSettings = syncOptions.appSettings,
                    sourceSettings = syncOptions.sourceSettings,
                    libraryEntries = syncOptions.libraryEntries,
                    categories = syncOptions.categories,
                    extensionStores = syncOptions.extensionStores,
                    // SY -->
                    savedSearches = syncOptions.savedSearches,
                    // SY <--
                ),
            )

            // Tachiyomi Web: the sync time is recorded once the restore has finished (BackupRestoreJob)
            syncPreferences.pendingSyncTimestamp.set(syncStartedAt)
        } else {
            logcat(LogPriority.ERROR) { "Failed to write sync data to file" }
        }
    }

    private fun writeSyncDataToCache(context: Context, backup: Backup): Uri? {
        val cacheFile = File(context.cacheDir, "tachiyomi_sync_data.proto.gz")
        return try {
            cacheFile.outputStream().use { output ->
                output.write(ProtoBuf.encodeToByteArray(Backup.serializer(), backup))
                Uri.fromFile(cacheFile)
            }
        } catch (e: IOException) {
            logcat(LogPriority.ERROR, throwable = e) { "Failed to write sync data to cache" }
            null
        }
    }

    /**
     * Retrieves all manga from the local database.
     *
     * @return a list of all manga stored in the database
     */
    private suspend fun getAllMangaFromDB(): List<Manga> {
        return database.mangasQueries
            .getAllManga(::mapManga)
            .awaitAsList()
    }

    /**
     * Tachiyomi Web: true when nothing changed here since the last sync and your server's library is the one this
     * device has. Changes it can't see (a deleted category, tracking) are sent by the next full sync, at the
     * latest [FULL_SYNC_EVERY] after the last one, or with any other change, or by Sync now.
     */
    private suspend fun quickSyncPossible(): Boolean {
        if (SyncService.fromInt(syncPreferences.syncService.get()) != SyncService.SYNCYOMI) return false
        val last = syncPreferences.lastSyncTimestamp.get()
        val etag = syncPreferences.lastSyncEtag.get()
        if (last == 0L || etag.isEmpty() || syncPreferences.pendingSyncTimestamp.get() != 0L) return false
        if (System.currentTimeMillis() - syncPreferences.lastFullSync.get() > FULL_SYNC_EVERY) return false
        val seconds = last / 1000
        val changed = database.mangasQueries.countChangedSince(seconds).awaitAsOne() +
            database.chaptersQueries.countChangedSince(seconds, last).awaitAsOne() +
            database.categoriesQueries.countChangedSince(seconds).awaitAsOne() +
            database.historyQueries.countReadSince(Date(last), Date(-last)).awaitAsOne()
        if (changed > 0) return false
        if (syncPreferences.getSyncSettings().savedSearches && TachiyomiWebSearches.changed()) return false
        return TachiyomiWebSyncCheck.serverUnchanged(syncPreferences.clientHost.get(), syncPreferences.clientAPIKey.get(), etag)
    }

    /** Tachiyomi Web: takes out here what was removed on another device: history, and custom info. */
    private suspend fun applyRemovals(merged: Backup, customInfoCleared: Set<Pair<Long, String>>) {
        val withRemovals = merged.backupManga.filter { m -> m.history.any { it.removedAt > 0 } }
        if (withRemovals.isEmpty() && customInfoCleared.isEmpty()) return
        val ids = getAllMangaFromDB().associate { (it.source to it.url) to it.id }
        database.transaction {
            for (m in withRemovals) {
                val id = ids[m.source to m.url] ?: continue
                for (h in m.history) {
                    if (h.removedAt <= 0) continue
                    database.historyQueries.removeSyncedHistory(
                        removed = Date(-h.removedAt),
                        removedAt = Date(h.removedAt),
                        mangaId = id,
                        chapterUrl = h.url,
                    )
                }
            }
        }
        for (key in customInfoCleared) ids[key]?.let { setCustomMangaInfo.set(CustomMangaInfo(id = it, title = null)) }
    }

    /** Tachiyomi Web: the series outside the library that were read on another device since this one knew. */
    private suspend fun readElsewhere(nonFavorites: List<BackupManga>): List<BackupManga> {
        if (nonFavorites.none { it.history.isNotEmpty() }) return emptyList()
        val ids = getAllMangaFromDB().associate { (it.source to it.url) to it.id }
        val known = database.historyQueries.getOutsideLibrary().awaitAsList().groupBy { it.manga_id }
        return nonFavorites.filter { m ->
            val here = known[ids[m.source to m.url]].orEmpty()
            readSince(m, here.associate { it.url to (it.last_read?.time ?: 0L) })
        }
    }

    private suspend fun getAllMangaThatNeedsSync(): List<Manga> {
        return database.mangasQueries
            .getMangasWithFavoriteTimestamp(::mapManga)
            .awaitAsList()
    }

    private suspend fun isMangaDifferent(localManga: Manga, remoteManga: BackupManga): Boolean {
        val localChapters = database.chaptersQueries.getChaptersByMangaId(localManga.id, 0).awaitAsList()
        val localCategories = getCategories.await(localManga.id).map { it.order }

        if (areChaptersDifferent(localChapters, remoteManga.chapters)) {
            return true
        }

        if (localManga.version != remoteManga.version) {
            return true
        }

        if (localCategories.toSet() != remoteManga.categories.toSet()) {
            return true
        }

        return false
    }

    private fun areChaptersDifferent(localChapters: List<Chapters>, remoteChapters: List<BackupChapter>): Boolean {
        val localChapterMap = localChapters.associateBy { it.url }
        val remoteChapterMap = remoteChapters.associateBy { it.url }

        if (localChapterMap.size != remoteChapterMap.size) {
            return true
        }

        for ((url, localChapter) in localChapterMap) {
            val remoteChapter = remoteChapterMap[url]

            // If a matching remote chapter doesn't exist, or the version numbers are different, consider them different
            if (remoteChapter == null || localChapter.version != remoteChapter.version) {
                return true
            }
        }

        return false
    }

    /**
     * Filters the favorite and non-favorite manga from the backup and checks
     * if the favorite manga is different from the local database.
     * @param backup the Backup object containing the backup data.
     * @return a Pair of lists, where the first list contains different favorite manga
     * and the second list contains non-favorite manga.
     */
    private suspend fun filterFavoritesAndNonFavorites(backup: Backup): Pair<List<BackupManga>, List<BackupManga>> {
        val favorites = mutableListOf<BackupManga>()
        val nonFavorites = mutableListOf<BackupManga>()
        val logTag = "filterFavoritesAndNonFavorites"

        val elapsedTimeMillis = measureTimeMillis {
            val databaseManga = getAllMangaFromDB()
            val localMangaMap = databaseManga.associateBy {
                Pair(it.source, it.url)
            }

            logcat(LogPriority.DEBUG, logTag) { "Starting to filter favorites and non-favorites from backup data." }

            backup.backupManga.forEach { remoteManga ->
                val compositeKey = Pair(remoteManga.source, remoteManga.url)
                val localManga = localMangaMap[compositeKey]
                when {
                    // Checks if the manga is in favorites and needs updating or adding
                    remoteManga.favorite -> {
                        if (localManga == null || isMangaDifferent(localManga, remoteManga)) {
                            logcat(LogPriority.DEBUG, logTag) { "Adding to favorites: ${remoteManga.title}" }
                            favorites.add(remoteManga)
                        } else {
                            logcat(LogPriority.DEBUG, logTag) { "Already up-to-date favorite: ${remoteManga.title}" }
                        }
                    }
                    // Handle non-favorites
                    !remoteManga.favorite -> {
                        logcat(LogPriority.DEBUG, logTag) { "Adding to non-favorites: ${remoteManga.title}" }
                        nonFavorites.add(remoteManga)
                    }
                }
            }
        }

        val minutes = elapsedTimeMillis / 60000
        val seconds = (elapsedTimeMillis % 60000) / 1000
        logcat(LogPriority.DEBUG, logTag) {
            "Filtering completed in ${minutes}m ${seconds}s. Favorites found: ${favorites.size}, " +
                "Non-favorites found: ${nonFavorites.size}"
        }

        return Pair(favorites, nonFavorites)
    }

    /**
     * Updates the non-favorite manga in the local database with their favorite status from the backup.
     * @param nonFavorites the list of non-favorite BackupManga objects from the backup.
     */
    private suspend fun updateNonFavorites(nonFavorites: List<BackupManga>) {
        val localMangaList = getAllMangaFromDB()

        val localMangaMap = localMangaList.associateBy { Pair(it.source, it.url) }

        nonFavorites.forEach { nonFavorite ->
            val key = Pair(nonFavorite.source, nonFavorite.url)
            localMangaMap[key]?.let { localManga ->
                if (localManga.favorite != nonFavorite.favorite) {
                    val updatedManga = localManga.copy(favorite = nonFavorite.favorite)
                    mangaRestorer.updateManga(updatedManga)
                }
            }
        }
    }
}
