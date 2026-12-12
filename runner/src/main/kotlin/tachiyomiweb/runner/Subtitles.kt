package tachiyomiweb.runner

/** Browsers show only WebVTT subtitles: SRT and ASS/SSA (the usual anime ones) are turned into it. */
object Subtitles {
    fun toVtt(raw: String): String {
        val text = raw.removePrefix("﻿").replace("\r\n", "\n").replace('\r', '\n')
        val head = text.trimStart()
        return when {
            head.startsWith("WEBVTT") -> text
            head.startsWith("[Script Info]") || head.contains("\n[Events]") -> fromAss(text)
            else -> fromSrt(text)
        }
    }

    private fun fromSrt(text: String): String {
        val time = Regex("(\\d{1,2}:\\d{2}:\\d{2})[,.](\\d{1,3})")
        val out = StringBuilder("WEBVTT\n\n")
        for (block in text.trim().split(Regex("\n{2,}"))) {
            val lines = block.lines().toMutableList()
            if (lines.firstOrNull()?.trim()?.all { it.isDigit() } == true && lines.size > 1) lines.removeAt(0)
            if (lines.isEmpty() || !lines[0].contains("-->")) continue
            lines[0] = time.replace(lines[0]) { m -> "${m.groupValues[1].padStart(8, '0')}.${m.groupValues[2].padEnd(3, '0')}" }
            out.append(lines.joinToString("\n")).append("\n\n")
        }
        return out.toString()
    }

    private fun assTime(t: String): String {
        // H:MM:SS.cc
        val (h, m, rest) = t.trim().split(':').let { if (it.size == 3) Triple(it[0], it[1], it[2]) else Triple("0", it.getOrElse(0) { "0" }, it.getOrElse(1) { "0" }) }
        val (s, cs) = rest.split('.').let { it[0] to it.getOrElse(1) { "0" } }
        return "%02d:%02d:%02d.%03d".format(h.toInt(), m.toInt(), s.toInt(), (cs.padEnd(2, '0').take(2).toInt()) * 10)
    }

    private fun fromAss(text: String): String {
        val out = StringBuilder("WEBVTT\n\n")
        var format: List<String>? = null
        var inEvents = false
        val cues = mutableListOf<Triple<String, String, String>>()
        for (line in text.lines()) {
            val l = line.trim()
            if (l.startsWith("[")) {
                inEvents = l.equals("[Events]", ignoreCase = true)
                continue
            }
            if (!inEvents) continue
            if (l.startsWith("Format:", ignoreCase = true)) {
                format = l.substringAfter(':').split(',').map { it.trim().lowercase() }
                continue
            }
            if (!l.startsWith("Dialogue:", ignoreCase = true)) continue
            val f = format ?: listOf("layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text")
            val parts = l.substringAfter(':').split(',', limit = f.size)
            if (parts.size < f.size) continue
            val start = parts[f.indexOf("start")]
            val end = parts[f.indexOf("end")]
            val body =
                parts[f.indexOf("text")]
                    .replace(Regex("\\{[^}]*\\}"), "") // styling overrides
                    .replace("\\N", "\n")
                    .replace("\\n", "\n")
                    .replace("\\h", " ")
                    .trim()
            if (body.isEmpty()) continue
            runCatching { cues += Triple(assTime(start), assTime(end), body) }
        }
        cues.sortBy { it.first }
        for ((s, e, b) in cues) out.append("$s --> $e\n$b\n\n")
        return out.toString()
    }
}
