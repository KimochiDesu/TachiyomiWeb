package eu.kanade.tachiyomi.ui.widget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import androidx.core.graphics.createBitmap

/**
 * Tachiyomi Web: draws the widgets' covers as panels of a manga page, with a slanted cut and screentone. The tone and
 * the cut are only shapes: the layout gives them the phone's colors, so they follow its theme without drawing again.
 */
object TwWidgetArt {

    /** Where the cut meets the panel's lower edge, as a part of its width; the text stays left of it. */
    private const val CUT = 0.52f
    private const val SLANT = 0.24f

    private fun draw(width: Int, height: Int, config: Bitmap.Config = Bitmap.Config.ARGB_8888, block: Canvas.(Float, Float) -> Unit) =
        createBitmap(width, height, config).also { Canvas(it).block(width.toFloat(), height.toFloat()) }

    private fun foot(w: Float) = w * CUT
    private fun head(w: Float, h: Float) = foot(w) + h * SLANT

    /** The panel's cover, right of the cut. [round]: of its upper corner, and of the lower one if [closed]. */
    fun cover(cover: Bitmap, width: Int, height: Int, round: Float, closed: Boolean) = draw(width, height) { w, h ->
        val low = if (closed) round else 0f
        clipPath(Path().apply { addRoundRect(RectF(0f, 0f, w, h), floatArrayOf(0f, 0f, round, round, low, low, 0f, 0f), Path.Direction.CW) })
        clipPath(Path().apply { moveTo(head(w, h), 0f); lineTo(w, 0f); lineTo(w, h); lineTo(foot(w), h); close() })
        drawBitmap(cover, crop(cover, w - foot(w), h), RectF(foot(w), 0f, w, h), Paint(Paint.FILTER_BITMAP_FLAG))
    }

    /** Screentone left of the cut, or over the [whole] panel: dots that grow towards the right and the lower edge. */
    fun tone(width: Int, height: Int, dp: Float, whole: Boolean) = draw(width, height, Bitmap.Config.ALPHA_8) { w, h ->
        if (!whole) clipPath(Path().apply { moveTo(0f, 0f); lineTo(head(w, h), 0f); lineTo(foot(w), h); lineTo(0f, h); close() })
        val end = if (whole) w else foot(w)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val step = 6f * dp
        var row = 0
        var y = 0f
        while (y < h + step) {
            var x = if (row % 2 == 0) 0f else step / 2
            while (x < maxOf(end, head(w, h))) {
                val near = ((x / end) * 0.75f + (y / h) * 0.45f - 0.45f).coerceIn(0f, 0.75f)
                if (near > 0.05f) drawCircle(x, y, step * 0.55f * near, paint)
                x += step
            }
            y += step / 2
            row++
        }
    }

    /** The cut itself. */
    fun gutter(width: Int, height: Int, dp: Float) = draw(width, height, Bitmap.Config.ALPHA_8) { w, h ->
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 4f * dp
        }
        // past both edges, so its ends aren't seen
        drawLine(head(w, h) + SLANT * h, -h, foot(w) - SLANT * h, 2 * h, paint)
    }

    /** A row's cover, with the same slant. */
    fun slice(cover: Bitmap?, width: Int, height: Int) = draw(width, height) { w, h ->
        val lean = h * SLANT
        clipPath(Path().apply { moveTo(lean, 0f); lineTo(w, 0f); lineTo(w - lean, h); lineTo(0f, h); close() })
        if (cover != null) drawBitmap(cover, crop(cover, w, h), RectF(0f, 0f, w, h), Paint(Paint.FILTER_BITMAP_FLAG)) else drawColor(Color.GRAY)
    }

    /** A cover that fills a card, down to its title's [band]. [band]: its height on the left. */
    fun poster(cover: Bitmap, width: Int, height: Int, dp: Float, round: Float, band: Float) = draw(width, height) { w, h ->
        clipPath(Path().apply { addRoundRect(0f, 0f, w, h, round, round, Path.Direction.CW) })
        clipPath(above(w, h - band - 3f * dp))
        drawBitmap(cover, crop(cover, w, h), RectF(0f, 0f, w, h), Paint(Paint.FILTER_BITMAP_FLAG))
    }

    /** The band under a card's cover, for its title; the whole card without a cover. */
    fun band(width: Int, height: Int, round: Float, band: Float?) = draw(width, height, Bitmap.Config.ALPHA_8) { w, h ->
        clipPath(Path().apply { addRoundRect(0f, 0f, w, h, round, round, Path.Direction.CW) })
        if (band != null) clipOutPath(above(w, h - band))
        drawColor(Color.BLACK)
    }

    /** What's above a slanted line that ends at [y] on the left, higher on the right. */
    private fun above(w: Float, y: Float) = Path().apply { moveTo(0f, 0f); lineTo(w, 0f); lineTo(w, y - w * 0.09f); lineTo(0f, y); close() }

    /** The [i]th of [n] slanted strips side by side; the outer edges are straight. */
    private fun strip(i: Int, n: Int, w: Float, h: Float) = Path().apply {
        val lean = h * SLANT / 2
        fun edge(k: Int, by: Float) = if (k == 0 || k == n) w * k / n else w * k / n + by
        moveTo(edge(i, lean), 0f); lineTo(edge(i + 1, lean), 0f); lineTo(edge(i + 1, -lean), h); lineTo(edge(i, -lean), h); close()
    }

    /** A page of slanted strips, one for each cover; where there's none it stays clear. */
    fun strips(covers: List<Bitmap?>, width: Int, height: Int, round: Float) = draw(width, height) { w, h ->
        clipPath(Path().apply { addRoundRect(RectF(0f, 0f, w, h), floatArrayOf(round, round, round, round, 0f, 0f, 0f, 0f), Path.Direction.CW) })
        val lean = h * SLANT / 2
        covers.forEachIndexed { i, c ->
            if (c == null) return@forEachIndexed
            save()
            clipPath(strip(i, covers.size, w, h))
            val at = RectF(w * i / covers.size - lean, 0f, w * (i + 1) / covers.size + lean, h)
            drawBitmap(c, crop(c, at.width(), h), at, Paint(Paint.FILTER_BITMAP_FLAG))
            restore()
        }
    }

    /** The cuts between [n] strips. */
    fun cuts(n: Int, width: Int, height: Int, dp: Float) = draw(width, height, Bitmap.Config.ALPHA_8) { w, h ->
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 3f * dp
        }
        val lean = h * SLANT
        for (i in 1 until n) drawLine(w * i / n + lean, -h / 2, w * i / n - lean, h * 1.5f, paint)
    }

    /**
     * Weeks of days as screentone, a column for each week from Monday, this one last: the more there was in a day, the
     * bigger its dot. In [into], as many weeks as fit. [day]: today's number (days since 1970).
     */
    fun days(count: Map<Long, Int>, day: Long, width: Int, height: Int, into: RectF) = draw(width, height, Bitmap.Config.ALPHA_8) { _, _ ->
        val cell = into.height() / 7
        val weeks = (into.width() / cell).toInt()
        // 1970 began on a Thursday
        val weekday = Math.floorMod(day + 3, 7L)
        val first = day - weekday - (weeks - 1) * 7
        val most = (first..day).maxOfOrNull { count[it] ?: 0 }?.coerceAtLeast(1) ?: 1
        val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = cell * 0.09f
        }
        for (d in first..day) {
            val at = (d - first).toInt()
            val x = into.right - (weeks - at / 7 - 0.5f) * cell
            val y = into.top + (at % 7 + 0.5f) * cell
            val n = count[d] ?: 0
            fill.alpha = if (n > 0) 255 else 90
            drawCircle(x, y, cell * if (n > 0) 0.18f + 0.24f * kotlin.math.sqrt(n / most.toFloat()) else 0.09f, fill)
            if (d == day) drawCircle(x, y, cell * 0.47f, ring)
        }
    }

    /** The part of a cover that fills [w] x [h]: its middle, and rather its upper part, where faces are. */
    private fun crop(cover: Bitmap, w: Float, h: Float): Rect {
        val scale = maxOf(w / cover.width, h / cover.height)
        val cw = (w / scale).toInt().coerceIn(1, cover.width)
        val ch = (h / scale).toInt().coerceIn(1, cover.height)
        val x = (cover.width - cw) / 2
        val y = ((cover.height - ch) * 0.25f).toInt()
        return Rect(x, y, x + cw, y + ch)
    }
}
