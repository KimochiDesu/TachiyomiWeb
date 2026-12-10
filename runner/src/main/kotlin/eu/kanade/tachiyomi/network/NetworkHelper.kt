package eu.kanade.tachiyomi.network

import android.content.Context
import eu.kanade.tachiyomi.network.interceptor.CloudflareInterceptor
import eu.kanade.tachiyomi.network.interceptor.UncaughtExceptionInterceptor
import eu.kanade.tachiyomi.network.interceptor.UserAgentInterceptor
import okhttp3.Cache
import okhttp3.OkHttpClient
import okhttp3.brotli.BrotliInterceptor
import java.io.File
import java.util.concurrent.TimeUnit

/** The network service extensions use (`network.client`, `network.defaultUserAgentProvider()`). */
class NetworkHelper(
    context: Context,
) {
    val cookieStore = PersistentCookieStore(context)

    @Volatile
    var userAgent: String =
        System.getenv("RUNNER_USER_AGENT")
            ?: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36"

    fun defaultUserAgentProvider(): String = userAgent

    val client: OkHttpClient by lazy {
        OkHttpClient
            .Builder()
            .cookieJar(PersistentCookieJar(cookieStore))
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .callTimeout(2, TimeUnit.MINUTES)
            .cache(Cache(File(context.cacheDir, "network_cache"), 10L * 1024 * 1024))
            .addInterceptor(UncaughtExceptionInterceptor())
            .addInterceptor(UserAgentInterceptor(::defaultUserAgentProvider))
            .addInterceptor(BrotliInterceptor)
            .addInterceptor(CloudflareInterceptor(this))
            .build()
    }

    @Deprecated("The regular client is used for Cloudflare sites too")
    @Suppress("UNUSED")
    val cloudflareClient: OkHttpClient get() = client
}
