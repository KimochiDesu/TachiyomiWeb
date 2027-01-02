package eu.kanade.tachiyomi.data.anime

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.TimeUnit

/** Tachiyomi Web: asks your server something, as this phone's account; what went wrong comes as an exception's message. */
object TwServer {
    private val client by lazy { OkHttpClient.Builder().readTimeout(60, TimeUnit.SECONDS).build() }

    suspend fun call(path: String, body: JSONObject? = null, method: String = if (body == null) "GET" else "POST"): JSONObject = ask(path, body, method) as? JSONObject ?: error(OLD)

    /** What answers with a list. */
    suspend fun list(path: String, body: JSONObject): List<JSONObject> = objects(ask(path, body, "POST") as? JSONArray ?: error(OLD))

    suspend fun list(path: String): List<JSONObject> = objects(ask(path, null, "GET") as? JSONArray ?: error(OLD))

    /** A file's text. */
    suspend fun text(path: String): String = withContext(Dispatchers.IO) {
        client.newCall(AnimeSync.signedRequest(path).build()).execute().use { r -> if (r.isSuccessful) r.body.string() else error("The server answered ${r.code}") }
    }

    private const val OLD = "Your server needs an update for this"

    private suspend fun ask(path: String, body: JSONObject?, method: String): Any = withContext(Dispatchers.IO) {
        if (!AnimeSync.enabled) error("Sign in to your server first (More)")
        val json = "application/json".toMediaType()
        val payload = body?.toString()?.toRequestBody(json) ?: if (method == "POST") "{}".toRequestBody(json) else null
        client.newCall(AnimeSync.signedRequest(path).method(method, payload).build()).execute().use { r ->
            val o = runCatching { JSONTokener(r.body.string()).nextValue() }.getOrNull()
            // a server from before it had this answers with its sign-in page or none of this
            if (r.code == 401 || o !is JSONObject && o !is JSONArray) error(OLD)
            if (!r.isSuccessful) error((o as? JSONObject)?.text("error") ?: "The server answered ${r.code}")
            o
        }
    }
}

/** optString says "null" for null */
internal fun JSONObject.text(key: String) = if (isNull(key)) null else optString(key).ifBlank { null }
internal fun strings(a: JSONArray?) = List(a?.length() ?: 0) { a!!.getString(it) }
internal fun objects(a: JSONArray?) = List(a?.length() ?: 0) { a!!.getJSONObject(it) }
