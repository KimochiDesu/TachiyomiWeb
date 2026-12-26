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
}
