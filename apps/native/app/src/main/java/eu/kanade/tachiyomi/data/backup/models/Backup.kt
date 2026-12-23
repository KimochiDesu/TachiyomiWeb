package eu.kanade.tachiyomi.data.backup.models

import kotlinx.serialization.Serializable
import kotlinx.serialization.protobuf.ProtoNumber

@Serializable
data class Backup(
    @ProtoNumber(1) val backupManga: List<BackupManga>,
    @ProtoNumber(2) var backupCategories: List<BackupCategory> = emptyList(),
    // @ProtoNumber(100) var backupBrokenSources, legacy source model with non-compliant proto number,
    @ProtoNumber(101) var backupSources: List<BackupSource> = emptyList(),
    @ProtoNumber(104) var backupPreferences: List<BackupPreference> = emptyList(),
    @ProtoNumber(105) var backupSourcePreferences: List<BackupSourcePreferences> = emptyList(),
    @ProtoNumber(106) var backupExtensionStores: List<BackupExtensionStore> = emptyList(),
    // SY specific values
    @ProtoNumber(600) var backupSavedSearches: List<BackupSavedSearch> = emptyList(),
    // Tachiyomi Web: the Browse → Feed tab, and whether this backup carries it (sync only)
    @ProtoNumber(700) var backupFeeds: List<BackupFeed> = emptyList(),
    @ProtoNumber(701) var hasFeeds: Boolean = false,
    // Tachiyomi Web: a sync that carries only the entries that changed, and the ones that left the library
    @ProtoNumber(702) var twPartial: Boolean = false,
    @ProtoNumber(703) var twRemoved: List<BackupMangaKey> = emptyList(),
    // Tachiyomi Web: the saved searches are the whole list: the ones missing were deleted (sync only)
    @ProtoNumber(704) var hasSearches: Boolean = false,
)
