package eu.kanade.tachiyomi.data.updater

import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import eu.kanade.tachiyomi.data.notification.Notifications
import eu.kanade.tachiyomi.network.GET
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.network.ProgressListener
import eu.kanade.tachiyomi.network.await
import eu.kanade.tachiyomi.network.newCachelessCallWithProgress
import eu.kanade.tachiyomi.util.storage.getUriCompat
import eu.kanade.tachiyomi.util.storage.saveTo
import eu.kanade.tachiyomi.util.system.setForegroundSafely
import eu.kanade.tachiyomi.util.system.workManager
import okhttp3.internal.http2.ErrorCode
import okhttp3.internal.http2.StreamResetException
import logcat.LogPriority
import tachiyomi.core.common.i18n.stringResource
import tachiyomi.core.common.util.system.logcat
import tachiyomi.core.common.util.lang.withIOContext
import tachiyomi.i18n.MR
import uy.kohesive.injekt.injectLazy
import java.io.File
import java.security.MessageDigest
import kotlin.coroutines.cancellation.CancellationException

class AppUpdateDownloadJob(private val context: Context, workerParams: WorkerParameters) :
    CoroutineWorker(context, workerParams) {

    private val notifier = AppUpdateNotifier(context)
    private val network: NetworkHelper by injectLazy()

    override suspend fun doWork(): Result {
        val url = inputData.getString(EXTRA_DOWNLOAD_URL)
        val title = inputData.getString(EXTRA_DOWNLOAD_TITLE) ?: context.stringResource(MR.strings.app_name)

        if (url.isNullOrEmpty()) {
            return Result.failure()
        }

        setForegroundSafely()

        withIOContext {
            downloadApk(title, url)
        }

        return Result.success()
    }

    override suspend fun getForegroundInfo(): ForegroundInfo {
        return ForegroundInfo(
            Notifications.ID_APP_UPDATER,
            notifier.onDownloadStarted().build(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                0
            },
        )
    }

    /**
     * Called to start downloading apk of new update
     *
     * @param url url location of file
     */
    private suspend fun downloadApk(title: String, url: String) {
        // Show notification download starting.
        notifier.onDownloadStarted(title)

        val progressListener = object : ProgressListener {
            // Progress of the download
            var savedProgress = 0

            // Keep track of the last notification sent to avoid posting too many.
            var lastTick = 0L

            override fun update(bytesRead: Long, contentLength: Long, done: Boolean) {
                val progress = (100 * (bytesRead.toFloat() / contentLength)).toInt()
                val currentTime = System.currentTimeMillis()
                if (progress > savedProgress && currentTime - 200 > lastTick) {
                    savedProgress = progress
                    lastTick = currentTime
                    notifier.onProgressChange(progress)
                }
            }
        }

        // Tachiyomi Web: a download that was cut short or damaged made Android say "There was a problem parsing
        // the package". The file is checked (whole, the right app, and the release's checksum when it has one)
        // and downloaded again before the install is offered.
        val apkFile = File(context.externalCacheDir, "update.apk")
        val partFile = File(context.externalCacheDir, "update.apk.part")
        apkFile.delete()
        val expectedSha = runCatching { releaseChecksum(url) }.getOrNull()
        var lastError: Exception? = null
        repeat(MAX_ATTEMPTS) { attempt ->
            try {
                partFile.delete()
                progressListener.savedProgress = 0
                val response = network.client.newCachelessCallWithProgress(GET(url), progressListener)
                    .await()
                if (!response.isSuccessful) {
                    response.close()
                    throw Exception("Unsuccessful response")
                }
                val expectedLength = response.body.contentLength()
                response.body.source().saveTo(partFile)
                problemWith(partFile, expectedLength, expectedSha)?.let { throw Exception(it) }
                if (!partFile.renameTo(apkFile)) throw Exception("Couldn't save the update")
                notifier.cancel()
                notifier.promptInstall(apkFile.getUriCompat(context))
                return
            } catch (e: Exception) {
                val shouldCancel = e is CancellationException ||
                    (e is StreamResetException && e.errorCode == ErrorCode.CANCEL)
                if (shouldCancel) {
                    partFile.delete()
                    notifier.cancel()
                    return
                }
                lastError = e
                logcat(LogPriority.WARN, e) { "Update download ${attempt + 1}/$MAX_ATTEMPTS failed" }
            }
        }
        partFile.delete()
        logcat(LogPriority.ERROR, lastError) { "Update download failed" }
        notifier.onDownloadError(url)
    }

    /** Why the downloaded file can't be installed, or null when it's fine. */
    private fun problemWith(file: File, expectedLength: Long, expectedSha: String?): String? {
        if (expectedLength > 0 && file.length() != expectedLength) {
            return "Incomplete download: ${file.length()} of $expectedLength bytes"
        }
        if (expectedSha != null && sha256(file) != expectedSha) return "The download doesn't match the release's checksum"
        @Suppress("DEPRECATION")
        val info = context.packageManager.getPackageArchiveInfo(file.absolutePath, 0)
            ?: return "The download isn't a valid app"
        if (info.packageName != context.packageName) return "The download is a different app (${info.packageName})"
        return null
    }

    /** The APK's SHA-256 from the release's SHA256SUMS.txt (next to it), or null if the release has none. */
    private suspend fun releaseChecksum(apkUrl: String): String? {
        val name = apkUrl.substringAfterLast('/')
        val sums = network.client.newCachelessCallWithProgress(GET(apkUrl.substringBeforeLast('/') + "/SHA256SUMS.txt"), NoProgress)
            .await()
        if (!sums.isSuccessful) {
            sums.close()
            return null
        }
        return sums.body.string().lineSequence()
            .map { it.trim().split(Regex("\\s+"), limit = 2) }
            .firstOrNull { it.size == 2 && it[1].removePrefix("*") == name }
            ?.get(0)?.lowercase()
            ?.takeIf { it.length == 64 }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(1 shl 16)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private object NoProgress : ProgressListener {
        override fun update(bytesRead: Long, contentLength: Long, done: Boolean) {}
    }

    companion object {
        private const val TAG = "AppUpdateDownload"

        private const val MAX_ATTEMPTS = 3

        const val EXTRA_DOWNLOAD_URL = "DOWNLOAD_URL"
        const val EXTRA_DOWNLOAD_TITLE = "DOWNLOAD_TITLE"

        fun start(context: Context, url: String, title: String? = null) {
            val constraints = Constraints(
                requiredNetworkType = NetworkType.CONNECTED,
            )

            val request = OneTimeWorkRequestBuilder<AppUpdateDownloadJob>()
                .setConstraints(constraints)
                .addTag(TAG)
                .setInputData(
                    workDataOf(
                        EXTRA_DOWNLOAD_URL to url,
                        EXTRA_DOWNLOAD_TITLE to title,
                    ),
                )
                .build()

            context.workManager.enqueueUniqueWork(TAG, ExistingWorkPolicy.REPLACE, request)
        }

        fun stop(context: Context) {
            context.workManager.cancelUniqueWork(TAG)
        }
    }
}
