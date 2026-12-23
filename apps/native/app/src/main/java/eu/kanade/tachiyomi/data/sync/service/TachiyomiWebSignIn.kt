package eu.kanade.tachiyomi.data.sync.service

import android.content.Context
import android.os.Build
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.sync.SyncDataJob
import eu.kanade.tachiyomi.data.sync.SyncManager
import eu.kanade.tachiyomi.data.sync.models.SyncTriggerOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: signs this device in to a Tachiyomi Web server, which hands out a token for its
 * sync (SyncYomi protocol, server/syncyomi.mjs). The password is sent once and not kept.
 */
object TachiyomiWebSignIn {

    class SignInException(message: String) : Exception(message)

    data class Account(val token: String, val name: String)

    /** "manga.example.com/" -> "https://manga.example.com" */
    fun normalizeHost(input: String): String {
        var value = input.trim().trimEnd('/')
        if (value.isNotEmpty() && !value.startsWith("http://") && !value.startsWith("https://")) {
            value = "https://$value"
        }
        return value
    }

    /**
     * Makes [account] this device's sync account (from the welcome setup or Settings) and starts the first
     * sync, which merges the device's library with the server's, keeping everything from both.
     */
    suspend fun useAccount(context: Context, prefs: SyncPreferences, host: String, account: Account) {
        // the token this device had before is no longer needed
        val oldHost = prefs.clientHost.get()
        val oldToken = prefs.clientAPIKey.get()
        prefs.syncService.set(SyncManager.SyncService.SYNCYOMI.value)
        prefs.clientHost.set(normalizeHost(host))
        prefs.clientAPIKey.set(account.token)
        prefs.accountName.set(account.name)
        // a new account (or server): start over
        prefs.lastSyncEtag.set("")
        TachiyomiWebSyncSnapshot.forget(context)
        // the anime library joins the new account's (merging what's here into it)
        eu.kanade.tachiyomi.data.anime.AnimeSync.forget()
        prefs.feedSynced.delete()
        prefs.searchesSynced.delete()
        prefs.lastSyncTimestamp.set(0L)
        prefs.pendingSyncTimestamp.set(0L)
        prefs.setSyncTriggerOptions(
            SyncTriggerOptions(
                syncOnChapterRead = true,
                syncOnChapterOpen = false,
                syncOnAppStart = true,
                syncOnAppResume = true,
            ),
        )
        if (!SyncDataJob.isRunning(context)) SyncDataJob.startNow(context, manual = true)
        TachiyomiWebLiveSync.stop()
        TachiyomiWebLiveSync.start(context)
        if (oldToken.isNotBlank() && oldToken != account.token) signOut(oldHost, oldToken)
    }

    /** Tells the server to forget this device's token. Best effort: the device forgets it either way. */
    suspend fun signOut(host: String, token: String) = withContext(Dispatchers.IO) {
        if (host.isBlank() || token.isBlank()) return@withContext
        runCatching {
            val request = Request.Builder()
                .url("${normalizeHost(host)}/api/sync/logout")
                .header("X-API-Token", token)
                .post("".toRequestBody(null))
                .build()
            OkHttpClient.Builder()
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(10, TimeUnit.SECONDS)
                .build()
                .newCall(request).execute().close()
        }
    }

    suspend fun signIn(host: String, name: String, password: String): Account = withContext(Dispatchers.IO) {
        val body = buildJsonObject {
            put("name", name.trim())
            put("password", password)
            put("device", listOfNotNull(Build.MANUFACTURER, Build.MODEL).joinToString(" ").ifBlank { "Android" })
        }.toString()
        val request = Request.Builder()
            .url("${normalizeHost(host)}/api/sync/login")
            .post(body.toRequestBody("application/json".toMediaType()))
            .build()
        val client = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
        val response = try {
            client.newCall(request).execute()
        } catch (e: Exception) {
            throw SignInException("Can't reach the server: ${e.message}")
        }
        response.use {
            val text = it.body.string()
            val json = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull()
            if (!it.isSuccessful) {
                throw SignInException(
                    json?.get("error")?.jsonPrimitive?.contentOrNull ?: "Sign-in failed (HTTP ${it.code})",
                )
            }
            val token = json?.get("token")?.jsonPrimitive?.contentOrNull
                ?: throw SignInException("That isn't a Tachiyomi Web server")
            Account(token, json["name"]?.jsonPrimitive?.contentOrNull ?: name.trim())
        }
    }
}
