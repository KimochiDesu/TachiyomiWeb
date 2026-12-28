package eu.kanade.tachiyomi.ui.anime.player

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import tachiyomiweb.subtitles.Subtitles

/**
 * Tachiyomi Web: some video sites dress their HLS segments up as pictures (a PNG, JPEG or GIF header in front
 * of the video). mpv in Aniyomi skips it; ExoPlayer can't, so it's cut off here (as the runner does for the
 * website: AnimeRoutes.stream).
 */
class FakeImageHeaderInterceptor : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val res = chain.proceed(chain.request())
        if (res.code != 200 || chain.request().header("Range") != null) return res
        val path = chain.request().url.encodedPath.lowercase()
        val type = res.header("Content-Type").orEmpty().lowercase()
        if (path.endsWith(".m3u8") || "mpegurl" in type || path.endsWith(".mp4") || path.endsWith(".mkv")) return res
        val head = runCatching { res.peekBody(4).bytes() }.getOrDefault(ByteArray(0))
        val image = head.size == 4 && (
            (head[0] == 0x89.toByte() && head[1] == 'P'.code.toByte()) ||
                (head[0] == 0xFF.toByte() && head[1] == 0xD8.toByte()) ||
                (head[0] == 'G'.code.toByte() && head[1] == 'I'.code.toByte())
            )
        if (!image) return res
        val all = res.body.bytes()
        val start = tsStart(all)
        if (start < 0) {
            return res.newBuilder().body(all.toResponseBody(res.body.contentType())).build()
        }
        val video = all.copyOfRange(start, all.size)
        return res.newBuilder()
            .header("Content-Type", "video/mp2t")
            .header("Content-Length", video.size.toString())
            .body(video.toResponseBody("video/mp2t".toMediaType()))
            .build()
    }

    /** Where MPEG-TS packets start (0x47 every 188 bytes), or -1. */
    private fun tsStart(b: ByteArray): Int {
        val max = minOf(b.size - 188 * 3, 1 shl 20)
        for (i in 0 until max) {
            if (b[i] == 0x47.toByte() && b[i + 188] == 0x47.toByte() && b[i + 376] == 0x47.toByte() &&
                b[i + 564] == 0x47.toByte()
            ) {
                return i
            }
        }
        return -1
    }

    companion object {
        fun wrap(client: OkHttpClient, subtitles: List<String> = emptyList()): OkHttpClient = client.newBuilder()
            .addInterceptor(FakeImageHeaderInterceptor())
            .addInterceptor(SubtitleInterceptor(subtitles))
            .build()
    }
}

/**
 * Turns the subtitles at these addresses into clean WebVTT, whatever kind they are, and those inside HLS streams too
 * (the converter is the runner's own, as for the website: Subtitles.kt).
 */
class SubtitleInterceptor(subtitles: List<String>) : Interceptor {
    private val known = subtitles.mapNotNull { it.toHttpUrlOrNull() }.toSet()

    override fun intercept(chain: Interceptor.Chain): Response {
        val res = chain.proceed(chain.request())
        val url = chain.request().url
        if (res.code != 200 || !(url in known || url.encodedPath.endsWith(".vtt", ignoreCase = true))) return res
        val text = Subtitles.toVtt(Subtitles.decode(res.body.bytes(), res.body.contentType()?.charset()))
        val body = text.toResponseBody("text/vtt; charset=utf-8".toMediaType())
        return res.newBuilder()
            .header("Content-Type", "text/vtt; charset=utf-8")
            .header("Content-Length", body.contentLength().toString())
            .body(body)
            .build()
    }
}
