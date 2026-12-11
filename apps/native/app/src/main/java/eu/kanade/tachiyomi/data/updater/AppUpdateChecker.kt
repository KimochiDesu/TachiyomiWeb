package eu.kanade.tachiyomi.data.updater

import android.content.Context
import android.os.Build
import eu.kanade.tachiyomi.BuildConfig
import eu.kanade.tachiyomi.util.system.isPreviewBuildType
import exh.syDebugVersion
import tachiyomi.core.common.util.lang.withIOContext
import tachiyomi.domain.release.interactor.GetApplicationRelease
import tachiyomi.domain.release.model.Release
import uy.kohesive.injekt.injectLazy

class AppUpdateChecker {

    private val getApplicationRelease: GetApplicationRelease by injectLazy()

    suspend fun checkForUpdate(
        context: Context,
        forceCheck: Boolean = false,
        notify: Boolean = true,
    ): GetApplicationRelease.Result {
        // Disable app update checks for older Android versions that we're going to drop support for
        // if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
        //     return GetApplicationRelease.Result.OsTooOld
        // }

        return withIOContext {
            val result = getApplicationRelease.await(
                GetApplicationRelease.Arguments(
                    // SY -->
                    isPreviewBuildType,
                    // SY <--
                    BuildConfig.COMMIT_COUNT.toInt(),
                    BuildConfig.VERSION_NAME,
                    GITHUB_REPO,
                    // SY -->
                    syDebugVersion,
                    // SY <--
                    forceCheck,
                ),
            )

            when (result) {
                is GetApplicationRelease.Result.NewUpdate -> if (notify) AppUpdateNotifier(context).promptUpdate(result.release)
                else -> {}
            }

            result
        }
    }
}

/**
 * Tachiyomi Web: the app asks about a new version every time it's opened ("Update now" / "Remind me later").
 * GitHub's answer is kept for a while, so switching apps back and forth doesn't ask GitHub each time
 * (it allows 60 questions an hour), and after "Update now" it doesn't ask again while that update downloads and installs.
 */
object AppUpdatePrompt {
    private const val KEEP_ANSWER = 15 * 60 * 1000L
    private const val AFTER_ACCEPT = 10 * 60 * 1000L

    private var checkedAt = 0L
    private var latest: Release? = null
    private var acceptedVersion: String? = null
    private var acceptedAt = 0L

    /** The newer release to offer now, or null. */
    suspend fun releaseToOffer(context: Context): Release? {
        val now = System.currentTimeMillis()
        if (checkedAt == 0L || now - checkedAt > KEEP_ANSWER) {
            val result = AppUpdateChecker().checkForUpdate(context, forceCheck = true, notify = false)
            latest = (result as? GetApplicationRelease.Result.NewUpdate)?.release
            checkedAt = now
        }
        val release = latest ?: return null
        if (release.version == acceptedVersion && now - acceptedAt < AFTER_ACCEPT) return null
        return release
    }

    fun accepted(version: String) {
        acceptedVersion = version
        acceptedAt = System.currentTimeMillis()
    }
}

// Tachiyomi Web: updates come from its own GitHub releases
val GITHUB_REPO: String = "KimochiDesu/TachiyomiWeb"
