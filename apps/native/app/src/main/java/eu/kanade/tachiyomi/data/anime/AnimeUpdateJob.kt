package eu.kanade.tachiyomi.data.anime

import android.app.Application
import android.app.PendingIntent
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import eu.kanade.tachiyomi.R
import eu.kanade.tachiyomi.data.notification.Notifications
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.ui.main.MainActivity
import eu.kanade.tachiyomi.util.system.notify
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: checks the anime library for new episodes in the background (as the manga library update does),
 * tells you about them, and downloads them for the categories you chose.
 */
class AnimeUpdateJob(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        if (AnimeSettings.updateWifiOnly && !onWifi(applicationContext)) return Result.retry()
        val r = runCatching { AnimeLibrary.updateLibrary() }.getOrElse { return Result.retry() }
        if (r.fresh.isNotEmpty()) {
            notifyNew(applicationContext, r.fresh)
            AnimeSettings.autoDownload(applicationContext, r.fresh)
        }
        // with sync on, the website sees the new episodes too
        runCatching { if (AnimeSync.enabled) AnimeSync.sync() }
        return Result.success()
    }

    companion object {
        private const val WORK = "TachiyomiWebAnimeUpdate"
        private const val NOTIFICATION_BASE = -0x7a1100

        /** (Re)schedules the check from the settings: every [AnimeSettings.updateHours] hours, or never. */
        fun setup(context: Context) {
            val wm = WorkManager.getInstance(context)
            val hours = AnimeSettings.updateHours
            if (hours <= 0) {
                wm.cancelUniqueWork(WORK)
                return
            }
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (AnimeSettings.updateWifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(true)
                .build()
            val request = PeriodicWorkRequestBuilder<AnimeUpdateJob>(hours.toLong(), TimeUnit.HOURS, 30, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            wm.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.UPDATE, request)
        }

        fun onWifi(context: Context): Boolean {
            val cm = context.getSystemService(ConnectivityManager::class.java) ?: return false
            val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
        }

        /** One notification per show (up to five), tapping plays its first new episode. */
        fun notifyNew(context: Context, fresh: List<Pair<AnimeRec, List<EpisodeRec>>>) {
            fresh.take(5).forEachIndexed { i, (a, eps) ->
                val first = eps.minByOrNull { if (it.episodeNumber >= 0) it.episodeNumber else Double.MAX_VALUE } ?: return@forEachIndexed
                val open = PendingIntent.getActivity(
                    context,
                    a.id.hashCode(),
                    AnimePlayerActivity.intent(context, first.id),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                val text = if (eps.size == 1) AnimeLibrary.label(first) else "${eps.size} new episodes · ${AnimeLibrary.label(first)}"
                context.notify(NOTIFICATION_BASE - (a.id.hashCode() and 0xfff), Notifications.CHANNEL_NEW_CHAPTERS) {
                    setSmallIcon(R.drawable.ic_tachi)
                    setContentTitle(a.title)
                    setContentText(text)
                    setStyle(NotificationCompat.BigTextStyle().bigText(eps.sortedBy { it.episodeNumber }.joinToString("\n") { AnimeLibrary.label(it) }))
                    setContentIntent(open)
                    setAutoCancel(true)
                    setGroup("tw_anime_new")
                }
                if (i == 4 && fresh.size > 5) {
                    val main = PendingIntent.getActivity(
                        context,
                        0,
                        android.content.Intent(context, MainActivity::class.java),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    )
                    context.notify(NOTIFICATION_BASE - 0x1000, Notifications.CHANNEL_NEW_CHAPTERS) {
                        setSmallIcon(R.drawable.ic_tachi)
                        setContentTitle("New episodes")
                        setContentText("${fresh.size} shows have new episodes")
                        setContentIntent(main)
                        setAutoCancel(true)
                        setGroup("tw_anime_new")
                    }
                }
            }
        }
    }
}

/** Tachiyomi Web: the anime section's own settings (this phone). */
object AnimeSettings {
    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("anime_settings", Context.MODE_PRIVATE) }

    /** how often to check for new episodes in the background; 0 = never */
    var updateHours: Int
        get() = prefs.getInt("updateHours", 12)
        set(v) = prefs.edit().putInt("updateHours", v).apply()

    var updateWifiOnly: Boolean
        get() = prefs.getBoolean("updateWifiOnly", false)
        set(v) = prefs.edit().putBoolean("updateWifiOnly", v).apply()

    /** download new episodes by themselves: of the shows in these categories (0 = Default), or none */
    var autoDownloadCategories: Set<Long>
        get() = prefs.getStringSet("autoDownload", emptySet())!!.mapNotNull { it.toLongOrNull() }.toSet()
        set(v) = prefs.edit().putStringSet("autoDownload", v.map { it.toString() }.toSet()).apply()

    var autoDownloadWifiOnly: Boolean
        get() = prefs.getBoolean("autoDownloadWifiOnly", true)
        set(v) = prefs.edit().putBoolean("autoDownloadWifiOnly", v).apply()

    /** delete an episode's download once it's watched */
    var deleteAfterWatching: Boolean
        get() = prefs.getBoolean("deleteAfterWatching", false)
        set(v) = prefs.edit().putBoolean("deleteAfterWatching", v).apply()

    /** Downloads the new episodes of shows in the chosen categories (on Wi-Fi when asked). */
    fun autoDownload(context: Context, fresh: List<Pair<AnimeRec, List<EpisodeRec>>>) {
        val cats = autoDownloadCategories
        if (cats.isEmpty()) return
        if (autoDownloadWifiOnly && !AnimeUpdateJob.onWifi(context)) return
        val known = AnimeLibrary.db.categories().map { it.id }.toSet()
        for ((a, eps) in fresh) {
            val mine = a.categories.filter { it in known }
            val wanted = if (mine.isEmpty()) 0L in cats else mine.any { it in cats }
            if (wanted) AnimeDownloads.enqueue(a, eps)
        }
    }
}
