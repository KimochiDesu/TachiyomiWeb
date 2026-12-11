package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.domain.sync.SyncPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: the website's account settings (server/account.mjs, Settings → Account) for the app,
 * signed in with the app's sync token: profile picture, display name, sign-in name, password, phones,
 * and for admins the accounts on the server.
 */
object TachiyomiWebAccountApi {

    class AccountException(message: String, val signedOut: Boolean = false) : Exception(message)

    @Serializable
    data class Me(
        val name: String,
        val id: String = "",
        val admin: Boolean = false,
        val displayName: String = "",
        val avatar: Long = 0,
    )

    @Serializable
    data class User(
        val name: String,
        val id: String = "",
        val admin: Boolean = false,
        val created: Long = 0,
        val displayName: String = "",
        val avatar: Long = 0,
    )

    @Serializable
    data class AppDevice(val device: String = "", val created: Long = 0)

    data class Info(val me: Me, val apps: List<AppDevice>, val users: List<User>?)

    private val json = Json { ignoreUnknownKeys = true }
    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .build()
    }
    private val prefs get() = Injekt.get<SyncPreferences>()

    private fun url(path: String) = "${TachiyomiWebSignIn.normalizeHost(prefs.clientHost.get())}/__account$path"

    private suspend fun call(method: String, path: String, body: RequestBody? = null): JsonObject =
        withContext(Dispatchers.IO) {
            val token = prefs.clientAPIKey.get()
            if (token.isBlank()) throw AccountException("Not signed in", signedOut = true)
            val request = Request.Builder()
                .url(url(path))
                .header("X-API-Token", token)
                .header("Accept", "application/json")
                .method(method, body ?: if (method == "GET") null else "{}".toRequestBody(JSON))
                .build()
            val response = try {
                client.newCall(request).execute()
            } catch (e: Exception) {
                throw AccountException("Can't reach the server: ${e.message}")
            }
            response.use {
                val text = it.body.string()
                val obj = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
                if (it.code == 401 || (it.code != 200 && obj == null && it.code in 300..499)) {
                    throw AccountException(
                        "The server signed this phone out (the password or sign-in name changed). Sign in again.",
                        signedOut = true,
                    )
                }
                if (!it.isSuccessful || obj == null) {
                    throw AccountException(
                        obj?.get("error")?.jsonPrimitive?.contentOrNull ?: "The server answered HTTP ${it.code}",
                    )
                }
                obj
            }
        }

    private fun jsonBody(build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) =
        buildJsonObject(build).toString().toRequestBody(JSON)

    private fun JsonObject.me(): Me? = this["me"]?.let { json.decodeFromJsonElement<Me>(it) }
    private fun JsonObject.users(): List<User>? = this["users"]?.let { json.decodeFromJsonElement<List<User>>(it) }

    suspend fun load(): Info {
        val obj = call("GET", "")
        return Info(
            me = obj.me() ?: throw AccountException("This server has no accounts"),
            apps = obj["apps"]?.let { json.decodeFromJsonElement<List<AppDevice>>(it) } ?: emptyList(),
            users = obj.users(),
        )
    }

    /** The picture of account [id] (any signed-in account may see it), or null without one. */
    suspend fun avatar(id: String): ByteArray? = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(url("/avatar/${URLEncoder.encode(id, "UTF-8")}"))
            .header("X-API-Token", prefs.clientAPIKey.get())
            .build()
        runCatching {
            client.newCall(request).execute().use { if (it.isSuccessful) it.body.bytes() else null }
        }.getOrNull()
    }

    suspend fun setAvatar(image: ByteArray, type: String): Me? =
        call("PUT", "/avatar", image.toRequestBody(type.toMediaType())).me()

    suspend fun removeAvatar(): Me? = call("DELETE", "/avatar", null).me()

    suspend fun setDisplayName(displayName: String): Me? =
        call("POST", "/profile", jsonBody { put("displayName", displayName) }).me()

    /** Changes your sign-in name, then signs this phone in again (the old token stops working). */
    suspend fun rename(current: String, newName: String): Me? {
        val me = call("POST", "/name", jsonBody { put("current", current); put("name", newName) }).me()
        signInAgain(newName, current)
        return me
    }

    /** Changes your password, then signs this phone in again (the old token stops working). */
    suspend fun changePassword(current: String, password: String): Me? {
        val name = prefs.accountName.get()
        val me = call("POST", "/password", jsonBody { put("current", current); put("password", password) }).me()
        signInAgain(name, password)
        return me
    }

    private suspend fun signInAgain(name: String, password: String) {
        val account = TachiyomiWebSignIn.signIn(prefs.clientHost.get(), name, password)
        // same library on the same server: keep the sync state as it is
        prefs.clientAPIKey.set(account.token)
        prefs.accountName.set(account.name)
    }

    // admins
    suspend fun addUser(name: String, password: String, admin: Boolean): List<User>? =
        call(
            "POST",
            "/users",
            jsonBody {
                put("name", name.trim())
                put("password", password)
                put("admin", admin)
            },
        ).users()

    suspend fun setUserPassword(name: String, password: String): List<User>? =
        call("POST", "/users/${enc(name)}", jsonBody { put("password", password) }).users()

    suspend fun renameUser(name: String, newName: String): List<User>? =
        call("POST", "/users/${enc(name)}", jsonBody { put("name", newName.trim()) }).users()

    suspend fun setUserAdmin(name: String, admin: Boolean): List<User>? =
        call("POST", "/users/${enc(name)}", jsonBody { put("admin", admin) }).users()

    suspend fun removeUser(name: String): List<User>? = call("DELETE", "/users/${enc(name)}", null).users()

    private fun enc(name: String) = URLEncoder.encode(name, "UTF-8").replace("+", "%20")

    private val JSON = "application/json".toMediaType()
}
