package eu.kanade.tachiyomi.data.anime

import android.content.Context
import org.json.JSONObject

/**
 * Tachiyomi Web: Social's emojis, the same list as the website (assets/tw_emoji.json, made by
 * scripts/gen-emoji.mjs): search, :shortcodes:, recently used and a skin tone, as on Discord. The server's own
 * emojis (:name:) are in [TwSocial.Snapshot.emojis].
 */
object TwEmoji {

    data class Emoji(val emoji: String, val name: String, val codes: List<String>, val group: Int, val words: String, val skins: List<String>?) {
        fun withSkin(skin: Int) = if (skin in 1..5 && skins != null) skins[skin - 1] else emoji
        val label: String get() = ":${codes.firstOrNull() ?: name.replace(Regex("\\W+"), "_")}:"
    }

    /** a search result: an emoji, or one of the server's (`:name:`, [custom]) */
    data class Hit(val emoji: String, val label: String, val custom: TwSocial.CustomEmoji? = null)

    class Data(val groups: List<String?>, val list: List<Emoji>, val byCode: Map<String, Emoji>)

    @Volatile
    private var data: Data? = null

    fun load(context: Context): Data {
        data?.let { return it }
        synchronized(this) {
            data?.let { return it }
            val o = JSONObject(context.assets.open("tw_emoji.json").bufferedReader().use { it.readText() })
            val g = o.getJSONArray("groups")
            val groups = List(g.length()) { if (g.isNull(it)) null else g.getString(it) }
            val a = o.getJSONArray("emojis")
            val list = List(a.length()) { i ->
                val r = a.getJSONArray(i)
                Emoji(
                    r.getString(0), r.getString(1), r.getString(2).split(' ').filter { it.isNotEmpty() }, r.getInt(3), r.getString(4),
                    r.optJSONArray(5)?.let { s -> List(s.length()) { s.getString(it) } },
                )
            }
            val byCode = HashMap<String, Emoji>()
            for (e in list) for (c in e.codes) byCode.putIfAbsent(c, e)
            return Data(groups, list, byCode).also { data = it }
        }
    }

    private fun prefs(context: Context) = context.getSharedPreferences("tw_emoji", Context.MODE_PRIVATE)

    /** 0: none (yellow), 1–5: light to dark */
    fun skin(context: Context) = prefs(context).getInt("skin", 0)
    fun setSkin(context: Context, n: Int) = prefs(context).edit().putInt("skin", n).apply()

    fun recent(context: Context): List<String> =
        prefs(context).getString("recent", "")!!.split('\n').filter { it.isNotEmpty() }

    fun used(context: Context, e: String) {
        val list = (listOf(e) + recent(context).filter { it != e }).take(32)
        prefs(context).edit().putString("recent", list.joinToString("\n")).apply()
    }

    /** Emojis (the server's first) whose shortcode, name or words start with [query]. */
    fun search(context: Context, query: String, custom: List<TwSocial.CustomEmoji>, max: Int = 80): List<Hit> {
        val q = query.lowercase().trim(':', ' ')
        if (q.isEmpty()) return emptyList()
        val d = load(context)
        val skin = skin(context)
        val out = mutableListOf<Pair<Int, Hit>>()
        for (c in custom) {
            when {
                c.name.startsWith(q) -> out += (if (c.name == q) 0 else 1) to Hit(":${c.name}:", ":${c.name}:", c)
                c.name.contains(q) -> out += 3 to Hit(":${c.name}:", ":${c.name}:", c)
            }
        }
        for (e in d.list) {
            val rank = when {
                q in e.codes -> 0
                e.codes.any { it.startsWith(q) } -> 1
                e.name.split(' ').any { it.startsWith(q) } -> 2
                e.words.split(' ').any { it.startsWith(q) } || e.name.contains(q) -> 3
                else -> -1
            }
            if (rank >= 0) out += rank to Hit(e.withSkin(skin), e.label)
        }
        return out.sortedBy { it.first }.take(max).map { it.second }
    }

    private val CODE = Regex(":([a-z0-9_+-]{2,40}):")

    /** Standard :shortcodes: in a message become their emoji when it's sent (the server's own stay :name:). */
    fun replaceShortcodes(context: Context, text: String, custom: List<TwSocial.CustomEmoji>): String {
        if (!text.contains(':')) return text
        val d = load(context)
        val skin = skin(context)
        val names = custom.map { it.name }.toSet()
        return CODE.replace(text) { m ->
            val code = m.groupValues[1]
            if (code in names) m.value else d.byCode[code]?.withSkin(skin) ?: m.value
        }
    }

    private val CUSTOM = Regex(":([a-z0-9_]{2,32}):")

    /** Only emojis (up to 27, as on Discord): shown bigger. */
    fun onlyEmoji(text: String, custom: List<TwSocial.CustomEmoji>): Boolean {
        val names = custom.map { it.name }.toSet()
        val rest = CUSTOM.replace(text) { if (it.groupValues[1] in names) "" else it.value }.filterNot { it.isWhitespace() }
        if (rest.isEmpty()) return text.isNotBlank()
        val it = java.text.BreakIterator.getCharacterInstance()
        it.setText(rest)
        var count = 0
        var start = it.first()
        var end = it.next()
        while (end != java.text.BreakIterator.DONE) {
            val g = rest.substring(start, end)
            val cp = g.codePointAt(0)
            val emojiLike = Character.getType(cp) == Character.OTHER_SYMBOL.toInt() || cp in 0x1F000..0x1FAFF || cp in 0x2600..0x27BF ||
                g.contains('\u20E3')
            if (!emojiLike) return false
            if (++count > 27) return false
            start = end
            end = it.next()
        }
        return true
    }
}
