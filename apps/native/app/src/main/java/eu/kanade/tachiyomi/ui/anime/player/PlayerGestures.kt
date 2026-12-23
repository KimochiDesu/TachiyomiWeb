package eu.kanade.tachiyomi.ui.anime.player

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioManager
import android.provider.Settings
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.TimeBar
import eu.kanade.tachiyomi.util.system.toast
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Tachiyomi Web: the video player's touch controls, around the player's own view: swipe up or down on the left half
 * for brightness and on the right half for volume, tap a side twice (or more) to skip 10 seconds, hold for double
 * speed. A single tap, and touches on the player's buttons and time bar, stay the player's.
 */
@SuppressLint("ViewConstructor")
@UnstableApi
class PlayerGestures(context: Context, private val on: Callbacks) : FrameLayout(context) {

    enum class Kind { Brightness, Volume, Back, Forward, Speed }

    /** What a gesture is doing, shown over the video for a moment; [level] 0..1 for brightness and volume */
    data class Hint(val kind: Kind, val text: String, val level: Float? = null)

    interface Callbacks {
        val controlsVisible: Boolean

        /** the screen's brightness for this window, 0..1, or below 0 when it's the phone's own */
        var brightness: Float

        fun skip(seconds: Int)

        /** the speed while held, or null when it can't be changed now */
        fun hold(): Float?
        fun release()
        fun hideControls()

        /** null: over */
        fun hint(h: Hint?)
    }

    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private val edge = 32 * resources.displayMetrics.density

    private var downX = 0f
    private var downY = 0f
    private var downAt = 0L
    private var lastY = 0f
    private var ignore = false // on one of the player's own controls, or a second finger
    private var moved = false
    private var taken = false // this touch is a gesture: the player no longer gets it
    private var drag: Kind? = null
    private var level = 0f
    private var held = false

    // taps in a row on the same side
    private var tapUpAt = 0L
    private var tapSide = 0
    private var tapOnControl = false
    private var skipped = 0

    private val holdStart = Runnable {
        val speed = on.hold() ?: return@Runnable
        held = true
        take()
        on.hint(Hint(Kind.Speed, "${speed.toString().removeSuffix(".0")}× speed"))
    }

    /** -1 the left third, 1 the right third, 0 between */
    private fun side(x: Float) = if (x < width / 3f) -1 else if (x > width * 2 / 3f) 1 else 0

    private fun take() {
        if (taken) return
        taken = true
        // what the player had of this touch doesn't become a tap
        val now = android.os.SystemClock.uptimeMillis()
        val cancel = MotionEvent.obtain(downAt, now, MotionEvent.ACTION_CANCEL, downX, downY, 0)
        super.dispatchTouchEvent(cancel)
        cancel.recycle()
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = ev.x
                downY = ev.y
                lastY = ev.y
                downAt = ev.eventTime
                moved = false
                taken = false
                drag = null
                held = false
                val again = ev.eventTime - tapUpAt < ViewConfiguration.getDoubleTapTimeout() && side(ev.x) == tapSide && tapSide != 0
                // the first tap brings the controls up: a second one on a button that wasn't there is still a second tap
                ignore = if (again) tapOnControl else on.controlsVisible && onControl(this, ev.x, ev.y)
                tapOnControl = ignore
                if (!again) skipped = 0
                if (again && !ignore) {
                    // the player never sees this touch
                    taken = true
                    skipped += 10
                    on.skip(tapSide * 10)
                    on.hideControls()
                    on.hint(Hint(if (tapSide < 0) Kind.Back else Kind.Forward, "$skipped s"))
                    return true
                }
                if (!ignore) postDelayed(holdStart, ViewConfiguration.getLongPressTimeout().toLong())
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                removeCallbacks(holdStart)
                if (!taken) ignore = true
            }
            MotionEvent.ACTION_MOVE -> if (!ignore) onMove(ev)
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                removeCallbacks(holdStart)
                if (held) {
                    on.release()
                    on.hint(null)
                }
                val tap = ev.actionMasked == MotionEvent.ACTION_UP && !moved && !held && drag == null
                tapUpAt = if (tap) ev.eventTime else 0L
                tapSide = side(downX)
            }
        }
        if (taken) return true
        super.dispatchTouchEvent(ev)
        return true
    }

    private fun onMove(ev: MotionEvent) {
        val dx = ev.x - downX
        val dy = ev.y - downY
        if (!moved && (abs(dx) > slop || abs(dy) > slop)) {
            moved = true
            removeCallbacks(holdStart)
            // the screen's top and bottom edges are for the phone's own swipes
            if (!taken && abs(dy) > abs(dx) * 1.5f && downY > edge && downY < height - edge) {
                take()
                lastY = ev.y
                drag = if (downX < width / 2f) Kind.Brightness else Kind.Volume
                level = if (drag == Kind.Brightness) brightnessNow() else volumeNow()
            }
        }
        val kind = drag ?: return
        // most of the height is the whole range
        level = (level + (lastY - ev.y) / (height * 0.75f)).coerceIn(0f, 1f)
        lastY = ev.y
        if (kind == Kind.Brightness) {
            on.brightness = level.coerceAtLeast(0.01f)
        } else {
            val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            // refused in Do not disturb on some phones
            runCatching { audio.setStreamVolume(AudioManager.STREAM_MUSIC, (level * max).roundToInt(), 0) }
                .onFailure { context.toast("The phone didn't allow changing the volume") }
        }
        on.hint(Hint(kind, "${(level * 100).roundToInt()}%", level))
    }

    private fun volumeNow() =
        audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)

    private fun brightnessNow(): Float = on.brightness.takeIf { it >= 0 }
        ?: runCatching { Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS) / 255f }.getOrDefault(0.5f).coerceIn(0f, 1f)

    /** The point is on a button or the time bar (not on the views as wide as the screen, which only take taps). */
    private fun onControl(group: ViewGroup, x: Float, y: Float): Boolean {
        for (i in group.childCount - 1 downTo 0) {
            val v = group.getChildAt(i)
            if (v.visibility != View.VISIBLE || v.alpha == 0f) continue
            val cx = x + group.scrollX - v.left - v.translationX
            val cy = y + group.scrollY - v.top - v.translationY
            if (cx < 0 || cy < 0 || cx >= v.width || cy >= v.height) continue
            if (v is TimeBar || (v.isClickable && v.width < width * 0.6f)) return true
            if (v is ViewGroup && onControl(v, cx, cy)) return true
        }
        return false
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(holdStart)
        super.onDetachedFromWindow()
    }
}
