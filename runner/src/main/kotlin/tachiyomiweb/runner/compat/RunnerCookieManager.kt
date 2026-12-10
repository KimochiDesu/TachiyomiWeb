package tachiyomiweb.runner.compat

import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebView
import eu.kanade.tachiyomi.network.NetworkHelper
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import uy.kohesive.injekt.injectLazy

/** android.webkit.CookieManager backed by the same cookie store the extensions' HTTP client uses. */
class RunnerCookieManager : CookieManager() {
    private val network: NetworkHelper by injectLazy()
    private var accept = true

    override fun setAcceptCookie(accept: Boolean) {
        this.accept = accept
    }

    override fun acceptCookie(): Boolean = accept

    override fun setAcceptThirdPartyCookies(
        webview: WebView?,
        accept: Boolean,
    ) {}

    override fun acceptThirdPartyCookies(webview: WebView?): Boolean = true

    override fun setCookie(
        url: String,
        value: String,
    ) {
        val httpUrl = url.toHttpUrlOrNull() ?: return
        val cookie = Cookie.parse(httpUrl, value) ?: return
        network.cookieStore.addAll(httpUrl, listOf(cookie))
    }

    override fun setCookie(
        url: String,
        value: String,
        callback: ValueCallback<Boolean>?,
    ) {
        setCookie(url, value)
        callback?.onReceiveValue(true)
    }

    override fun getCookie(url: String): String? {
        val httpUrl = url.toHttpUrlOrNull() ?: return null
        val cookies = network.cookieStore.get(httpUrl)
        return if (cookies.isEmpty()) null else cookies.joinToString("; ") { "${it.name}=${it.value}" }
    }

    override fun removeSessionCookie() {}

    override fun removeSessionCookies(callback: ValueCallback<Boolean>?) {
        callback?.onReceiveValue(true)
    }

    override fun removeAllCookie() {
        network.cookieStore.removeAll()
    }

    override fun removeAllCookies(callback: ValueCallback<Boolean>?) {
        removeAllCookie()
        callback?.onReceiveValue(true)
    }

    override fun hasCookies(): Boolean = network.cookieStore.getStoredCookies().isNotEmpty()

    override fun removeExpiredCookie() {}

    override fun flush() {}

    override fun allowFileSchemeCookiesImpl(): Boolean = false

    override fun setAcceptFileSchemeCookiesImpl(accept: Boolean) {}
}
