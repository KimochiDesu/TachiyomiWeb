package eu.kanade.tachiyomi.data.sync.service

import android.content.Context
import eu.kanade.tachiyomi.data.backup.models.Backup
import eu.kanade.tachiyomi.data.backup.models.BackupManga
import eu.kanade.tachiyomi.data.backup.models.BackupMangaKey
import kotlinx.serialization.protobuf.ProtoBuf
import logcat.LogPriority
import logcat.logcat
import java.io.File
import java.security.MessageDigest
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/**
 * Tachiyomi Web: what the server's library was after this app's last sync, so a sync downloads and uploads
 * only what changed.
 *
 * snapshot.pb.gz is the whole backup the app last uploaded: the server's library at that sync's ETag, in the
 * app's own form. snapshot.idx holds that ETag and a hash of each entry (and of the rest: categories, saved
 * searches, feed). Both count only while that ETag is the one the app syncs from (SyncPreferences.lastSyncEtag),
 * which is cleared on sign-in, sign-out and when applying a sync failed: then the next sync is a whole one.
 */
internal class TachiyomiWebSyncSnapshot(context: Context, private val protoBuf: ProtoBuf) {

    private val dir = File(context.filesDir, "tw-sync")
    private val data = File(dir, "snapshot.pb.gz")
    private val index = File(dir, "snapshot.idx")

    /** The entries' hashes by [key] (and [REST] for the rest), if the snapshot is the server's library at [etag]. */
    fun hashes(etag: String): Map<String, ByteArray>? {
        if (etag.isEmpty() || !data.exists()) return null
        return try {
            val lines = index.readLines()
            if (lines.firstOrNull() != etag) return null
            lines.drop(1).filter { it.isNotEmpty() }.associate { line ->
                val (hex, key) = line.split('\t', limit = 2)
                key to hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            }
        } catch (e: Exception) {
            null
        }
    }

    /** The whole backup of the snapshot, or null if it can't be read. */
    fun load(): Backup? = try {
        GZIPInputStream(data.inputStream().buffered()).use {
            protoBuf.decodeFromByteArray(Backup.serializer(), it.readBytes())
        }
    } catch (e: Exception) {
        logcat(LogPriority.WARN) { "Couldn't read the sync snapshot: ${e.message}" }
        null
    }

    /** Remembers [backup] as the server's library at [etag]. */
    fun save(backup: Backup, etag: String) {
        try {
            val kept = backup.copy(backupPreferences = emptyList(), backupSourcePreferences = emptyList())
            if (kept.backupManga.any { '\n' in key(it) }) return clear()
            dir.mkdirs()
            index.delete() // not valid while it's being replaced
            val tmp = File(dir, "snapshot.pb.gz.tmp")
            GZIPOutputStream(tmp.outputStream().buffered()).use {
                it.write(protoBuf.encodeToByteArray(Backup.serializer(), kept))
            }
            if (!tmp.renameTo(data)) return clear()
            val text = buildString {
                appendLine(etag)
                appendLine("${hashOfRest(kept).hex()}\t$REST")
                for (m in kept.backupManga) appendLine("${hashOf(m).hex()}\t${key(m)}")
            }
            val tmpIndex = File(dir, "snapshot.idx.tmp")
            tmpIndex.writeText(text)
            if (!tmpIndex.renameTo(index)) clear()
        } catch (e: Exception) {
            logcat(LogPriority.WARN) { "Couldn't save the sync snapshot: ${e.message}" }
            clear()
        }
    }

    fun clear() {
        index.delete()
        data.delete()
    }

    fun hashOf(manga: BackupManga): ByteArray = sha256(protoBuf.encodeToByteArray(BackupManga.serializer(), manga))

    /** Everything but the entries (and the sources and settings, which the server doesn't keep). */
    fun hashOfRest(backup: Backup): ByteArray = sha256(
        protoBuf.encodeToByteArray(
            Backup.serializer(),
            Backup(
                backupManga = emptyList(),
                backupCategories = backup.backupCategories,
                backupSavedSearches = backup.backupSavedSearches,
                backupFeeds = backup.backupFeeds,
                hasFeeds = backup.hasFeeds,
            ),
        ),
    )

    /**
     * The upload for [backup] when the server's library is the snapshot's ([known]) plus the entries in
     * [serverChanged]: the entries that differ from the snapshot or changed on the server, and the ones that
     * left the library. Null when there is nothing to upload.
     */
    fun partialUpload(backup: Backup, known: Map<String, ByteArray>, serverChanged: Set<String>): Backup? {
        val keys = HashSet<String>(backup.backupManga.size * 2)
        val changed = backup.backupManga.filter { m ->
            val k = key(m)
            keys += k
            k in serverChanged || known[k]?.contentEquals(hashOf(m)) != true
        }
        val removed = (known.keys - REST + serverChanged).filter { it !in keys }.mapNotNull(::keyToManga)
        if (changed.isEmpty() && removed.isEmpty() && serverChanged.isEmpty() &&
            known[REST]?.contentEquals(hashOfRest(backup)) == true
        ) {
            return null
        }
        return backup.copy(
            backupManga = changed,
            backupSources = backup.backupSources.filter { s -> changed.any { it.source == s.sourceId } },
            backupPreferences = emptyList(),
            backupSourcePreferences = emptyList(),
            twPartial = true,
            twRemoved = removed,
        )
    }

    /** The server's whole library: the snapshot with the entries of a partial download put in. */
    fun apply(snapshot: Backup, partial: Backup): Backup {
        val replaced = partial.backupManga.map(::key).toSet() + partial.twRemoved.map { "${it.source}|${it.url}" }
        return snapshot.copy(
            backupManga = snapshot.backupManga.filter { key(it) !in replaced } + partial.backupManga,
            backupCategories = partial.backupCategories,
            backupSources = (snapshot.backupSources + partial.backupSources).distinctBy { it.sourceId },
            backupPreferences = emptyList(),
            backupSourcePreferences = emptyList(),
            backupSavedSearches = partial.backupSavedSearches,
            backupFeeds = partial.backupFeeds,
            hasFeeds = partial.hasFeeds,
            twPartial = false,
            twRemoved = emptyList(),
        )
    }

    companion object {
        const val REST = "\u0000rest"

        /** Deletes the snapshot (signing out, or into another account). */
        fun forget(context: Context) {
            File(context.filesDir, "tw-sync").deleteRecursively()
        }

        fun key(manga: BackupManga) = "${manga.source}|${manga.url}"

        private fun keyToManga(key: String): BackupMangaKey? {
            val at = key.indexOf('|')
            val source = key.substring(0, at.coerceAtLeast(0)).toLongOrNull() ?: return null
            return BackupMangaKey(source, key.substring(at + 1))
        }

        private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

        private fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)
    }
}
