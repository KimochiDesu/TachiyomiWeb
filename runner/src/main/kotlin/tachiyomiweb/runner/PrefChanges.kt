package tachiyomiweb.runner

import android.widget.Toast
import androidx.preference.Preference
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive

/**
 * Saving one setting of an extension's settings screen, as Android's settings screen does: the extension's change
 * listener runs first and the value is saved only if it agrees.
 *
 * Some extensions start work from that listener and update the screen when it ends: Jellyfin logs in from a coroutine
 * when the address, user name or password change, then posts the library list to the main thread and turns "Select
 * media library" on. Answering at once would show the screen from before the login, so this waits while that work is
 * going: while the screen the listener left behind differs from one built afresh from the saved settings (Jellyfin
 * shows "Loading..." there), and until it stops changing. Toasts made meanwhile come back as messages: a failed login
 * says why only in a toast.
 */
object PrefChanges {
    /** The longest wait for work a change listener started (a login on a slow server, say). */
    private const val MAX_WAIT_MS = 20_000L
    private const val POLL_MS = 100L

    /** How long the listener's screen must stay the same before its work counts as done. */
    private const val QUIET_MS = 400L

    class Result(
        val messages: List<String>,
    )

    /**
     * Applies [raw] to the setting at [position] of [screen] (built with [build], the source's screen builder), then
     * waits for what the change listener started. The caller rebuilds the screen it answers with.
     */
    fun apply(
        screen: List<Preference>,
        position: Int,
        raw: JsonElement,
        build: () -> List<Preference>,
    ): Result {
        val toastsBefore = Toast.shownCount()
        val pref = screen.getOrNull(position) ?: throw IllegalArgumentException("No such setting")
        val value = jsonToPrefValue(pref, raw)
        if (pref.callChangeListener(value)) pref.saveNewValue(value)
        waitForListenerWork(screen, position, build)
        // a toast posted to the main thread as the work ended
        Thread.sleep(50)
        return Result(Toast.shownSince(toastsBefore).filter { it.isNotBlank() }.distinct())
    }

    private fun waitForListenerWork(
        screen: List<Preference>,
        position: Int,
        build: () -> List<Preference>,
    ) {
        fun shown() = snapshot(screen, position)
        fun settled(now: JsonArray) = runCatching { now == snapshot(build(), position) }.getOrDefault(true)

        var last = shown()
        // the usual case: the listener left nothing behind that the saved settings don't explain
        if (settled(last)) return
        val deadline = System.currentTimeMillis() + MAX_WAIT_MS
        var changedAt = 0L
        while (System.currentTimeMillis() < deadline) {
            Thread.sleep(POLL_MS)
            val now = shown()
            if (now != last) {
                last = now
                changedAt = System.currentTimeMillis()
                continue
            }
            if (settled(now)) return
            // the work changed the screen and then stayed put: it's done, even if the result isn't what a fresh
            // screen shows (a summary it wrote, say)
            if (changedAt != 0L && System.currentTimeMillis() - changedAt >= QUIET_MS) return
        }
    }

    /** What a screen shows, without the setting being changed (its own listener may well rewrite its summary). */
    private fun snapshot(
        screen: List<Preference>,
        position: Int,
    ) = JsonArray(
        screen.mapIndexed { i, p ->
            if (i == position) JsonPrimitive("changed") else runCatching { p.toJson() }.getOrElse { JsonPrimitive("error") }
        },
    )

    /** The answer: the screen, or with `messages: true` in the request, the screen and what the extension said. */
    fun answer(
        body: JsonObject,
        screen: List<Preference>,
        result: Result,
    ): JsonElement {
        val prefs = JsonArray(screen.map { it.toJson() })
        val wantsMessages = (body["messages"] as? JsonPrimitive)?.content == "true"
        return if (wantsMessages) {
            JsonObject(mapOf("preferences" to prefs, "messages" to JsonArray(result.messages.map { JsonPrimitive(it) })))
        } else {
            prefs
        }
    }

    fun position(body: JsonObject) = body["position"]!!.jsonPrimitive.content.toInt()
}
