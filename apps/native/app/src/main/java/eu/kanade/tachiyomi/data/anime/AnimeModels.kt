package eu.kanade.tachiyomi.data.anime

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/*
 * Tachiyomi Web: the anime library's records. They have the website's shapes (src/db.ts: Anime, Episode,
 * AnimeHistory) so the app and the website sync them with each other through the server (server/sync.mjs).
 */

/** id: `${sourceId}::${url}` */
@Serializable
data class AnimeRec(
    val id: String,
    val sourceId: String,
    val url: String,
    val title: String,
    val author: String? = null,
    val artist: String? = null,
    val description: String? = null,
    val genres: List<String> = emptyList(),
    val status: Int = 0,
    /** as the website keeps it: /ext/anime/<sourceId>/cover?url=<the extension's url> */
    val thumbnailUrl: String? = null,
    val backgroundUrl: String? = null,
    /** 'seasons': this entry groups other entries (its seasons) instead of having episodes */
    val fetchType: String? = null,
    val favorite: Int = 0,
    val dateAdded: Long = 0,
    val lastUpdate: Long = 0,
    val lastFetched: Long = 0,
    val initialized: Boolean = false,
    // the website's category ids are big random numbers (src/lib/sync.ts randomId)
    val categories: List<Long> = emptyList(),
    /** the ones it was in when it left the library, for the NSFW filter ([TwNsfw]) */
    val leftCategories: List<Long> = emptyList(),
    /** 'desc' newest first, 'asc' oldest first */
    val episodeOrder: String? = null,
) {
    val source: Long get() = sourceId.toLongOrNull() ?: 0L

    /** The extension's own cover address. */
    val coverUrl: String? get() = AnimeIds.unwrapCover(thumbnailUrl)
}

/** id: `${animeId}||${url}` */
@Serializable
data class EpisodeRec(
    val id: String,
    val animeId: String,
    val url: String,
    val name: String,
    val scanlator: String? = null,
    val episodeNumber: Double = -1.0,
    val dateUpload: Long = 0,
    val dateFetch: Long = 0,
    /** 0 = newest */
    val sourceOrder: Int = 0,
    val seen: Boolean = false,
    val bookmark: Boolean = false,
    /** where watching stopped, in seconds */
    val lastSecondSeen: Double = 0.0,
    val totalSeconds: Double = 0.0,
    val fillermark: Boolean? = null,
    val summary: String? = null,
    val previewUrl: String? = null,
)

@Serializable
data class AnimeHistoryRec(
    val episodeId: String,
    val animeId: String,
    val lastWatched: Long,
)

object AnimeIds {
    fun anime(sourceId: Long, url: String) = "$sourceId::$url"
    fun episode(animeId: String, url: String) = "$animeId||$url"

    private const val COVER = "/cover?url="

    fun wrapCover(sourceId: Long, url: String?): String? =
        url?.takeIf { it.isNotBlank() }?.let { "/ext/anime/$sourceId$COVER${java.net.URLEncoder.encode(it, "UTF-8")}" }

    fun unwrapCover(stored: String?): String? {
        if (stored.isNullOrBlank()) return null
        if (!stored.startsWith("/ext/anime/")) return stored
        val i = stored.indexOf(COVER)
        if (i < 0) return null
        return java.net.URLDecoder.decode(stored.substring(i + COVER.length), "UTF-8")
    }
}

internal val animeJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    isLenient = true
    encodeDefaults = true
    explicitNulls = false
}

/** A category of the anime library (the website's animeCategories table; Aniyomi keeps them apart from manga ones). */
@Serializable
data class AnimeCategoryRec(
    val id: Long,
    val name: String,
    val order: Int = 0,
    val hidden: Boolean = false,
    /** its shows are only in the NSFW view ([TwNsfw]) */
    val nsfw: Boolean = false,
)
