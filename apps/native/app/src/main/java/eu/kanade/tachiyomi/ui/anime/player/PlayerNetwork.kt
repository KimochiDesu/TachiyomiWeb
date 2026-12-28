package eu.kanade.tachiyomi.ui.anime.player

import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody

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
        fun wrap(client: OkHttpClient): OkHttpClient = client.newBuilder()
            .addInterceptor(FakeImageHeaderInterceptor())
            .addInterceptor(SubtitleDrawingsInterceptor())
            .build()
    }
}

/** Takes what is left of ASS out of WebVTT and SRT subtitles (as the runner does for the website: Subtitles.kt). */
class SubtitleDrawingsInterceptor : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val res = chain.proceed(chain.request())
        val path = chain.request().url.encodedPath.lowercase()
        if (res.code != 200 || !(path.endsWith(".vtt") || path.endsWith(".srt"))) return res
        val type = res.body.contentType()
        val body = cleanCues(res.body.string()).toResponseBody(type)
        return res.newBuilder().header("Content-Length", body.contentLength().toString()).body(body).build()
    }

    companion object {
        /** "m 0 0 l 57 0 57 8 0 8": a box behind a sign that a converter upstream kept as words. */
        private val drawing = Regex("^m\\s+-?[\\d.]+\\s+-?[\\d.]+(\\s+([mnlbspc]|-?[\\d.]+))*$", RegexOption.IGNORE_CASE)
        private val tag = Regex("<[^>]*>")
        private val gap = Regex("\n{2,}")

        /** A WebVTT cue with no place of its own, whose words start in bold. */
        private val bold = Regex("(-->[ \\t]*[\\d:.]+)[ \\t]*(\n(?:<[^>]*>)*<b>)")

        /**
         * Leaves out cues that are only a drawing, and cues repeated with the same time and words. ASS's own space and
         * line break become a space, and signs (the bold cues, where only some are) go to the top, off what is said.
         */
        fun cleanCues(subtitles: String): String {
            val seen = HashSet<String>()
            val text = subtitles.replace("\r\n", "\n").replace('\r', '\n').replace(Regex("(\\\\[hN])+"), " ")
            val blocks = text.split(gap).filter { block ->
                val lines = block.lines()
                val at = lines.indexOfFirst { "-->" in it }
                if (at < 0) return@filter true
                val words = lines.drop(at + 1).map { it.replace(tag, "").trim() }.filter { it.isNotEmpty() }
                if (words.isNotEmpty() && words.all { drawing.matches(it) }) return@filter false
                seen.add(lines.drop(at).joinToString("\n"))
            }
            if (blocks.count { bold.containsMatchIn(it) } * 2 >= blocks.count { "-->" in it }) return blocks.joinToString("\n\n")
            return blocks.joinToString("\n\n") { bold.replace(it, "$1 line:0$2") }
        }
    }
}
