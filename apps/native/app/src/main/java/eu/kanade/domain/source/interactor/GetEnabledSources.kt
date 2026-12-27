package eu.kanade.domain.source.interactor

import androidx.compose.runtime.snapshotFlow
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.data.novel.isNovel
import eu.kanade.tachiyomi.ui.anime.MediaMode
import eu.kanade.domain.source.service.SourcePreferences
import exh.source.BlacklistedSources
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import tachiyomi.domain.source.model.Pin
import tachiyomi.domain.source.model.Pins
import tachiyomi.domain.source.model.Source
import tachiyomi.domain.source.repository.SourceRepository
import tachiyomi.source.local.isLocal

class GetEnabledSources(
    private val repository: SourceRepository,
    private val preferences: SourcePreferences,
) {

    fun subscribe(): Flow<List<Source>> {
        return combine(
            preferences.pinnedSources.changes(),
            combine(
                preferences.enabledLanguages.changes(),
                preferences.disabledSources.changes(),
                preferences.lastUsedSource.changes(),
            ) { a, b, c -> Triple(a, b, c) },
            // SY -->
            combine(
                preferences.dataSaverExcludedSources.changes(),
                preferences.sourcesTabSourcesInCategories.changes(),
                preferences.sourcesTabCategoriesFilter.changes(),
            ) { a, b, c -> Triple(a, b, c) },
            // SY <--
            repository.getSources(),
        ) {
                pinnedSourceIds,
                (enabledLanguages, disabledSources, lastUsedSource),
                (excludedFromDataSaver, sourcesInCategories, sourceCategoriesFilter),
                sources,
            ->

            val sourcesAndCategories = sourcesInCategories.map {
                it.split('|').let { (source, test) -> source.toLong() to test }
            }
            val sourcesInSourceCategories = sourcesAndCategories.map { it.first }
            sources
                .filter { it.lang in enabledLanguages || it.isLocal() || isNovel(it.id) }
                .filterNot { it.id.toString() in disabledSources || it.id in BlacklistedSources.HIDDEN_SOURCES }
                .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })
                .flatMap {
                    val flag = if ("${it.id}" in pinnedSourceIds) Pins.pinned else Pins.unpinned
                    // SY -->
                    val categories = sourcesAndCategories.filter { (id) -> id == it.id }
                        .map(Pair<*, String>::second)
                        .toSet()
                    // SY <--
                    val source = it.copy(
                        pin = flag,
                        isExcludedFromDataSaver = it.id.toString() in excludedFromDataSaver,
                        categories = categories,
                    )
                    val toFlatten = mutableListOf(source)
                    if (source.id == lastUsedSource) {
                        toFlatten.add(source.copy(isUsedLast = true, pin = source.pin - Pin.Actual))
                    }
                    // SY -->
                    categories.forEach { category ->
                        toFlatten.add(source.copy(category = category, pin = source.pin - Pin.Actual))
                    }
                    if (
                        sourceCategoriesFilter &&
                        Pin.Actual !in toFlatten[0].pin &&
                        source.id in sourcesInSourceCategories
                    ) {
                        toFlatten.removeAt(0)
                    }
                    // SY <--
                    toFlatten
                }
        }
            // Tachiyomi Web: without what the NSFW filter hides
            .combine(TwNsfw.changes) { list, _ -> list.filter { TwNsfw.sourceShown(it.id) } }
            // and only the side shown: manga or novels
            .combine(snapshotFlow { MediaMode.novels }) { list, novels -> list.filter { isNovel(it.id) == novels } }
            .distinctUntilChanged()
    }
}
