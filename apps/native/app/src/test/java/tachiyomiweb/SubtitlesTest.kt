package tachiyomiweb

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import tachiyomiweb.subtitles.Subtitles
import java.io.File

class SubtitlesTest {
    /** The files test/ownsubtitles.test.mjs reads: the website's converter and this one must make the same of them. */
    @Test
    fun `tricky files come out as on the website`() {
        val dir = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "test/subtitles") }.first { it.isDirectory }
        val files = dir.listFiles()!!.filter { it.extension != "want" }
        assertEquals(8, files.size)
        for (f in files) {
            assertEquals(File(dir, "${f.name}.want").readText().replace("\r\n", "\n"), Subtitles.toVtt(Subtitles.decode(f.readBytes())), f.name)
        }
    }

    @Test
    fun `other alphabets and data addresses`() {
        assertEquals("caf\u00e9", Subtitles.decode(byteArrayOf(0x63, 0x61, 0x66, 0xE9.toByte())))
        assertEquals("caf\u00e9", Subtitles.decode("caf\u00e9".toByteArray()))
        assertEquals("1 + 1", Subtitles.fromDataUrl("data:text/vtt,1%20+%201"))
        assertEquals("hi", Subtitles.fromDataUrl("data:text/vtt;base64,aGk="))
    }
}
