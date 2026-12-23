package eu.kanade.tachiyomi.data.backup.restore

import eu.kanade.domain.sync.SyncPreferences
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import android.content.Context
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import androidx.core.net.toUri
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import eu.kanade.tachiyomi.data.backup.BackupNotifier
import eu.kanade.tachiyomi.data.notification.Notifications
import eu.kanade.tachiyomi.data.sync.SyncNotifier
import eu.kanade.tachiyomi.util.system.cancelNotification
import eu.kanade.tachiyomi.util.system.isRunning
import eu.kanade.tachiyomi.util.system.setForegroundSafely
import eu.kanade.tachiyomi.util.system.workManager
import kotlinx.coroutines.CancellationException
import logcat.LogPriority
import tachiyomi.core.common.i18n.stringResource
import tachiyomi.core.common.util.system.logcat
import tachiyomi.i18n.MR

class BackupRestoreJob(private val context: Context, workerParams: WorkerParameters) :
    CoroutineWorker(context, workerParams) {

    // Tachiyomi Web: applying an automatic sync shows no progress or completion notifications
    private val quiet get() = inputData.getBoolean(QUIET_KEY, false)
    private val isSync get() = inputData.getBoolean(SYNC_KEY, false)
    private val notifier by lazy { BackupNotifier(context, quiet, sync = isSync) }

    override suspend fun doWork(): Result {
        val uri = inputData.getString(LOCATION_URI_KEY)?.toUri()
        val options = inputData.getBooleanArray(OPTIONS_KEY)?.let { RestoreOptions.fromBooleanArray(it) }

        if (uri == null || options == null) {
            return Result.failure()
        }

        if (!quiet) setForegroundSafely()

        return try {
            BackupRestorer(context, notifier, isSync).restore(uri, options)
            if (isSync) finishSync(restored = true)
            Result.success()
        } catch (e: Exception) {
            if (isSync) finishSync(restored = false)
            if (e is CancellationException) {
                if (!quiet) notifier.showRestoreError(context.stringResource(MR.strings.restoring_backup_canceled))
                Result.success()
            } else {
                logcat(LogPriority.ERROR, e)
                if (isSync) {
                    SyncNotifier(context).syncFailed("Couldn't apply the library: ${e.message}", quiet)
                } else {
                    notifier.showRestoreError(e.message)
                }
                Result.failure()
            }
        } finally {
            context.cancelNotification(Notifications.ID_RESTORE_PROGRESS)
        }
    }

    /**
     * Tachiyomi Web: a sync counts once its library is applied here. If that failed, forget the server's
     * version so the next sync downloads and merges again instead of sending this half-restored library.
     */
    private fun finishSync(restored: Boolean) {
        val syncPreferences = Injekt.get<SyncPreferences>()
        val startedAt = syncPreferences.pendingSyncTimestamp.get()
        syncPreferences.pendingSyncTimestamp.set(0L)
        if (restored) {
            if (startedAt > 0L) syncPreferences.lastSyncTimestamp.set(startedAt)
        } else {
            syncPreferences.lastSyncEtag.set("")
        }
    }

    override suspend fun getForegroundInfo(): ForegroundInfo {
        return ForegroundInfo(
            Notifications.ID_RESTORE_PROGRESS,
            notifier.showRestoreProgress().build(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                0
            },
        )
    }

    companion object {
        fun isRunning(context: Context): Boolean {
            return context.workManager.isRunning(TAG)
        }

        fun start(
            context: Context,
            uri: Uri,
            options: RestoreOptions,
            sync: Boolean = false,
            quiet: Boolean = false,
        ) {
            val inputData = workDataOf(
                LOCATION_URI_KEY to uri.toString(),
                SYNC_KEY to sync,
                QUIET_KEY to quiet,
                OPTIONS_KEY to options.asBooleanArray(),
            )
            val request = OneTimeWorkRequestBuilder<BackupRestoreJob>()
                .addTag(TAG)
                .setInputData(inputData)
                .build()
            context.workManager.enqueueUniqueWork(TAG, ExistingWorkPolicy.KEEP, request)
        }

        fun stop(context: Context) {
            context.workManager.cancelUniqueWork(TAG)
        }
    }
}

private const val TAG = "BackupRestore"

private const val LOCATION_URI_KEY = "location_uri" // String
private const val SYNC_KEY = "sync" // Boolean
private const val QUIET_KEY = "quiet" // Boolean (Tachiyomi Web)
private const val OPTIONS_KEY = "options" // BooleanArray
