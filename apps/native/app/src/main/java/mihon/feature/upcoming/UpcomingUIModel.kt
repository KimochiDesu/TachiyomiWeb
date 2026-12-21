package mihon.feature.upcoming

import eu.kanade.tachiyomi.data.anime.AnimeCalendar
import tachiyomi.domain.manga.model.Manga
import java.time.LocalDate

sealed interface UpcomingUIModel {
    data class Header(val date: LocalDate, val mangaCount: Int) : UpcomingUIModel
    data class Item(val manga: Manga) : UpcomingUIModel

    // Tachiyomi Web: a show's next episode, guessed from how often it comes out
    data class AnimeItem(val upcoming: AnimeCalendar.Upcoming) : UpcomingUIModel
}
