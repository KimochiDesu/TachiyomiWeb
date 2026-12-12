package eu.kanade.tachiyomi.data.anime

import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.extension.ExtensionManager
import eu.kanade.tachiyomi.extension.model.Extension
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: the anime sources of the installed Aniyomi extensions. They are installed, updated, trusted
 * and removed like manga extensions (Browse → Extensions); this only lists what they bring.
 */
object AnimeSources {

    data class Entry(val source: AnimeCatalogueSource, val extension: Extension.Installed)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val entries: StateFlow<List<Entry>> by lazy {
        val manager = Injekt.get<ExtensionManager>()
        manager.installedExtensionsFlow
            .map(::collect)
            .stateIn(scope, SharingStarted.Eagerly, collect(manager.installedExtensionsFlow.value))
    }

    private fun collect(list: List<Extension.Installed>): List<Entry> =
        list.flatMap { ext -> ext.animeSources.filterIsInstance<AnimeCatalogueSource>().map { Entry(it, ext) } }
            .sortedWith(compareBy({ it.source.name.lowercase() }, { it.source.lang }))

    fun get(id: Long): AnimeCatalogueSource? = entries.value.find { it.source.id == id }?.source

    fun entry(id: Long): Entry? = entries.value.find { it.source.id == id }
}
