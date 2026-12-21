package eu.kanade.tachiyomi.util.chapter

import tachiyomi.domain.chapter.model.Chapter

// Tachiyomi Web: "Vol. 2", "Season 2", "S2": what a chapter's number starts over in
private val PART = Regex("""\b(?:vol(?:ume)?|season|s)[ .]*(\d+)""", RegexOption.IGNORE_CASE)

private fun Chapter.part() = PART.find(name)?.groupValues?.get(1)?.toIntOrNull()

/**
 * Returns a copy of the list with duplicate chapters removed
 *
 * Tachiyomi Web: chapters without a number are kept, and so are the same numbers of one scanlator in different volumes
 * or seasons (as the website's src/lib/chapterVersions.ts).
 */
fun List<Chapter>.removeDuplicates(currentChapter: Chapter): List<Chapter> {
    val startsOver = filter { it.chapterNumber >= 0 }
        .groupBy { Triple(it.chapterNumber, it.mangaId, it.scanlator) }
        .filterValues { same -> same.mapNotNull { it.part() }.distinct().size > 1 }
        .keys.mapTo(HashSet()) { it.first }
    return groupBy {
        when {
            it.chapterNumber < 0 -> it.id
            it.chapterNumber in startsOver -> it.chapterNumber to it.part()
            else -> it.chapterNumber
        }
    }
        .map { (_, chapters) ->
            chapters.find { it.id == currentChapter.id }
                ?: chapters.find { it.scanlator == currentChapter.scanlator }
                ?: chapters.first()
        }
}
