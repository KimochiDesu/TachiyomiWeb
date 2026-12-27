package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.tachiyomi.data.backup.models.BackupChapter
import eu.kanade.tachiyomi.data.backup.models.BackupHistory
import eu.kanade.tachiyomi.data.backup.models.BackupManga
import io.kotest.matchers.shouldBe
import org.junit.jupiter.api.Test

/** Tachiyomi Web: when a sync puts the history of a series outside the library on this device. */
class SyncHistoryTest {
    private fun manga(lastRead: Long, chapter: String = "/1") = BackupManga(
        source = 1,
        url = "/m",
        favorite = false,
        chapters = listOf(BackupChapter(url = "/1", name = "1")),
        history = listOf(BackupHistory(url = chapter, lastRead = lastRead)),
    )

    @Test
    fun `read elsewhere is applied, what is known or removed here is not`() {
        readSince(manga(100), emptyMap()) shouldBe true
        readSince(manga(100), mapOf("/1" to 50L)) shouldBe true
        readSince(manga(100), mapOf("/1" to 100L)) shouldBe false
        // removed here after it was read there: it stays removed; read again since: it's back
        readSince(manga(100), mapOf("/1" to -150L)) shouldBe false
        readSince(manga(200), mapOf("/1" to -150L)) shouldBe true
        // a chapter the series doesn't list would be applied again at every sync
        readSince(manga(100, chapter = "/gone"), emptyMap()) shouldBe false
    }

    @Test
    fun `finishing a chapter elsewhere counts more than pages turned here`() {
        fun chapter(read: Boolean, page: Long, at: Long, version: Long) =
            BackupChapter(url = "/1", name = "1", read = read, lastPageRead = page, lastModifiedAt = at, version = version)
        val finished = chapter(read = true, page = 19, at = 200, version = 6)
        finishedElsewhere(chapter(read = false, page = 5, at = 150, version = 9), finished, lastSync = 100) shouldBe true
        // finished before the last sync, and begun again here since: that stays
        finishedElsewhere(chapter(read = false, page = 5, at = 350, version = 9), finished, lastSync = 300) shouldBe false
        // marked as unread here
        finishedElsewhere(chapter(read = false, page = 0, at = 150, version = 7), finished, lastSync = 100) shouldBe false
    }
}
