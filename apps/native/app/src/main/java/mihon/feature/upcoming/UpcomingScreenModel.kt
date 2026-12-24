package mihon.feature.upcoming

import androidx.compose.ui.util.fastMap
import androidx.compose.ui.util.fastMapIndexedNotNull
import cafe.adriel.voyager.core.model.StateScreenModel
import cafe.adriel.voyager.core.model.screenModelScope
import eu.kanade.core.util.insertSeparatorsReversed
import eu.kanade.tachiyomi.util.lang.toLocalDate
import eu.kanade.tachiyomi.data.anime.AnimeCalendar
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.TwAniList
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import mihon.domain.upcoming.interactor.GetUpcomingManga
import tachiyomi.domain.manga.model.Manga
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.time.LocalDate
import java.time.YearMonth

class UpcomingScreenModel(
    private val getUpcomingManga: GetUpcomingManga = Injekt.get(),
) : StateScreenModel<UpcomingScreenModel.State>(State()) {

    init {
        screenModelScope.launch {
            // Tachiyomi Web: the anime library's next episodes among the manga
            combine(
                getUpcomingManga.subscribe(),
                // the guess first, then the times AniList knows (through your server)
                combine(
                    AnimeLibrary.db.changes,
                    flow {
                        emit(emptyList())
                        emit(runCatching { TwAniList.airing() }.getOrDefault(emptyList()))
                    },
                ) { _, airing -> runCatching { AnimeCalendar.load(airing) }.getOrDefault(emptyList()) }
                    .distinctUntilChanged().flowOn(Dispatchers.IO),
                ::Pair,
            ).collectLatest { (manga, anime) ->
                mutableState.update { state ->
                    val upcomingItems = toUpcomingUIModels(manga, anime)
                    state.copy(
                        items = upcomingItems,
                        events = upcomingItems.toEvents(),
                        headerIndexes = upcomingItems.getHeaderIndexes(),
                    )
                }
            }
        }
    }

    private fun dateOf(item: UpcomingUIModel?): LocalDate? = when (item) {
        is UpcomingUIModel.Item -> item.manga.expectedNextUpdate?.toLocalDate()
        is UpcomingUIModel.AnimeItem -> item.upcoming.date
        is UpcomingUIModel.Header -> item.date
        null -> null
    }

    private fun toUpcomingUIModels(manga: List<Manga>, anime: List<AnimeCalendar.Upcoming>): List<UpcomingUIModel> {
        var mangaCount = 0
        // each day's manga first, then its anime (sorting keeps their order)
        return (manga.fastMap { UpcomingUIModel.Item(it) } + anime.fastMap { UpcomingUIModel.AnimeItem(it) })
            .sortedBy { dateOf(it) ?: LocalDate.MIN }
            .insertSeparatorsReversed { before, after ->
                if (after != null) mangaCount++

                val beforeDate = dateOf(before)
                val afterDate = dateOf(after)

                if (beforeDate != afterDate && afterDate != null) {
                    UpcomingUIModel.Header(afterDate, mangaCount).also { mangaCount = 0 }
                } else {
                    null
                }
            }
    }

    private fun List<UpcomingUIModel>.toEvents(): Map<LocalDate, Int> {
        return filterIsInstance<UpcomingUIModel.Header>()
            .associate { it.date to it.mangaCount }
    }

    private fun List<UpcomingUIModel>.getHeaderIndexes(): Map<LocalDate, Int> {
        return fastMapIndexedNotNull { index, upcomingUIModel ->
            if (upcomingUIModel is UpcomingUIModel.Header) {
                upcomingUIModel.date to index
            } else {
                null
            }
        }
            .toMap()
    }

    fun setSelectedYearMonth(yearMonth: YearMonth) {
        mutableState.update { it.copy(selectedYearMonth = yearMonth) }
    }

    data class State(
        val selectedYearMonth: YearMonth = YearMonth.now(),
        val items: List<UpcomingUIModel> = listOf(),
        val events: Map<LocalDate, Int> = mapOf(),
        val headerIndexes: Map<LocalDate, Int> = mapOf(),
    )
}
