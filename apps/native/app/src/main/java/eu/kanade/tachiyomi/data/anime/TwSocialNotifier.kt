package eu.kanade.tachiyomi.data.anime

import android.Manifest
import android.app.Application
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.PermissionChecker
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import eu.kanade.tachiyomi.R
import eu.kanade.tachiyomi.data.notification.Notifications
import eu.kanade.tachiyomi.ui.main.MainActivity
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: notifications for Social (server/social.mjs): a recommendation, a chat message or a watch party
 * invite. While the app is open they come at once over [TwSocial]'s live connection; otherwise this checks the
 * server every 15 minutes. Muted conversations don't notify (the mutes are the server's, shared with the website);
 * the "Social" channel can be turned off in Android's settings. Tapping one opens Social (or the conversation).
 */
class TwSocialNotifier(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        if (!TwSocial.enabled) return Result.success()
        TwSocial.load()
        runCatching { check(applicationContext) }
        return Result.success()
    }

    companion object {
        private const val WORK = "TachiyomiWebSocialCheck"
        private const val ID = 0x75c1a1
        private const val TAG = "tw_social:"
        const val EXTRA_WITH = "tw_social_with"

        private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("tw_social_notify", Context.MODE_PRIVATE) }

        /** Schedules the background check: every 15 minutes (Android's shortest), with a network. */
        fun setup(context: Context) {
            val request = PeriodicWorkRequestBuilder<TwSocialNotifier>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        /** Notifies what's new in [TwSocial.state] since the last time (from when this phone first checked). */
        @Synchronized
        fun check(context: Context) {
            val s = TwSocial.state.value
            val me = s.me
            if (!s.available || me.isBlank()) return
            val now = System.currentTimeMillis()
            val edit = prefs.edit()
            val since = prefs.getLong("since:$me", 0L).takeIf { it > 0 } ?: now.also { edit.putLong("since:$me", it) }
            val onScreen = TwSocial.screens > 0

            // recommendations
            val shareAt = maxOf(since, prefs.getLong("share:$me", 0L))
            val fresh = s.shares.filter { !it.seen && it.at > shareAt }
            if (fresh.isNotEmpty()) {
                edit.putLong("share:$me", fresh.maxOf { it.at })
                if (!onScreen) notifyShares(context, s.shares.filter { !it.seen })
            }
            if (s.shares.none { !it.seen }) cancelTag(context, "shares")

            // chat
            for (c in s.conversations) {
                if (c.unread == 0) {
                    cancel(context, c.with)
                    continue
                }
                val key = "conv:$me:${c.with}"
                if (c.last.from == me || c.last.at <= maxOf(since, prefs.getLong(key, 0L))) continue
                edit.putLong(key, c.last.at)
                if (c.with in s.mutes || TwSocial.openThread == c.with) continue
                notifyChat(context, c)
            }

            // watch party invites
            val known = prefs.getStringSet("invites:$me", emptySet())!!
            if (!onScreen) s.invites.filter { it.id !in known }.forEach { notifyInvite(context, it) }
            known.filter { id -> s.invites.none { it.id == id } }.forEach { cancelTag(context, "party:$it") }
            edit.putStringSet("invites:$me", s.invites.map { it.id }.toSet())
            edit.apply()
        }

        /** The conversation was read or muted: its notification goes. */
        fun cancel(context: Context, with: String) = cancelTag(context, "chat:$with")

        private fun cancelTag(context: Context, tag: String) = NotificationManagerCompat.from(context).cancel(TAG + tag, ID)

        private fun open(context: Context, tag: String, with: String?): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                action = MainActivity.INTENT_SOCIAL
                if (with != null) putExtra(EXTRA_WITH, with)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            return PendingIntent.getActivity(context, tag.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        private fun show(context: Context, tag: String, with: String?, block: NotificationCompat.Builder.() -> Unit) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                PermissionChecker.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PermissionChecker.PERMISSION_GRANTED
            ) {
                return
            }
            val n = NotificationCompat.Builder(context, Notifications.CHANNEL_SOCIAL).apply {
                setSmallIcon(R.drawable.ic_tachi)
                setContentIntent(open(context, tag, with))
                setAutoCancel(true)
                // a burst ("3 new messages") updates it quietly
                setOnlyAlertOnce(true)
                setGroup("tw_social")
                block()
            }.build()
            NotificationManagerCompat.from(context).notify(TAG + tag, ID, n)
        }

        private fun notifyChat(context: Context, c: TwSocial.Conversation) {
            val everyone = c.with == TwSocial.EVERYONE
            val many = c.unread > 1
            val title = when {
                !everyone -> TwSocial.name(c.with)
                many -> "Everyone"
                else -> "${TwSocial.name(c.last.from)} · Everyone"
            }
            val text = if (many) "${c.unread} new messages" else c.last.text
            show(context, "chat:${c.with}", c.with) {
                setCategory(NotificationCompat.CATEGORY_MESSAGE)
                setContentTitle(title)
                setContentText(text)
                setStyle(NotificationCompat.BigTextStyle().bigText(if (many) "$text\n${TwSocial.name(c.last.from)}: ${c.last.text}" else text))
                setWhen(c.last.at)
            }
        }

        private fun notifyShares(context: Context, unseen: List<TwSocial.Share>) {
            if (unseen.isEmpty()) return
            val one = unseen.singleOrNull()
            val from = unseen.map { it.from }.distinct()
            show(context, "shares", null) {
                setCategory(NotificationCompat.CATEGORY_SOCIAL)
                if (one != null) {
                    setContentTitle("${TwSocial.name(one.from)} recommended")
                    setContentText(one.series.title + if (one.note.isNotBlank()) " · “${one.note}”" else "")
                } else {
                    setContentTitle(if (from.size == 1) "${TwSocial.name(from[0])} recommended ${unseen.size} series" else "${unseen.size} recommendations")
                    setContentText(unseen.take(4).joinToString(", ") { it.series.title })
                    setStyle(NotificationCompat.BigTextStyle().bigText(unseen.take(8).joinToString("\n") { "${it.series.title} · from ${TwSocial.name(it.from)}" }))
                }
                setWhen(unseen.maxOf { it.at })
            }
        }

        private fun notifyInvite(context: Context, p: TwSocial.Party) {
            show(context, "party:${p.id}", null) {
                setCategory(NotificationCompat.CATEGORY_SOCIAL)
                setContentTitle("${TwSocial.name(p.host)} invited you to watch together")
                setContentText(listOf(p.series.title, p.episode.name).filter { it.isNotBlank() }.joinToString(" · "))
            }
        }
    }
}
