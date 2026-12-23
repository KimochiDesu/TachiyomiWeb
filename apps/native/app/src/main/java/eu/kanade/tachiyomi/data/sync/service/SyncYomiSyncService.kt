package eu.kanade.tachiyomi.data.sync.service

import android.content.Context
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.backup.models.Backup
import eu.kanade.tachiyomi.data.sync.SyncNotifier
import eu.kanade.tachiyomi.network.GET
import eu.kanade.tachiyomi.network.POST
import eu.kanade.tachiyomi.network.PUT
import eu.kanade.tachiyomi.network.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.protobuf.ProtoBuf
import logcat.LogPriority
import logcat.logcat
import okhttp3.Headers
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.apache.http.HttpStatus
import tachiyomi.core.common.i18n.stringResource
import tachiyomi.i18n.MR
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPOutputStream

class SyncYomiSyncService(
    context: Context,
    json: Json,
    syncPreferences: SyncPreferences,
    private val notifier: SyncNotifier,
    // Tachiyomi Web: an automatic sync, which doesn't notify about not reaching the server (no internet)
    private val quiet: Boolean = false,

    private val protoBuf: ProtoBuf = Injekt.get(),
) : SyncService(context, json, syncPreferences) {

    private class SyncYomiException(message: String?) : Exception(message)

    @Serializable
    private data class SyncEvent(
        val event: SyncEventStatus,
        @SerialName("device_name")
        val deviceName: String? = null,
        val message: String? = null,
    )

    @Serializable
    private enum class SyncEventStatus {
        SYNC_STARTED,
        SYNC_SUCCESS,
        SYNC_FAILED,
        SYNC_ERROR,
        SYNC_CANCELLED,
    }

    /** A download: the server's library (null when unchanged, or when it has none), its ETag and what it is. */
    private class Pull(
        val data: SyncData?,
        val etag: String,
        val notModified: Boolean = false,
        /** The server takes partial uploads (Tachiyomi Web). */
        val deltas: Boolean = false,
        /** The entries the download had in it, when it held only the changes. */
        val changed: Set<String>? = null,
    )

    override suspend fun doSync(syncData: SyncData): Backup? {
        reportSyncEvent(SyncEventStatus.SYNC_STARTED)

        try {
            // Tachiyomi Web: with the server's library from the last sync, only the changes go each way
            val snapshot = TachiyomiWebSyncSnapshot(context, protoBuf)
            val known = snapshot.hashes(syncPreferences.lastSyncEtag.get())
            val pull = pullSyncData(snapshot.takeIf { known != null })
            val remoteData = pull.data
            val etag = pull.etag

            val finalSyncData = if (remoteData != null) {
                assert(etag.isNotEmpty()) { "ETag should never be empty if remote data is not null" }
                logcat(LogPriority.DEBUG, "SyncService") {
                    "Try update remote data with ETag($etag)"
                }
                mergeSyncData(syncData, remoteData)
            } else {
                // init or overwrite remote data
                logcat(LogPriority.DEBUG) {
                    "Try overwrite remote data with ETag($etag)"
                }
                syncData
            }

            val backup = finalSyncData.backup
            val upload = when {
                backup == null -> null
                known != null && pull.deltas && (pull.notModified || pull.changed != null) ->
                    snapshot.partialUpload(backup, known, pull.changed.orEmpty())
                else -> backup
            }
            val success = when {
                backup == null -> true
                upload == null -> true.also { logcat(LogPriority.DEBUG) { "SyncYomi: nothing to upload" } }
                else -> pushSyncData(upload, etag)?.let { newETag ->
                    snapshot.save(backup, newETag)
                    true
                } ?: false
            }

            if (success) {
                reportSyncEvent(SyncEventStatus.SYNC_SUCCESS)
            } else {
                reportSyncEvent(SyncEventStatus.SYNC_FAILED, "Failed to push sync data")
                // Tachiyomi Web: the server didn't take it (its library changed meanwhile, say): this sync didn't
                // happen, and the next one starts over. Going on as if it had lost changes made here.
                return null
            }

            return finalSyncData.backup
        } catch (e: Exception) {
            if (e is CancellationException) {
                reportSyncEvent(SyncEventStatus.SYNC_CANCELLED, e.message)
                throw e
            }
            logcat(LogPriority.ERROR) { "Error syncing: ${e.message}" }
            val message = syncErrorMessage(e)
            syncPreferences.lastSyncError.set(message)
            syncPreferences.lastSyncErrorAt.set(System.currentTimeMillis())
            if (!(quiet && e is java.io.IOException)) notifier.showSyncError(message)
            reportSyncEvent(SyncEventStatus.SYNC_ERROR, e.message)
            return null
        }
    }

    /** Downloads the library; with [snapshot], only what changed since it (and the rest from the snapshot). */
    private suspend fun pullSyncData(snapshot: TachiyomiWebSyncSnapshot?): Pull {
        val host = syncPreferences.clientHost.get()
        val apiKey = syncPreferences.clientAPIKey.get()
        val downloadUrl = "$host/api/sync/content"

        val headersBuilder = Headers.Builder().add("X-API-Token", apiKey)
        val lastETag = syncPreferences.lastSyncEtag.get()
        if (lastETag != "") {
            headersBuilder.add("If-None-Match", lastETag)
            if (snapshot != null) headersBuilder.add("X-TW-Since", lastETag)
        }
        val headers = headersBuilder.build()

        val downloadRequest = GET(
            url = downloadUrl,
            headers = headers,
        )

        val client = OkHttpClient.Builder().readTimeout(60, TimeUnit.SECONDS).build()
        val response = client.newCall(downloadRequest).await()
        val deltas = response.headers["X-TW-Delta"] == "1"

        if (response.code == HttpStatus.SC_NOT_MODIFIED) {
            response.close()
            // not modified
            assert(lastETag.isNotEmpty())
            logcat(LogPriority.INFO) {
                "Remote server not modified"
            }
            return Pull(null, lastETag, notModified = true, deltas = deltas)
        } else if (response.code == HttpStatus.SC_NOT_FOUND) {
            response.close()
            // maybe got deleted from remote
            return Pull(null, "")
        }

        if (response.isSuccessful) {
            val newETag = response.headers["ETag"]
                .takeIf { it?.isNotEmpty() == true } ?: throw SyncYomiException("Missing ETag")

            val byteArray = response.body.byteStream().use {
                return@use it.readBytes()
            }

            val backup = try {
                protoBuf.decodeFromByteArray(Backup.serializer(), byteArray)
            } catch (_: SerializationException) {
                logcat(LogPriority.INFO) {
                    "Bad content responsed from server"
                }
                // the body is invalid
                // return default value so we can overwrite it
                return Pull(null, "")
            }
            if (!backup.twPartial) return Pull(SyncData(backup = backup), newETag, deltas = deltas)

            // only the changes: the rest is as in the snapshot
            val base = snapshot?.load()
            if (snapshot == null || base == null) {
                snapshot?.clear()
                return pullSyncData(null)
            }
            logcat(LogPriority.DEBUG) {
                "SyncYomi: ${backup.backupManga.size} changed and ${backup.twRemoved.size} removed entries"
            }
            val changed = backup.backupManga.map(TachiyomiWebSyncSnapshot::key).toSet() +
                backup.twRemoved.map { "${it.source}|${it.url}" }
            return Pull(SyncData(backup = snapshot.apply(base, backup)), newETag, deltas = deltas, changed = changed)
        } else {
            val responseBody = response.body.string()
            notifier.showSyncError("Failed to download sync data: $responseBody")
            logcat(LogPriority.ERROR) { "SyncError: $responseBody" }
            throw SyncYomiException("Failed to download sync data: $responseBody")
        }
    }

    /**
     * Uploads [backup] (gzipped); returns the library's new ETag, or null if it failed.
     */
    private suspend fun pushSyncData(backup: Backup, eTag: String): String? {
        val host = syncPreferences.clientHost.get()
        val apiKey = syncPreferences.clientAPIKey.get()
        val uploadUrl = "$host/api/sync/content"
        val timeout = 60L

        val headersBuilder = Headers.Builder().add("X-API-Token", apiKey)
        if (eTag.isNotEmpty()) {
            headersBuilder.add("If-Match", eTag)
        }
        val headers = headersBuilder.build()

        val client = OkHttpClient.Builder()
            .connectTimeout(timeout, TimeUnit.SECONDS)
            .readTimeout(timeout, TimeUnit.SECONDS)
            .writeTimeout(timeout, TimeUnit.SECONDS)
            .build()

        // the server doesn't keep settings: they needn't travel
        val sent = backup.copy(backupPreferences = emptyList(), backupSourcePreferences = emptyList())
        val byteArray = protoBuf.encodeToByteArray(Backup.serializer(), sent)
        if (byteArray.isEmpty() && !backup.twPartial) {
            throw IllegalStateException(context.stringResource(MR.strings.empty_backup_error))
        }
        // the server takes it gzipped (it looks at the first bytes), a quarter of the size
        val gzipped = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(byteArray) } }.toByteArray()
        val body = gzipped.toRequestBody("application/octet-stream".toMediaType())

        val uploadRequest = PUT(
            url = uploadUrl,
            headers = headers,
            body = body,
        )

        val response = client.newCall(uploadRequest).await()

        if (response.isSuccessful) {
            val newETag = response.headers["ETag"]
                .takeIf { it?.isNotEmpty() == true } ?: throw SyncYomiException("Missing ETag")
            response.close()
            syncPreferences.lastSyncEtag.set(newETag)
            logcat(LogPriority.DEBUG) {
                "SyncYomi sync completed (${backup.backupManga.size} entries${if (backup.twPartial) ", partial" else ""})"
            }
            return newETag
        } else if (response.code == HttpStatus.SC_PRECONDITION_FAILED) {
            response.close()
            // other clients updated remote data, will try next time
            logcat(LogPriority.DEBUG) { "SyncYomi sync failed with 412" }
            if (!quiet) notifier.showSyncError("Your library changed on the server while syncing. Sync again.")
            return null
        } else {
            val responseBody = response.body.string()
            notifier.showSyncError("Failed to upload sync data: $responseBody")
            logcat(LogPriority.ERROR) { "SyncError: $responseBody" }
            return null
        }
    }

    private suspend fun reportSyncEvent(event: SyncEventStatus, message: String? = null) {
        withContext(NonCancellable) {
            try {
                val host = syncPreferences.clientHost.get()
                val apiKey = syncPreferences.clientAPIKey.get()
                val url = "$host/api/sync/event"

                val headersBuilder = Headers.Builder().add("X-API-Token", apiKey)
                val headers = headersBuilder.build()

                val bodyObj = SyncEvent(
                    event = event,
                    deviceName = android.os.Build.MODEL,
                    message = message,
                )

                val jsonBody = json.encodeToString(SyncEvent.serializer(), bodyObj)
                val requestBody = jsonBody.toRequestBody("application/json; charset=utf-8".toMediaType())

                val request = POST(
                    url = url,
                    headers = headers,
                    body = requestBody,
                )

                val client = OkHttpClient()
                client.newCall(request).await().close()
            } catch (e: Exception) {
                logcat(LogPriority.ERROR) { "Failed to report sync event: ${e.message}" }
            }
        }
    }
}
