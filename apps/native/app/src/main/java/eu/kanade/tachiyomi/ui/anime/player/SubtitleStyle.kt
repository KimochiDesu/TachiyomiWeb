package eu.kanade.tachiyomi.ui.anime.player

import android.app.Application
import android.graphics.Color
import android.graphics.Typeface
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/** Tachiyomi Web: how the player draws subtitles (this phone), as the website's subtitle style panel; its dialog picks the language too. */
object SubtitleStyle {
    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("tw_subtitle_style", 0) }

    var size: Int
        get() = prefs.getInt("size", 100)
        set(v) = prefs.edit().putInt("size", v).apply()
    var color: Int
        get() = prefs.getInt("color", Color.WHITE)
        set(v) = prefs.edit().putInt("color", v).apply()

    /** none, outline, shadow, box, solid */
    var background: String
        get() = prefs.getString("background", "outline") ?: "outline"
        set(v) = prefs.edit().putString("background", v).apply()

    /** sans, serif, mono */
    var font: String
        get() = prefs.getString("font", "sans") ?: "sans"
        set(v) = prefs.edit().putString("font", v).apply()
    var bold: Boolean
        get() = prefs.getBoolean("bold", false)
        set(v) = prefs.edit().putBoolean("bold", v).apply()

    /** 0 = where the subtitle file puts them; then higher up the screen. */
    var raise: Int
        get() = prefs.getInt("raise", 0)
        set(v) = prefs.edit().putInt("raise", v).apply()

    val COLORS = listOf(
        Color.WHITE to "White",
        0xFFFFEB3B.toInt() to "Yellow",
        0xFF80DEEA.toInt() to "Cyan",
        0xFFA5D6A7.toInt() to "Green",
        0xFFF8BBD0.toInt() to "Pink",
    )

    class Language(val name: String, val selected: Boolean, val pick: () -> Unit)

    fun reset() = prefs.edit().clear().apply()

    /** Draws the player's subtitles with these settings (the file's own colours and fonts give way to them). */
    fun apply(view: PlayerView) {
        val sub = view.subtitleView ?: return
        val base = when (font) {
            "serif" -> Typeface.SERIF
            "mono" -> Typeface.MONOSPACE
            else -> Typeface.SANS_SERIF
        }
        val typeface = Typeface.create(base, if (bold) Typeface.BOLD else Typeface.NORMAL)
        val bg = when (background) {
            "box" -> 0x8C000000.toInt()
            "solid" -> Color.BLACK
            else -> Color.TRANSPARENT
        }
        val edge = when (background) {
            "outline" -> CaptionStyleCompat.EDGE_TYPE_OUTLINE
            "shadow" -> CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW
            else -> CaptionStyleCompat.EDGE_TYPE_NONE
        }
        sub.setApplyEmbeddedStyles(false)
        sub.setApplyEmbeddedFontSizes(false)
        sub.setStyle(CaptionStyleCompat(color, bg, Color.TRANSPARENT, edge, Color.BLACK, typeface))
        sub.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * size / 100f)
        sub.setBottomPaddingFraction(SubtitleView.DEFAULT_BOTTOM_PADDING_FRACTION + raise * 0.06f)
    }

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    fun Dialog(
        languages: List<Language>,
        own: OwnSubtitle?,
        syncing: Boolean,
        onOpen: () -> Unit,
        onSync: (OwnSubtitle) -> Unit,
        onChange: () -> Unit,
        onClose: () -> Unit,
    ) {
        // bumped on each change so the chips redraw from the saved values
        var version by remember { mutableIntStateOf(0) }
        val change: (() -> Unit) -> Unit = { set ->
            set()
            version++
            onChange()
        }
        AlertDialog(
            onDismissRequest = onClose,
            confirmButton = { TextButton(onClick = onClose) { Text("Close") } },
            dismissButton = { TextButton(onClick = { change { reset() } }) { Text("Reset look") } },
            title = { Text("Subtitles") },
            text = {
                androidx.compose.runtime.key(version) {
                    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (languages.isEmpty()) {
                            Text("This video has no subtitles to choose from. Another server may have them.")
                        } else {
                            Row("Language") { languages.forEach { Chip(it.name, it.selected, onClick = it.pick) } }
                        }
                        Row("Your own") { Chip("Open a file", false, onClick = onOpen) }
                        if (own != null) {
                            Row(if (own.shift == 0.0) "Timing" else "Timing: %.1f s %s".format(kotlin.math.abs(own.shift), if (own.shift < 0) "sooner" else "later")) {
                                Chip(if (syncing) "Syncing…" else "Auto-sync", false) { onSync(own) }
                                Chip("Sooner", false) { change { own.shift -= 0.25 } }
                                Chip("Later", false) { change { own.shift += 0.25 } }
                            }
                        }
                        Row("Size") {
                            listOf(75, 100, 125, 150, 200).forEach { v ->
                                Chip("$v%", size == v) { change { size = v } }
                            }
                        }
                        Row("Colour") {
                            COLORS.forEach { (c, name) ->
                                Chip(name, color == c, swatch = c) { change { color = c } }
                            }
                        }
                        Row("Background") {
                            listOf("none" to "None", "outline" to "Outline", "shadow" to "Shadow", "box" to "See-through box", "solid" to "Black box")
                                .forEach { (v, name) -> Chip(name, background == v) { change { background = v } } }
                        }
                        Row("Font") {
                            listOf("sans" to "Default", "serif" to "Serif", "mono" to "Typewriter")
                                .forEach { (v, name) -> Chip(name, font == v) { change { font = v } } }
                            Chip("Bold", bold) { change { bold = !bold } }
                        }
                        Row("Height") {
                            listOf(0 to "As the file says", 1 to "Raised", 3 to "Higher", 6 to "Much higher")
                                .forEach { (v, name) -> Chip(name, raise == v) { change { raise = v } } }
                        }
                    }
                }
            },
        )
    }

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    private fun Row(label: String, chips: @Composable () -> Unit) {
        Column {
            Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { chips() }
        }
    }

    @Composable
    private fun Chip(label: String, selected: Boolean, swatch: Int? = null, onClick: () -> Unit) {
        FilterChip(
            selected = selected,
            onClick = onClick,
            label = { Text(label) },
            leadingIcon = swatch?.let {
                {
                    Box(Modifier.size(12.dp).background(androidx.compose.ui.graphics.Color(it), CircleShape))
                }
            },
            modifier = Modifier.padding(0.dp),
        )
    }
}
