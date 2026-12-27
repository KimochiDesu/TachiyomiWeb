package eu.kanade.tachiyomi.ui.novel

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.content.IntentCompat
import androidx.lifecycle.lifecycleScope
import eu.kanade.tachiyomi.data.novel.TwBooks
import eu.kanade.tachiyomi.ui.base.activity.BaseActivity
import eu.kanade.tachiyomi.ui.reader.ReaderActivity
import eu.kanade.tachiyomi.util.system.toast
import eu.kanade.tachiyomi.util.view.setComposeContent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Tachiyomi Web: "Open with" (or a share) of an EPUB or PDF from another app: adds the book and opens it. */
class BookActivity : BaseActivity() {
    init {
        registerSecureActivity(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uri = intent.data ?: IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
        // only what another app hands over, never a path (it could point at this app's own files)
        if (uri == null || uri.scheme != "content" || uri.authority.orEmpty().startsWith(packageName)) {
            toast("There's no book in this")
            return finish()
        }
        setComposeContent {
            Surface(Modifier.fillMaxSize()) { Box(contentAlignment = Alignment.Center) { CircularProgressIndicator() } }
        }
        lifecycleScope.launch {
            try {
                val (manga, chapter) = TwBooks.add(this@BookActivity, uri)
                startActivity(ReaderActivity.newIntent(this@BookActivity, manga, chapter))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                toast(e.message ?: "The file can't be read")
            }
            finish()
        }
    }
}
