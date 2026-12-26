package exh.source

object BlacklistedSources {
    // SY blocks the E-Hentai extension for its built-in source. Here it's allowed: the website uses the extension, and
    // synced series have to stay on the source they came from.
    val BLACKLISTED_EXT_SOURCES = longArrayOf()

    val BLACKLISTED_EXTENSIONS = emptyArray<String>()

    var HIDDEN_SOURCES = setOf(
        MERGED_SOURCE_ID,
    )
}
