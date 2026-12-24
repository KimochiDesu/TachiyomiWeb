package tachiyomiweb.runner

import java.awt.Color
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.concurrent.Semaphore
import javax.imageio.IIOImage
import javax.imageio.ImageIO
import javax.imageio.ImageWriteParam

/**
 * Covers are shown at most about 200 px wide (twice that on sharp screens), but sources send them full size,
 * often 1–2 MB each: a library page of a few hundred covers was hundreds of MB. Covers are shrunk to [WIDTH] px
 * wide JPEGs once here; the server keeps the result (server/covers.mjs).
 */
object Thumbnails {
    const val WIDTH = 400

    /** pages with data saver on: still sharp on a phone */
    const val PAGE_WIDTH = 1000
    const val PAGE_QUALITY = 0.65f
    private const val SMALL_ENOUGH = 120_000 // bytes: a cover this small is sent as it is
    private const val QUALITY = 0.85f

    // a decoded full-size cover takes ~10–20 MB: only a few at a time, within the runner's memory limit
    private val slots = Semaphore(4)

    /** The cover shrunk, or null to send the original (already small, not an image Java reads, or no smaller). */
    fun shrink(bytes: ByteArray): ByteArray? = if (bytes.size < SMALL_ENOUGH) null else lighter(bytes, WIDTH, QUALITY, false)

    /** A page in fewer bytes, or null to send the original. */
    fun page(bytes: ByteArray): ByteArray? = lighter(bytes, PAGE_WIDTH, PAGE_QUALITY, true)

    /** [always]: also when it's narrow enough (long strips are). */
    private fun lighter(
        bytes: ByteArray,
        maxWidth: Int,
        quality: Float,
        always: Boolean,
    ): ByteArray? {
        slots.acquire()
        try {
            val img = ImageIO.read(ByteArrayInputStream(bytes)) ?: return null
            if (img.width <= maxWidth && !always) return null
            val width = minOf(img.width, maxWidth)
            val small = scale(img, width, maxOf(1, (img.height.toLong() * width / img.width).toInt()))
            val out = ByteArrayOutputStream()
            val writer = ImageIO.getImageWritersByFormatName("jpeg").next()
            try {
                ImageIO.createImageOutputStream(out).use { ios ->
                    writer.output = ios
                    val param = writer.defaultWriteParam.apply {
                        compressionMode = ImageWriteParam.MODE_EXPLICIT
                        compressionQuality = quality
                    }
                    writer.write(null, IIOImage(small, null, null), param)
                }
            } finally {
                writer.dispose()
            }
            return out.toByteArray().takeIf { it.size < bytes.size }
        } catch (e: Throwable) {
            return null
        } finally {
            slots.release()
        }
    }

    /** Halves the picture until it's close, then the last step: smoother than one big jump. */
    private fun scale(src: BufferedImage, width: Int, height: Int): BufferedImage {
        var img = src
        var w = src.width
        var h = src.height
        do {
            w = if (w / 2 >= width) w / 2 else width
            h = if (h / 2 >= height) h / 2 else height
            val next = BufferedImage(w, h, BufferedImage.TYPE_INT_RGB)
            val g = next.createGraphics()
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR)
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY)
            // transparent covers (PNG) get a white background, as in a JPEG
            g.color = Color.WHITE
            g.fillRect(0, 0, w, h)
            g.drawImage(img, 0, 0, w, h, null)
            g.dispose()
            img = next
        } while (w != width || h != height)
        return img
    }
}
