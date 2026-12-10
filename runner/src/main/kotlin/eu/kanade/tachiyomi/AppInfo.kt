package eu.kanade.tachiyomi

/**
 * Used by extensions.
 *
 * @since extension-lib 1.3
 */
object AppInfo {
    /** @since extension-lib 1.3 */
    fun getVersionCode(): Int = 100

    /** @since extension-lib 1.3 */
    fun getVersionName(): String = "1.0.0"

    /**
     * A list of supported image MIME types by the reader.
     *
     * @since extension-lib 1.5
     */
    fun getSupportedImageMimeTypes(): List<String> =
        listOf("image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/jxl", "image/heif")
}
