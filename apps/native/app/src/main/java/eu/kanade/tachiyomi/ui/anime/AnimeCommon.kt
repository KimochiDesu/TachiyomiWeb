package eu.kanade.tachiyomi.ui.anime

import eu.kanade.tachiyomi.data.anime.TwNsfw
import kotlinx.coroutines.flow.combine
import android.content.Context
import android.graphics.Bitmap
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
import coil3.imageLoader
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.request.crossfade
import coil3.size.Precision
import coil3.size.Scale
import coil3.toBitmap
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.data.anime.TwLocalVideos
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A request for an anime source's cover, with the headers its site wants (many turn away requests without them). */
fun animeCoverRequest(context: Context, url: String?, sourceId: Long): ImageRequest.Builder {
    val source = AnimeSources.get(sourceId)
    val headers = (source as? AnimeHttpSource)?.let { runCatching { it.headers }.getOrNull() }
    // an anime source this phone doesn't have (a recommendation), or the server's own videos: through your server, which has it
    val viaServer = if (!url.isNullOrBlank() && (source == null && url.startsWith("http") || sourceId == TwLocalVideos.ID)) {
        eu.kanade.tachiyomi.data.sync.service.TachiyomiWebCovers.animeRequest(sourceId, url)
    } else {
        null
    }
    return ImageRequest.Builder(context)
        .data(viaServer?.url?.toString() ?: url)
        .apply {
            if (viaServer != null) {
                httpHeaders(NetworkHeaders.Builder().set("X-API-Token", viaServer.header("X-API-Token") ?: "").build())
            } else if (headers != null) {
                httpHeaders(NetworkHeaders.Builder().apply { headers.forEach { (k, v) -> set(k, v) } }.build())
            }
        }
}

/** A cover as a picture to draw (the home screen widget, the year's picture); null when it can't be loaded. */
suspend fun coverBitmap(request: ImageRequest.Builder, width: Int, height: Int): Bitmap? = runCatching {
    val r = request.size(width, height).scale(Scale.FILL).precision(Precision.EXACT).allowHardware(false).build()
    r.context.imageLoader.execute(r).image?.toBitmap()
}.getOrNull()

/** A cover from an anime source. */
@Composable
fun AnimeCover(url: String?, sourceId: Long, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val request = remember(url, sourceId) {
        animeCoverRequest(context, url, sourceId).crossfade(true).build()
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
        combine(db.changes, TwNsfw.changes) { _, _ -> }.collect { value = withContext(Dispatchers.IO) { query() } }
    }
}

@Composable
fun StartAnimeSync() {
    LaunchedEffect(Unit) { eu.kanade.tachiyomi.data.anime.AnimeSync.start() }
}
