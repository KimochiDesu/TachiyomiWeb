package eu.kanade.tachiyomi.network.interceptor

import eu.kanade.tachiyomi.network.NetworkHelper
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Cookie
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Detects Cloudflare's browser check. Mihon solves it in a WebView; the runner has none, so it
 * can use a FlareSolverr service instead (set FLARESOLVERR_URL, e.g. http://127.0.0.1:8191/v1).
 * Keiyoushi extensions look for an interceptor with this exact class name in the default client.
 */
class CloudflareInterceptor(
    private val network: NetworkHelper,
) : Interceptor {
    private val solverUrl = System.getenv("FLARESOLVERR_URL")?.takeIf { it.isNotBlank() }
    private val solverClient by lazy {
        OkHttpClient
            .Builder()
            .callTimeout(90, TimeUnit.SECONDS)
            .readTimeout(90, TimeUnit.SECONDS)
            .build()
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val response = chain.proceed(request)
        if (response.code !in ERROR_CODES || response.header("Server") !in SERVER_CHECK) return response
        response.close()
        if (solverUrl == null) {
            throw IOException("${request.url.host} is behind a Cloudflare check. Tachiyomi Web's runner can pass it with FlareSolverr (set FLARESOLVERR_URL).")
        }
        synchronized(this) { solve(request) }
        val retry =
            request
                .newBuilder()
                .header("User-Agent", network.defaultUserAgentProvider())
                .build()
        return chain.proceed(retry)
    }

    private fun solve(request: Request) {
        val payload =
            JsonObject(
                mapOf(
                    "cmd" to JsonPrimitive("request.get"),
                    "url" to JsonPrimitive(request.url.toString()),
                    "maxTimeout" to JsonPrimitive(60000),
                ),
            ).toString()
        val res =
            solverClient
                .newCall(
                    Request
                        .Builder()
                        .url(solverUrl!!)
                        .post(payload.toRequestBody("application/json".toMediaType()))
                        .build(),
                ).execute()
        val body = res.use { it.body.string() }
        val json = runCatching { Json.parseToJsonElement(body).jsonObject }.getOrNull() ?: throw IOException("FlareSolverr returned an invalid response")
        if (json["status"]?.jsonPrimitive?.content != "ok") {
            throw IOException("FlareSolverr could not pass the Cloudflare check: ${json["message"]?.jsonPrimitive?.content}")
        }
        val solution = json["solution"]!!.jsonObject
        solution["userAgent"]?.jsonPrimitive?.content?.let { network.userAgent = it }
        val cookies =
            (solution["cookies"] as? JsonArray).orEmpty().mapNotNull { c ->
                val o = c.jsonObject
                val expires = o["expires"]?.jsonPrimitive?.doubleOrNull ?: -1.0
                Cookie
                    .Builder()
                    .name(o["name"]!!.jsonPrimitive.content)
                    .value(o["value"]!!.jsonPrimitive.content)
                    .domain(o["domain"]!!.jsonPrimitive.content.removePrefix("."))
                    .path(o["path"]?.jsonPrimitive?.content ?: "/")
                    .apply {
                        if (expires > 0) expiresAt((expires * 1000).toLong())
                        if (o["secure"]?.jsonPrimitive?.booleanOrNull == true) secure()
                        if (o["httpOnly"]?.jsonPrimitive?.booleanOrNull == true) httpOnly()
                    }.build()
            }
        network.cookieStore.addAll(request.url, cookies)
    }

    companion object {
        private val ERROR_CODES = listOf(403, 503)
        private val SERVER_CHECK = arrayOf("cloudflare-nginx", "cloudflare")
    }
}
