package eu.kanade.tachiyomi.data.backup.models

import kotlinx.serialization.Serializable
import kotlinx.serialization.protobuf.ProtoNumber

/**
 * Tachiyomi Web: a row of the Browse → Feed tab, synced with the website's feed. [savedSearch] is the name of
 * the source's saved search it shows, or null for the source's latest updates.
 */
@Serializable
data class BackupFeed(
    @ProtoNumber(1) val source: Long,
    @ProtoNumber(2) val savedSearch: String? = null,
) {
    val key: String get() = "$source\u0001${savedSearch.orEmpty()}"
}

/** Tachiyomi Web: an entry by its source and url (a partial sync's list of entries removed from the library). */
@Serializable
data class BackupMangaKey(
    @ProtoNumber(1) val source: Long,
    @ProtoNumber(2) val url: String = "",
)
