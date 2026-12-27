package eu.kanade.domain.sync

import eu.kanade.domain.sync.models.SyncSettings
import eu.kanade.tachiyomi.data.sync.models.SyncTriggerOptions
import tachiyomi.core.common.preference.Preference
import tachiyomi.core.common.preference.PreferenceStore
import java.util.UUID

class SyncPreferences(
    private val preferenceStore: PreferenceStore,
) {
    // Tachiyomi Web: the address of your Tachiyomi Web server (no default)
    val clientHost: Preference<String> = preferenceStore.getString("sync_client_host", "")
    val clientAPIKey: Preference<String> = preferenceStore.getString(Preference.privateKey("sync_client_api_key"), "")

    // Tachiyomi Web: the account this device is signed in to
    val accountName: Preference<String> = preferenceStore.getString("tw_sync_account", "")
    val lastSyncTimestamp: Preference<Long> = preferenceStore.getLong(Preference.appStateKey("last_sync_timestamp"), 0L)

    // Tachiyomi Web: the time of a sync whose library is still being applied; it becomes lastSyncTimestamp
    // once that finishes (BackupRestoreJob), so a failed apply doesn't count as synced
    val pendingSyncTimestamp: Preference<Long> = preferenceStore.getLong(
        Preference.appStateKey("tw_pending_sync_timestamp"),
        0L,
    )

    val lastSyncEtag: Preference<String> = preferenceStore.getString("sync_etag", "")

    // Tachiyomi Web: the last sync that built and compared the whole library (quick ones skip that when neither
    // side changed), and the last sync's error with its time, shown on the More tab
    val lastFullSync: Preference<Long> = preferenceStore.getLong(Preference.appStateKey("tw_last_full_sync"), 0L)
    /** Tachiyomi Web: this app has taken the history of series outside the library; older versions left it out. */
    val outsideLibrarySynced: Preference<Boolean> = preferenceStore.getBoolean(Preference.appStateKey("tw_outside_library_synced"), false)

    // Tachiyomi Web: whether the last sync had the library's novels in it (the server marks its version so, "…-n").
    // Until then one missing on a side was never there, rather than removed.
    val novelsSynced: Preference<Boolean> = preferenceStore.getBoolean(Preference.appStateKey("tw_novels_synced"), false)

    /** The sync that began at [startedAt] is done, its library in place. */
    fun synced(startedAt: Long) {
        lastSyncTimestamp.set(startedAt)
        novelsSynced.set(lastSyncEtag.get().endsWith("-n\""))
    }

    val lastSyncError: Preference<String> = preferenceStore.getString(Preference.appStateKey("tw_last_sync_error"), "")
    val lastSyncErrorAt: Preference<Long> = preferenceStore.getLong(Preference.appStateKey("tw_last_sync_error_at"), 0L)

    // Tachiyomi Web: the saved searches after the last sync (TachiyomiWebSearches)
    val searchesSynced: Preference<Set<String>> = preferenceStore.getStringSet("tw_searches_synced", emptySet())

    // Tachiyomi Web: the Browse → Feed rows after the last sync (TachiyomiWebFeed)
    val feedSynced: Preference<Set<String>> = preferenceStore.getStringSet("tw_feed_synced", emptySet())

    val syncInterval: Preference<Int> = preferenceStore.getInt("sync_interval", 0)
    // Tachiyomi Web: your server is the sync service (SyncManager.SyncService.SYNCYOMI)
    val syncService: Preference<Int> = preferenceStore.getInt("sync_service", 1)

    val googleDriveAccessToken: Preference<String> = preferenceStore.getString(
        Preference.appStateKey("google_drive_access_token"),
        "",
    )

    val googleDriveRefreshToken: Preference<String> = preferenceStore.getString(
        Preference.appStateKey("google_drive_refresh_token"),
        "",
    )

    fun uniqueDeviceID(): String {
        val uniqueIDPreference = preferenceStore.getString(Preference.appStateKey("unique_device_id"), "")

        // Retrieve the current value of the preference
        var uniqueID = uniqueIDPreference.get()
        if (uniqueID.isBlank()) {
            uniqueID = UUID.randomUUID().toString()
            uniqueIDPreference.set(uniqueID)
        }

        return uniqueID
    }

    fun isSyncEnabled(): Boolean {
        // Tachiyomi Web: syncing with the server needs this device to be signed in
        return syncService.get() != 0 && (syncService.get() != 1 || clientAPIKey.get().isNotBlank())
    }

    fun getSyncSettings(): SyncSettings {
        return SyncSettings(
            libraryEntries = preferenceStore.getBoolean("library_entries", true).get(),
            categories = preferenceStore.getBoolean("categories", true).get(),
            chapters = preferenceStore.getBoolean("chapters", true).get(),
            tracking = preferenceStore.getBoolean("tracking", true).get(),
            history = preferenceStore.getBoolean("history", true).get(),
            appSettings = preferenceStore.getBoolean("appSettings", true).get(),
            extensionStores = preferenceStore.getBoolean("extensionRepoSettings", true).get(),
            sourceSettings = preferenceStore.getBoolean("sourceSettings", true).get(),
            privateSettings = preferenceStore.getBoolean("privateSettings", false).get(),

            // SY -->
            customInfo = preferenceStore.getBoolean("customInfo", true).get(),
            readEntries = preferenceStore.getBoolean("readEntries", true).get(),
            savedSearches = preferenceStore.getBoolean("savedSearches", true).get(),
            // SY <--
        )
    }

    fun setSyncSettings(syncSettings: SyncSettings) {
        preferenceStore.getBoolean("library_entries", true).set(syncSettings.libraryEntries)
        preferenceStore.getBoolean("categories", true).set(syncSettings.categories)
        preferenceStore.getBoolean("chapters", true).set(syncSettings.chapters)
        preferenceStore.getBoolean("tracking", true).set(syncSettings.tracking)
        preferenceStore.getBoolean("history", true).set(syncSettings.history)
        preferenceStore.getBoolean("appSettings", true).set(syncSettings.appSettings)
        preferenceStore.getBoolean("extensionRepoSettings", true).set(syncSettings.extensionStores)
        preferenceStore.getBoolean("sourceSettings", true).set(syncSettings.sourceSettings)
        preferenceStore.getBoolean("privateSettings", false).set(syncSettings.privateSettings)

        // SY -->
        preferenceStore.getBoolean("customInfo", true).set(syncSettings.customInfo)
        preferenceStore.getBoolean("readEntries", true).set(syncSettings.readEntries)
        preferenceStore.getBoolean("savedSearches", true).set(syncSettings.savedSearches)
        // SY <--
    }

    fun getSyncTriggerOptions(): SyncTriggerOptions {
        return SyncTriggerOptions(
            syncOnChapterRead = preferenceStore.getBoolean("sync_on_chapter_read", false).get(),
            syncOnChapterOpen = preferenceStore.getBoolean("sync_on_chapter_open", false).get(),
            syncOnAppStart = preferenceStore.getBoolean("sync_on_app_start", false).get(),
            syncOnAppResume = preferenceStore.getBoolean("sync_on_app_resume", false).get(),
        )
    }

    fun setSyncTriggerOptions(syncTriggerOptions: SyncTriggerOptions) {
        preferenceStore.getBoolean("sync_on_chapter_read", false)
            .set(syncTriggerOptions.syncOnChapterRead)
        preferenceStore.getBoolean("sync_on_chapter_open", false)
            .set(syncTriggerOptions.syncOnChapterOpen)
        preferenceStore.getBoolean("sync_on_app_start", false)
            .set(syncTriggerOptions.syncOnAppStart)
        preferenceStore.getBoolean("sync_on_app_resume", false)
            .set(syncTriggerOptions.syncOnAppResume)
    }
}
