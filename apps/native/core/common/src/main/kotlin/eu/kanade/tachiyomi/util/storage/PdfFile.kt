package eu.kanade.tachiyomi.util.storage

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import com.hippo.unifile.UniFile
import tachiyomi.core.common.storage.openFileDescriptor
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.InputStream
import kotlin.math.min
import kotlin.math.sqrt

/** Tachiyomi Web: a PDF, its pages drawn as pictures by Android. One page at a time: it can't do more at once. */
class PdfFile(context: Context, file: UniFile) : Closeable {
    private val renderer = file.openFileDescriptor(context, "r").let { fd ->
        try {
            PdfRenderer(fd)
        } catch (e: SecurityException) {
            fd.close()
            throw IllegalStateException("This PDF is locked with a password: save it without one first", e)
        } catch (e: Exception) {
            fd.close()
            throw IllegalStateException("This PDF can't be read: the file may be damaged", e)
        }
    }
    private var closed = false

    val pageCount = renderer.pageCount

    @Synchronized
    fun getPage(index: Int): InputStream {
        check(!closed) { "The PDF is closed" }
        val bitmap = renderer.openPage(index).use { page ->
            // sharp enough to zoom in, small enough for the memory of any phone
            val scale = min(WIDTH / page.width, sqrt(MAX_PIXELS / (page.width.toFloat() * page.height)))
            Bitmap.createBitmap((page.width * scale).toInt().coerceAtLeast(1), (page.height * scale).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888).also {
                it.eraseColor(Color.WHITE)
                page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            }
        }
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 92, out)
        bitmap.recycle()
        return ByteArrayInputStream(out.toByteArray())
    }

    @Synchronized
    override fun close() {
        if (closed) return
        closed = true
        renderer.close()
    }

    private companion object {
        const val WIDTH = 1800f
        const val MAX_PIXELS = 9_000_000f
    }
}
