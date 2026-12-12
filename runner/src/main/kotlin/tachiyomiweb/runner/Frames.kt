package tachiyomiweb.runner

import org.objectweb.asm.ClassReader
import org.objectweb.asm.ClassWriter
import org.objectweb.asm.Opcodes

/**
 * dex2jar writes classes without the stack map frames the JVM's verifier needs (Java 7+ class files):
 * they're worked out here with ASM, looking up the class hierarchy in the extension and in the runner.
 */
object Frames {
    private class Info(
        val superName: String?,
        val isInterface: Boolean,
    )

    fun compute(classes: Map<String, ByteArray>): Map<String, ByteArray> {
        val local = HashMap<String, Info>()
        for ((name, bytes) in classes) {
            runCatching {
                val r = ClassReader(bytes)
                local[name] = Info(r.superName, r.access and Opcodes.ACC_INTERFACE != 0)
            }
        }
        val loader = Frames::class.java.classLoader
        val cache = HashMap<String, Info?>()

        fun info(name: String): Info? =
            local[name] ?: cache.getOrPut(name) {
                runCatching {
                    val c = Class.forName(name.replace('/', '.'), false, loader)
                    Info(c.superclass?.name?.replace('.', '/'), c.isInterface)
                }.getOrNull()
            }

        fun ancestors(name: String): List<String> {
            val out = ArrayList<String>()
            var n: String? = name
            while (n != null && out.size < 64) {
                out += n
                n = info(n)?.superName ?: if (n == "java/lang/Object") null else "java/lang/Object"
            }
            return out
        }

        return classes.mapValues { (_, bytes) ->
            try {
                val reader = ClassReader(bytes)
                val writer =
                    object : ClassWriter(ClassWriter.COMPUTE_FRAMES) {
                        override fun getCommonSuperClass(
                            type1: String,
                            type2: String,
                        ): String {
                            if (type1 == type2) return type1
                            if (info(type1)?.isInterface == true || info(type2)?.isInterface == true) return "java/lang/Object"
                            val a = ancestors(type1)
                            val set = a.toHashSet()
                            if (type2 in set) return type2
                            return ancestors(type2).firstOrNull { it in set } ?: "java/lang/Object"
                        }

                        override fun getClassLoader(): ClassLoader = loader
                    }
                reader.accept(writer, ClassReader.SKIP_FRAMES)
                val out = writer.toByteArray()
                // frames are only checked from Java 7 class files on; make sure it's at least that
                if (((out[6].toInt() and 0xff) shl 8 or (out[7].toInt() and 0xff)) < 51) {
                    out[6] = 0
                    out[7] = 51
                }
                out
            } catch (e: Throwable) {
                // leave it as an old (Java 6) class: the JVM then checks it without frames
                bytes.copyOf().also {
                    it[4] = 0
                    it[5] = 0
                    it[6] = 0
                    it[7] = 50
                }
            }
        }
    }
}
