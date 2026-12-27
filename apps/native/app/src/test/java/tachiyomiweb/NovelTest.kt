package tachiyomiweb

import eu.kanade.tachiyomi.ui.novel.NovelBlock
import eu.kanade.tachiyomi.ui.novel.NovelPlaces
import eu.kanade.tachiyomi.ui.novel.novelBlocks
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

/** Tachiyomi Web: a novel's chapter as the app's reader shows it, and how far it was read. */
class NovelTest {
    private fun words(b: NovelBlock) = (b as NovelBlock.Words).text.text

    @Test
    fun `text and pictures are kept, the rest is dropped`() {
        val b = novelBlocks(
            "<h2>One</h2><p> A <b>bold</b>\n word.</p><script>x()</script><p style='display: none'>junk</p>" +
                "first<br>second<img src='/a.jpg' onerror='x()'><hr><ul><li>item</li></ul><img src='javascript:x()'>",
            "https://site.example/n/1",
        )
        assertEquals(listOf("One", "A bold word.", "first", "second"), b.take(4).map(::words))
        assertEquals(true, (b[0] as NovelBlock.Words).heading)
        assertEquals(NovelBlock.Picture("https://site.example/a.jpg"), b[4])
        assertEquals(NovelBlock.Line, b[5])
        assertEquals("• item", words(b[6]))
        assertEquals(7, b.size)
    }

    @Test
    fun `plain text is split into its lines`() = assertEquals(listOf("one", "two"), novelBlocks("one\n\n two\n", null).map(::words))

    @Test
    fun `how far it was read`() {
        assertEquals(0, NovelPlaces.percent(0f, 0.3f))
        assertEquals(50, NovelPlaces.percent(0.4f, 0.6f))
        assertEquals(100, NovelPlaces.percent(0.7f, 1f))
        val p = NovelPlaces(novelBlocks("<p>${"a".repeat(140)}</p><p>${"b".repeat(740)}</p>", null)) // 200 and 800
        assertEquals(0.6f, p.at(1, 0.5f), 0.001f)
        val (block, part) = p.find(0.6f)
        assertEquals(1, block)
        assertEquals(0.5f, part, 0.001f)
        assertEquals(43, NovelPlaces.percent(0.3f, 0.6f)) // 42.9: rounded, or it slips back a little each time
        assertEquals(0, NovelPlaces(emptyList()).find(0.5f).first) // an empty chapter
    }
}
