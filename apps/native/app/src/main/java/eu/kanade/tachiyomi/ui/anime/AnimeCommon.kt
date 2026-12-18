package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import coil3.request.crossfade
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSources
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A cover from an anime source, with the headers its site wants (many turn away requests without them). */
@Composable
fun AnimeCover(url: String?, sourceId: Long, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val request = remember(url, sourceId) {
        val source = AnimeSources.get(sourceId)
        val headers = (source as? AnimeHttpSource)?.let { runCatching { it.headers }.getOrNull() }
        // an anime source this phone doesn't have (a recommendation): through your server, which has it
        val viaServer = if (source == null && !url.isNullOrBlank() && url.startsWith("http")) {
            eu.kanade.tachiyomi.data.sync.service.TachiyomiWebCovers.animeRequest(sourceId, url)
        } else {
            null
        }
        ImageRequest.Builder(context)
            .data(viaServer?.url?.toString() ?: url)
            .apply {
                if (viaServer != null) httpHeaders(NetworkHeaders.Builder().set("X-API-Token", viaServer.header("X-API-Token") ?: "").build())
            }
            .crossfade(true)
            .apply {
                if (headers != null && viaServer == null) {
                    httpHeaders(NetworkHeaders.Builder().apply { headers.forEach { (k, v) -> set(k, v) } }.build())
                }
            }
            .build()
    }
    Box(
        modifier
            .aspectRatio(2f / 3f)
            .clip(RoundedCornerShape(8))
            .background(MaterialTheme.colorScheme.surfaceVariant),
    ) {
        if (!url.isNullOrBlank()) {
            AsyncImage(model = request, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

fun statusLabel(status: Int): String? = when (status) {
    1 -> "Ongoing"
    2 -> "Completed"
    3 -> "Licensed"
    4 -> "Finished airing"
    5 -> "Cancelled"
    6 -> "On hiatus"
    else -> null
}

/** Reads from the anime library again whenever it changes. */
@Composable
fun <T> rememberAnimeQuery(vararg keys: Any?, query: () -> T): State<T?> {
    val db = AnimeLibrary.db
    return produceState<T?>(null, *keys) {
        db.changes.collect { value = withContext(Dispatchers.IO) { query() } }
    }
}

@Composable
fun StartAnimeSync() {
    LaunchedEffect(Unit) { eu.kanade.tachiyomi.data.anime.AnimeSync.start() }
}
