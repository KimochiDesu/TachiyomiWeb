package eu.kanade.tachiyomi.data.sync

import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkQuery
import androidx.work.WorkerParameters
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.notification.Notifications
import eu.kanade.tachiyomi.util.system.cancelNotification
import eu.kanade.tachiyomi.util.system.isOnline
import eu.kanade.tachiyomi.util.system.isRunning
import eu.kanade.tachiyomi.util.system.setForegroundSafely
import eu.kanade.tachiyomi.util.system.workManager
import kotlinx.coroutines.CancellationException
import logcat.LogPriority
import tachiyomi.core.common.util.system.logcat
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.TimeUnit

class SyncDataJob(private val context: Context, workerParams: WorkerParameters) :
    CoroutineWorker(context, workerParams) {

    private val notifier = SyncNotifier(context)

    override suspend fun doWork(): Result {
        // Tachiyomi Web: wait while the last sync's library is still being applied (or a backup restored):
        // syncing now would send a half-restored library to the server
        if (eu.kanade.tachiyomi.data.backup.restore.BackupRestoreJob.isRunning(context)) {
            return if (tags.contains(TAG_MANUAL)) {
                notifier.showSyncError("Still applying the last sync. Try again in a moment.")
                Result.success()
            } else {
                Result.retry()
            }
        }
        if (tags.contains(TAG_AUTO)) {
            if (!context.isOnline()) {
                return Result.retry()
            }
            // Find a running manual worker. If exists, try again later
            if (context.workManager.isRunning(TAG_MANUAL)) {
                return Result.retry()
            }
        }

        // Tachiyomi Web: only a sync started by the user shows its progress; automatic ones run quietly
        val manual = tags.contains(TAG_MANUAL)
        if (manual) setForegroundSafely()

        return try {
            SyncManager(context).syncData(manual)
            Result.success()
        } catch (e: CancellationException) {
            // Tachiyomi Web: Android stopped it (battery savers do, Huawei's above all) or you cancelled it: not a
            // failure. WorkManager runs one that Android stopped again by itself.
            throw e
        } catch (e: Exception) {
            logcat(LogPriority.ERROR, e)
            // Tachiyomi Web: an automatic sync that can't reach the server (no internet) fails quietly and is tried
            // again at the next one; the More tab shows it
            val message = eu.kanade.tachiyomi.data.sync.service.syncErrorMessage(e)
            notifier.syncFailed(message, quiet = !manual, offline = e is java.io.IOException)
            Result.success() // try again next time
        } finally {
            context.cancelNotification(Notifications.ID_RESTORE_PROGRESS)
        }
    }

    override suspend fun getForegroundInfo(): ForegroundInfo {
        return ForegroundInfo(
            Notifications.ID_RESTORE_PROGRESS,
            notifier.showSyncProgress().build(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                0
            },
        )
    }

    companion object {
        private const val TAG_JOB = "SyncDataJob"
        private const val TAG_AUTO = "$TAG_JOB:auto"
        const val TAG_MANUAL = "$TAG_JOB:manual"

        // Tachiyomi Web: one queue for syncs started now, so one asked for during another runs after it
        private const val TAG_NOW = "$TAG_JOB:now"

        fun isRunning(context: Context): Boolean {
            return context.workManager.isRunning(TAG_JOB)
        }

        fun setupTask(context: Context, prefInterval: Int? = null) {
            val syncPreferences = Injekt.get<SyncPreferences>()
            val interval = prefInterval ?: syncPreferences.syncInterval.get()

            if (interval > 0) {
                val request = PeriodicWorkRequestBuilder<SyncDataJob>(
                    interval.toLong(),
                    TimeUnit.MINUTES,
                    10,
                    TimeUnit.MINUTES,
                )
                    .addTag(TAG_JOB)
                    .addTag(TAG_AUTO)
                    .build()

                context.workManager.enqueueUniquePeriodicWork(TAG_AUTO, ExistingPeriodicWorkPolicy.UPDATE, request)
            } else {
                context.workManager.cancelUniqueWork(TAG_AUTO)
            }
        }

        fun startNow(context: Context, manual: Boolean = false) {
            val wm = context.workManager
            val tag = if (manual) TAG_MANUAL else TAG_AUTO
            val request = OneTimeWorkRequestBuilder<SyncDataJob>()
                .addTag(TAG_JOB)
                .addTag(tag)
                .build()
            // Tachiyomi Web: a sync asked for while one runs (leaving the reader right after its last page,
            // say) runs after it instead of being dropped, so the latest reading doesn't wait for the next one.
            // One waiting sync is enough: it sends everything there is by then.
            if (wm.isRunning(TAG_JOB)) {
                val waiting = wm.getWorkInfosByTag(TAG_JOB).get()
                    .any { it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.BLOCKED }
                if (!waiting) wm.enqueueUniqueWork(TAG_NOW, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
                return
            }
            // Nothing runs: one still waiting was stopped by Android or is to be retried, maybe much later. This one
            // takes its place, except that an automatic sync leaves one you asked for.
            val manualWaiting = !manual &&
                wm.getWorkInfosByTag(TAG_MANUAL).get().any { it.state == WorkInfo.State.ENQUEUED }
            val policy = if (manualWaiting) ExistingWorkPolicy.KEEP else ExistingWorkPolicy.REPLACE
            wm.enqueueUniqueWork(TAG_NOW, policy, request)
        }

        fun stop(context: Context) {
            val wm = context.workManager
            val workQuery = WorkQuery.Builder.fromTags(listOf(TAG_JOB, TAG_AUTO, TAG_MANUAL))
                .addStates(listOf(WorkInfo.State.RUNNING))
                .build()
            wm.getWorkInfos(workQuery).get()
                // Should only return one work but just in case
                .forEach {
                    wm.cancelWorkById(it.id)

                    // Re-enqueue cancelled scheduled work
                    if (it.tags.contains(TAG_AUTO)) {
                        setupTask(context)
                    }
                }
        }
    }
}
