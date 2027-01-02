package eu.kanade.tachiyomi.ui.anime.player

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.media3.common.text.Cue
import androidx.media3.common.util.UnstableApi
import androidx.media3.extractor.text.CuesWithTiming
import androidx.media3.extractor.text.SubtitleParser
import androidx.media3.extractor.text.webvtt.WebvttParser
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwServer
import org.json.JSONArray
import org.json.JSONObject
import tachiyomiweb.subtitles.Subtitles

/**
 * Tachiyomi Web: a subtitle file of your own in the player, as the website's "Open a file", or one from the server. The player draws it itself
 * ([at]), over the video as it is: nothing loads anew, and it can be moved in time ([shift], [scale]).
 */
@androidx.annotation.OptIn(UnstableApi::class)
class OwnSubtitle(val name: String, private val vtt: String) {
    private val cues = parse(vtt)
    private val empty get() = cues.none { it.cues.isNotEmpty() }

    /** A line at t (seconds) shows at t * scale + shift. */
    var shift = 0.0
    var scale = 1.0

    fun at(positionMs: Long): List<Cue> {
        val t = ((positionMs / 1000.0 - shift) / scale * 1e6).toLong()
        return cues.filter { t >= it.startTimeUs && t < it.startTimeUs + it.durationUs }.flatMap { it.cues }
    }

    /**
     * Moves it to where it fits the video: the server compares it with [others], the video's own subtitles, or for a video
     * in the server's folder ([source], [token]) with what's in that. What goes wrong comes as an exception's message.
     */
    suspend fun sync(source: Long, token: String?, others: List<List<CuesWithTiming>>) {
        val body = JSONObject().put("own", times(cues))
        if (token != null) body.put("token", token)
        if (others.isNotEmpty()) body.put("refs", JSONArray(others.map(::times)))
        val r = TwServer.call("/ext/anime/$source/autosync", body)
        shift = r.getDouble("shift")
        scale = r.getDouble("scale")
    }

    /** Its name, and an address a TV can get it from: it has no sign-in, and the phone can be out of its reach. */
    suspend fun forTv(source: Long): Pair<String, String> =
        name to TwServer.call("/ext/anime/$source/subtitles?cast=1", JSONObject().put("vtt", vtt).put("shift", shift).put("scale", scale)).getString("url")

    private fun times(list: List<CuesWithTiming>) =
        JSONArray(list.filter { it.cues.isNotEmpty() }.map { JSONArray(listOf(it.startTimeUs / 1e6, (it.startTimeUs + it.durationUs) / 1e6)) })

    companion object {
        private const val MAX = 10 * 1024 * 1024

        /** WebVTT's lines. */
        fun parse(vtt: String): List<CuesWithTiming> = buildList {
            WebvttParser().parse(vtt.toByteArray(), SubtitleParser.OutputOptions.allCues()) { add(it) }
        }

        /** Those an admin put on the server for an episode, from the website. */
        suspend fun fromServer(source: Long, episode: String): List<OwnSubtitle> {
            if (!AnimeSync.enabled) return emptyList()
            val path = "/ext/anime/$source/subtitles?episode=${Uri.encode(episode)}"
            return TwServer.list(path).mapNotNull { s ->
                runCatching { OwnSubtitle(s.getString("name"), TwServer.text("$path&id=${s.getString("id")}")) }.getOrNull()
            }
        }

        fun read(files: ContentResolver, uri: Uri): OwnSubtitle {
            val bytes = files.openInputStream(uri)?.use { s ->
                val out = java.io.ByteArrayOutputStream()
                val part = ByteArray(64 * 1024)
                while (true) {
                    val n = s.read(part)
                    if (n < 0) break
                    out.write(part, 0, n)
                    if (out.size() > MAX) error("That file is too big for subtitles")
                }
                out.toByteArray()
            } ?: error("That file couldn't be opened")
            val own = Subtitles.toVtt(Subtitles.decode(bytes))
            if (OwnSubtitle("", own).empty) error("No subtitles found in that file. It takes .srt, .ass, .ssa, .vtt, .ttml, .smi, .sbv and text .sub files.")
            val name = files.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
            return OwnSubtitle((name ?: "Your file").substringBeforeLast('.').take(60), own)
        }
    }
}
