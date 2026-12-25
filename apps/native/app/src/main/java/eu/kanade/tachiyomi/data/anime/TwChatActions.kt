package eu.kanade.tachiyomi.data.anime

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import eu.kanade.tachiyomi.R
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.launch

/** Tachiyomi Web: "Reply" and "Mark as read" on a chat's notification, without opening the app. */
class TwChatActions : BroadcastReceiver() {

    @OptIn(DelicateCoroutinesApi::class)
    override fun onReceive(context: Context, intent: Intent) {
        val with = intent.getStringExtra(WITH) ?: return
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString()?.trim().orEmpty()
        if (intent.action == REPLY && text.isEmpty()) return
        val pending = goAsync()
        GlobalScope.launch(Dispatchers.IO) {
            try {
                if (intent.action == REPLY) {
                    runCatching { TwSocial.sendMessage(with, text) }.onFailure {
                        TwSocialNotifier.replyFailed(context, with, text, it.message)
                        return@launch
                    }
                }
                // read, on the server too; the notification goes either way
                runCatching { TwSocial.openMessages(with) }
                if (text.isEmpty()) TwSocialNotifier.cancel(context, with) else TwSocialNotifier.replied(context, with, text)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private const val REPLY = "tw.chat.REPLY"
        private const val READ = "tw.chat.READ"
        private const val WITH = "with"
        private const val TEXT = "text"

        fun NotificationCompat.Builder.chatActions(context: Context, with: String) {
            fun intent(what: String): PendingIntent {
                // Android writes the reply into the intent, so that one has to be changeable
                val change = if (what == REPLY && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else if (what == READ) PendingIntent.FLAG_IMMUTABLE else 0
                val i = Intent(context, TwChatActions::class.java).setAction(what).putExtra(WITH, with)
                return PendingIntent.getBroadcast(context, "$what:$with".hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or change)
            }
            // on a locked phone, both ask to unlock it first
            addAction(
                NotificationCompat.Action.Builder(R.drawable.ic_tachi, "Reply", intent(REPLY))
                    .addRemoteInput(RemoteInput.Builder(TEXT).setLabel("Message").build())
                    .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setShowsUserInterface(false).setAuthenticationRequired(true).build(),
            )
            addAction(
                NotificationCompat.Action.Builder(R.drawable.ic_tachi, "Mark as read", intent(READ))
                    .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).setAuthenticationRequired(true).build(),
            )
        }
    }
}
