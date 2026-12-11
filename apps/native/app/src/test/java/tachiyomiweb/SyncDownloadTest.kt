package tachiyomiweb

import eu.kanade.tachiyomi.data.backup.models.Backup
import io.kotest.matchers.ints.shouldBeGreaterThan
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.protobuf.ProtoBuf
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import java.io.File

/**
 * Tachiyomi Web: checks that a library downloaded from a Tachiyomi Web server (GET /api/sync/content)
 * decodes as the app decodes it. A download the app can't read makes it replace the server's library.
 *
 *   TW_SYNC_FILE=<downloaded file> ./gradlew :app:testReleaseUnitTest --tests tachiyomiweb.SyncDownloadTest
 *
 * Skipped without TW_SYNC_FILE.
 */
@OptIn(ExperimentalSerializationApi::class)
class SyncDownloadTest {

    @Test
    fun `server download decodes`() {
        val path = System.getenv("TW_SYNC_FILE")
        assumeTrue(!path.isNullOrBlank(), "TW_SYNC_FILE not set")
        val backup = ProtoBuf.decodeFromByteArray(Backup.serializer(), File(path!!).readBytes())
        val chapters = backup.backupManga.sumOf { it.chapters.size }
        val history = backup.backupManga.sumOf { it.history.size }
        println(
            "TW_SYNC decoded: ${backup.backupManga.size} manga (${backup.backupManga.count { it.favorite }} in library), " +
                "$chapters chapters, $history history, ${backup.backupCategories.size} categories, " +
                "${backup.backupSources.size} sources",
        )
        backup.backupManga.size shouldBeGreaterThan 0
    }
}
