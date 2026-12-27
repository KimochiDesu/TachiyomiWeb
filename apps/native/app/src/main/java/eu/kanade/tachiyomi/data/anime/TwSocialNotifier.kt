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
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.ui.main.MainActivity
import eu.kanade.tachiyomi.ui.novel.NovelReaderActivity
import eu.kanade.tachiyomi.ui.reader.ReaderActivity
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: notifications for Social (server/social.mjs): a recommendation, a chat message or a watch party
 * invite. While the app is open they come at once over [TwSocial]'s live connection; otherwise this checks the
 * server every 15 minutes. Muted conversations don't notify (the mutes are the server's, shared with the website);
 * the "Social" channel can be turned off in Android's settings. Tapping one opens Social (or the conversation).
 * The same check tells about the new chapters the server's own library update found (the "Chapter updates" channel).
 */
class TwSocialNotifier(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        if (!TwSocial.enabled) return Result.success()
        TwSocial.load()
        runCatching { check(applicationContext) }
        runCatching { checkOpen(applicationContext) }
        runCatching { checkServerUpdates(applicationContext) }
        return Result.success()
    }

    companion object {
        private const val WORK = "TachiyomiWebSocialCheck"
        private const val ID = 0x75c1a1
        private const val TAG = "tw_social:"
        const val EXTRA_WITH = "tw_social_with"
        const val EXTRA_PAGE = "page"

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
            tellPlans(context, s, me, now)
            // reading or watching: nothing is marked as told, so it comes once the reader or player is closed
            if (TwSocial.immersed > 0) return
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
                if (TwSocial.openThread == c.with) continue
                // an @mention of you in Everyone or a group is said even with it muted
                if (c.with in s.mutes && c.mentions == 0) continue
                notifyChat(context, c)
            }

            // watch party invites, and the ones you asked to be reminded of
            val known = prefs.getStringSet("invites:$me", emptySet())!!
            if (!onScreen) s.invites.filter { it.id !in known && hiddenUntil(it.id) == 0L }.forEach { notifyInvite(context, it) }
            for (p in s.invites) {
                val at = hiddenUntil(p.id)
                if (at in 1..now) {
                    edit.remove("remind:${p.id}")
                    notifyInvite(context, p, reminder = true)
                }
            }
            // groups someone added you to
            s.groups?.let { groups ->
                val had = prefs.getStringSet("groups:$me", null)
                if (had != null) {
                    groups.filter { it.id !in had && it.owner != me && TwSocial.openThread != it.id }.forEach { g ->
                        show(context, "chat:${g.id}", g.id) {
                            setCategory(NotificationCompat.CATEGORY_SOCIAL)
                            setContentTitle("You were added to a group")
                            setContentText(g.name)
                        }
                    }
                }
                edit.putStringSet("groups:$me", groups.map { it.id }.toSet())
            }
            val a = s.announcement
            if (a == null) {
                cancelAnnouncement(context)
            } else if (prefs.getString("announcement:$me", null) != a.id) {
                edit.putString("announcement:$me", a.id)
                if (a.by != me) {
                    show(context, "announcement", null) {
                        setCategory(NotificationCompat.CATEGORY_SOCIAL)
                        setContentTitle("Announcement from ${TwSocial.name(a.by)}")
                        setContentText(a.text)
                        setStyle(NotificationCompat.BigTextStyle().bigText(a.text))
                        setOnlyAlertOnce(false)
                    }
                }
            }
            // admins: new reports
            val reportsKey = "reports:$me"
            if (s.admin && s.openReports > prefs.getInt(reportsKey, 0)) {
                show(context, "reports", null) {
                    setCategory(NotificationCompat.CATEGORY_SOCIAL)
                    setContentTitle(if (s.openReports == 1) "1 report to look at" else "${s.openReports} reports to look at")
                    setContentText("People reported messages or accounts in Social")
                }
            }
            if (s.openReports == 0) cancelTag(context, "reports")
            edit.putInt(reportsKey, s.openReports)
            prefs.all.keys.filter { it.startsWith("remind:") && s.invites.none { p -> "remind:${p.id}" == it } }.forEach { edit.remove(it) }
            known.filter { id -> s.invites.none { it.id == id } }.forEach { cancelTag(context, "party:$it") }
            edit.putStringSet("invites:$me", s.invites.map { it.id }.toSet())
            edit.apply()
        }

        /**
         * Planned watch parties you're going to. While the app is open the server says when (notifyPlan); in the
         * background this check comes every 15 minutes, so it tells about what starts before the next one.
         */
        private fun tellPlans(context: Context, s: TwSocial.Snapshot, me: String, now: Long) {
            val edit = prefs.edit()
            for ((with, m) in s.plans) {
                val plan = m.plan ?: continue
                val key = "plan:${m.id}"
                if (plan.going[me] != true || prefs.contains(key) || plan.time - now !in -30 * 60_000L..15 * 60_000L) continue
                edit.putLong(key, plan.time)
                notifyPlan(context, with, m)
            }
            prefs.all.keys.filter { it.startsWith("plan:") && s.plans.none { (_, m) -> "plan:${m.id}" == it } }.forEach { edit.remove(it) }
            edit.apply()
        }

        /** Counts the readers and players on screen ([TwSocial.immersed]); after the last one, tells what waited. */
        val quietWhileReading = object : android.app.Application.ActivityLifecycleCallbacks {
            private fun counts(a: android.app.Activity) = a is ReaderActivity || a is NovelReaderActivity || a is AnimePlayerActivity

            override fun onActivityStarted(activity: android.app.Activity) {
                if (counts(activity)) TwSocial.immersed++
            }

            override fun onActivityStopped(activity: android.app.Activity) {
                if (!counts(activity)) return
                TwSocial.immersed--
                // turning the phone closes and opens it again: only when it stays closed
                TwSocial.notifyNew(2000)
            }

            override fun onActivityCreated(activity: android.app.Activity, savedInstanceState: android.os.Bundle?) = Unit
            override fun onActivityResumed(activity: android.app.Activity) = Unit
            override fun onActivityPaused(activity: android.app.Activity) = Unit
            override fun onActivitySaveInstanceState(activity: android.app.Activity, outState: android.os.Bundle) = Unit
            override fun onActivityDestroyed(activity: android.app.Activity) = Unit
        }

        /** "Open on your phone" pressed while the app was closed: Android doesn't let it open itself, a tap does. */
        private fun checkOpen(context: Context) {
            val (title, at) = TwSocial.state.value.open ?: return cancelOpen(context)
            if (at <= prefs.getLong("open", 0L)) return
            prefs.edit().putLong("open", at).apply()
            val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            showOn(context, Notifications.CHANNEL_SOCIAL, "open", to = PendingIntent.getActivity(context, "open".hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)) {
                setContentTitle("Open $title")
                setContentText("Sent from your computer")
            }
        }

        fun cancelOpen(context: Context) = cancelTag(context, "open")

        /**
         * New chapters your server found (its library update, Settings → Library on the website): told once per
         * run, as the website's notification. They reach the app's library at its next sync.
         */
        fun checkServerUpdates(context: Context) {
            val me = TwSocial.state.value.me.ifBlank { return }
            val req = AnimeSync.signedRequest("/__account/updates").build()
            val o = okhttp3.OkHttpClient().newCall(req).execute().use { r ->
                if (!r.isSuccessful) return
                org.json.JSONObject(r.body.string())
            }
            notifyNews(context, me, o)
            val last = o.optJSONObject("lastResult") ?: return
            val at = last.optLong("at")
            val seen = prefs.getLong("chapters:$me", 0L)
            if (seen == 0L) {
                // first time on this phone: only what comes from now on
                prefs.edit().putLong("chapters:$me", at.coerceAtLeast(1L)).apply()
                return
            }
            if (at <= seen) return
            prefs.edit().putLong("chapters:$me", at).apply()
            val n = last.optInt("newChapters")
            if (n <= 0) return
            val series = last.optJSONArray("series")
            val lines = (0 until (series?.length() ?: 0)).map { i ->
                val x = series!!.getJSONObject(i)
                "${x.optString("title")}${if (x.optInt("count") > 1) " (${x.optInt("count")})" else ""}"
            }
            showOn(context, Notifications.CHANNEL_NEW_CHAPTERS, "server-chapters", updates = true) {
                setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
                setContentTitle(if (n == 1) "1 new chapter" else "$n new chapters")
                setContentText(lines.take(3).joinToString(", ").ifBlank { "Found by your server" })
                if (lines.isNotEmpty()) setStyle(NotificationCompat.BigTextStyle().bigText(lines.joinToString("\n")))
                setWhen(at)
            }
        }

        /** An episode that aired, a sequel, something new of an author you follow: what the website sends to browsers. */
        private fun notifyNews(context: Context, me: String, o: org.json.JSONObject) {
            val news = objects(o.optJSONArray("news"))
            val key = "news:$me"
            val seen = prefs.getLong(key, 0L)
            // first time on this phone: only what comes from now on
            val latest = maxOf(seen, news.maxOfOrNull { it.optLong("at") } ?: 0L, 1L)
            if (latest != seen) prefs.edit().putLong(key, latest).apply()
            if (seen == 0L) return
            news.filter { it.optLong("at") > seen }.forEach { n ->
                val tag = "news:${n.optString("tag")}"
                val intent = Intent(context, MainActivity::class.java).apply {
                    action = MainActivity.INTENT_PAGE
                    putExtra(EXTRA_PAGE, n.optString("url"))
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
                showOn(context, Notifications.CHANNEL_NEW_CHAPTERS, tag, to = PendingIntent.getActivity(context, tag.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)) {
                    setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
                    setContentTitle(n.optString("title"))
                    setContentText(n.optString("body"))
                    setWhen(n.optLong("at"))
                    setOnlyAlertOnce(false)
                }
            }
        }

        /** An invite to tell about again at [at] (Remind me): hidden until then. */
        fun remindLater(context: Context, id: String, at: Long) {
            prefs.edit().putLong("remind:$id", at).apply()
            cancelTag(context, "party:$id")
        }

        /** The server says it's time: the next check tells about it. */
        fun remindNow(context: Context, id: String) {
            if (prefs.contains("remind:$id")) prefs.edit().putLong("remind:$id", 1L).apply()
        }

        /** when a reminded invite comes back (0: not hidden) */
        fun hiddenUntil(id: String) = prefs.getLong("remind:$id", 0L)

        /** The conversation was read or muted: its notification goes. */
        fun cancel(context: Context, with: String) = cancelTag(context, "chat:$with")

        fun cancelAnnouncement(context: Context) = cancelTag(context, "announcement")

        private fun cancelTag(context: Context, tag: String) = NotificationManagerCompat.from(context).cancel(TAG + tag, ID)

        private fun openUpdates(context: Context): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                action = tachiyomi.core.common.Constants.SHORTCUT_UPDATES
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            return PendingIntent.getActivity(context, "updates".hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        private fun open(context: Context, tag: String, with: String?): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                action = MainActivity.INTENT_SOCIAL
                if (with != null) putExtra(EXTRA_WITH, with)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            return PendingIntent.getActivity(context, tag.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        private fun show(context: Context, tag: String, with: String?, block: NotificationCompat.Builder.() -> Unit) =
            showOn(context, Notifications.CHANNEL_SOCIAL, tag, with, block = block)

        private fun showOn(context: Context, channel: String, tag: String, with: String? = null, updates: Boolean = false, to: PendingIntent? = null, block: NotificationCompat.Builder.() -> Unit) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                PermissionChecker.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PermissionChecker.PERMISSION_GRANTED
            ) {
                return
            }
            val n = NotificationCompat.Builder(context, channel).apply {
                setSmallIcon(R.drawable.ic_tachi)
                setContentIntent(to ?: if (updates) openUpdates(context) else open(context, tag, with))
                setAutoCancel(true)
                // a burst ("3 new messages") updates it quietly
                setOnlyAlertOnce(true)
                setGroup("tw_social")
                block()
            }.build()
            NotificationManagerCompat.from(context).notify(TAG + tag, ID, n)
        }

        private fun notifyChat(context: Context, c: TwSocial.Conversation) {
            val shared = TwSocial.shared(c.with)
            val called = TwSocial.title(c.with)
            val many = c.unread > 1
            var title = when {
                !shared || many -> called
                else -> "${TwSocial.name(c.last.from)} · $called"
            }
            var text = if (many) "${c.unread} new messages" else c.last.preview
            if (shared && c.mentions > 0) {
                // mentioned: who, and what they said
                val me = TwSocial.state.value.me
                val last = TwSocial.state.value.threads[c.with]?.lastOrNull { me in it.mentions } ?: c.last.takeIf { me in it.mentions }
                title = if (c.mentions > 1) "${c.mentions} mentions in $called" else "${TwSocial.name((last ?: c.last).from)} mentioned you"
                text = last?.preview ?: text
            }
            show(context, "chat:${c.with}", c.with) {
                setCategory(NotificationCompat.CATEGORY_MESSAGE)
                setContentTitle(title)
                setContentText(text)
                setStyle(NotificationCompat.BigTextStyle().bigText(if (many && c.mentions == 0) "$text\n${TwSocial.name(c.last.from)}: ${c.last.preview}" else text))
                setWhen(c.last.at)
                with(TwChatActions) { chatActions(context, c.with) }
            }
        }

        /** Android keeps a notification that was answered until it's posted again: it shows the answer for a moment, then goes. */
        fun replied(context: Context, with: String, text: String) = show(context, "chat:$with", with) {
            setCategory(NotificationCompat.CATEGORY_MESSAGE)
            setContentTitle(TwSocial.title(with))
            setContentText("You: $text")
            setSilent(true)
            setTimeoutAfter(3000)
        }

        /** An answer typed in the notification that didn't go out: its words stay there, to try again. */
        fun replyFailed(context: Context, with: String, text: String, why: String?) = show(context, "chat:$with", with) {
            setCategory(NotificationCompat.CATEGORY_MESSAGE)
            setContentTitle("Not sent to ${TwSocial.title(with)}")
            setContentText(text)
            setStyle(NotificationCompat.BigTextStyle().bigText("$text\n${why ?: "The server couldn't be reached"}"))
            with(TwChatActions) { chatActions(context, with) }
        }

        private fun notifyShares(context: Context, unseen: List<TwSocial.Share>) {
            if (unseen.isEmpty()) return
            val one = unseen.singleOrNull()
            val from = unseen.map { it.from }.distinct()
            show(context, "shares", null) {
                setCategory(NotificationCompat.CATEGORY_SOCIAL)
                if (one != null) {
                    setContentTitle(TwSocial.name(one.from) + if (one.series.kind == "book") " shared a book with you" else " recommended")
                    setContentText(one.series.title + if (one.note.isNotBlank()) " · “${one.note}”" else "")
                } else {
                    setContentTitle(if (from.size == 1) "${TwSocial.name(from[0])} recommended ${unseen.size} series" else "${unseen.size} recommendations")
                    setContentText(unseen.take(4).joinToString(", ") { it.series.title })
                    setStyle(NotificationCompat.BigTextStyle().bigText(unseen.take(8).joinToString("\n") { "${it.series.title} · from ${TwSocial.name(it.from)}" }))
                }
                setWhen(unseen.maxOf { it.at })
            }
        }

        /** A planned watch party that's about to start, or has. */
        fun notifyPlan(context: Context, with: String, m: TwSocial.Message) {
            val plan = m.plan ?: return
            show(context, "plan:${m.id}", with) {
                setCategory(NotificationCompat.CATEGORY_REMINDER)
                val time = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(plan.time))
                setContentTitle(if (plan.time <= System.currentTimeMillis()) "Time to watch together" else "Watching together at $time")
                setContentText(plan.series.title)
                setOnlyAlertOnce(false)
            }
        }

        private fun notifyInvite(context: Context, p: TwSocial.Party, reminder: Boolean = false) {
            show(context, "party:${p.id}", null) {
                setCategory(NotificationCompat.CATEGORY_SOCIAL)
                setContentTitle(if (reminder) "The watch party is still on" else "${TwSocial.name(p.host)} invited you to watch together")
                val text = listOf(p.series.title, p.episode.name).filter { it.isNotBlank() }.joinToString(" · ")
                setContentText(text)
                if (p.note.isNotBlank()) setStyle(NotificationCompat.BigTextStyle().bigText("$text\n“${p.note}”"))
                if (reminder) setOnlyAlertOnce(false)
            }
        }
    }
}
