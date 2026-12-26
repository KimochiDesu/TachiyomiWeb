package eu.kanade.tachiyomi.data.anime

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: which anime, episode and moment a screenshot is from, asked of trace.moe (a public anime scene search)
 * by this phone: it allows each address a limited number of searches. As the website's (src/lib/sceneSearch.ts).
 */
object TwSceneSearch {
    /** [at]: seconds into the episode; [image]: the frame found, not for adult shows */
    data class Scene(val id: Int, val title: String, val episode: String, val at: Double, val similarity: Double, val image: String?)

    private const val MAX_SIDE = 640
    const val SURE = 0.87
    private val client by lazy { OkHttpClient.Builder().readTimeout(40, TimeUnit.SECONDS).build() }

    /** A small JPEG: enough for the search, and without what a photo says about where it was taken. */
    private fun small(context: Context, uri: Uri): ByteArray {
        val file = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error("Couldn't read that picture")
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(file, 0, file.size, o)
        val side = maxOf(o.outWidth, o.outHeight)
        if (side <= 0) error("That isn't a picture this phone can read")
        val options = BitmapFactory.Options().apply { inSampleSize = Integer.highestOneBit((side / MAX_SIDE).coerceAtLeast(1)) }
        val big = BitmapFactory.decodeByteArray(file, 0, file.size, options) ?: error("That isn't a picture this phone can read")
        val scale = minOf(1f, MAX_SIDE.toFloat() / maxOf(big.width, big.height))
        val bitmap = Bitmap.createScaledBitmap(big, (big.width * scale).toInt().coerceAtLeast(1), (big.height * scale).toInt().coerceAtLeast(1), true)
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
    }

    internal fun parse(o: JSONObject): List<Scene> {
        // the best match of each show
        val all = objects(o.optJSONArray("result")).mapNotNull { r ->
            val a = r.optJSONObject("anilist") ?: return@mapNotNull null
            val t = a.optJSONObject("title")
            val title = t?.text("romaji") ?: t?.text("english") ?: t?.text("native") ?: return@mapNotNull null
            Scene(a.optInt("id"), title, r.text("episode").orEmpty(), r.optDouble("from", 0.0), r.optDouble("similarity", 0.0), r.text("image")?.takeIf { !a.optBoolean("isAdult") && it.startsWith("https://") })
        }.distinctBy { it.id }
        // under 87% it's usually another show (trace.moe says so itself): those only when nothing better came
        return all.filter { it.similarity >= SURE }.ifEmpty { all.take(3) }
    }

    suspend fun find(context: Context, uri: Uri): List<Scene> = withContext(Dispatchers.IO) {
        val body = small(context, uri).toRequestBody("image/jpeg".toMediaType())
        val res = runCatching { client.newCall(Request.Builder().url("https://api.trace.moe/search?anilistInfo&cutBorders").post(body).build()).execute() }.getOrElse { error("The picture search didn't answer") }
        res.use { r ->
            if (r.code == 402) error("You've used up the picture search's free searches for now")
            if (r.code == 429) error("The picture search is busy: try again in a moment")
            val o = runCatching { JSONObject(r.body.string()) }.getOrDefault(JSONObject())
            val why = o.text("error")
            if (!r.isSuccessful || why != null) error("Picture search: ${why ?: "HTTP ${r.code}"}")
            parse(o)
        }
    }
}
