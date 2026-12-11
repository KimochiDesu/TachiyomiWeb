package tachiyomiweb.runner

import kotlinx.coroutines.InternalCoroutinesApi
import kotlinx.coroutines.MainCoroutineDispatcher
import kotlinx.coroutines.internal.MainDispatcherFactory
import java.util.concurrent.Executors
import kotlin.coroutines.CoroutineContext

/*
 * Some extensions use Dispatchers.Main (Android's main thread), e.g. Comix. On a plain JVM there is none, and every
 * call of theirs failed with "Module with the Main dispatcher had failed to initialize". The runner gives them one:
 * a single thread of its own, found by kotlinx-coroutines through META-INF/services.
 */
private val mainExecutor =
    Executors.newSingleThreadExecutor { r ->
        Thread(r, "extension-main").apply { isDaemon = true }
    }

@Volatile private var mainThread: Thread? = null

private fun runOnMain(block: Runnable) =
    mainExecutor.execute {
        mainThread = Thread.currentThread()
        block.run()
    }

object RunnerMainDispatcher : MainCoroutineDispatcher() {
    override val immediate: MainCoroutineDispatcher = Immediate

    override fun dispatch(
        context: CoroutineContext,
        block: Runnable,
    ) = runOnMain(block)

    override fun toString() = "Dispatchers.Main (runner)"

    private object Immediate : MainCoroutineDispatcher() {
        override val immediate: MainCoroutineDispatcher get() = this

        override fun isDispatchNeeded(context: CoroutineContext) = Thread.currentThread() !== mainThread

        override fun dispatch(
            context: CoroutineContext,
            block: Runnable,
        ) = runOnMain(block)

        override fun toString() = "Dispatchers.Main.immediate (runner)"
    }
}

@OptIn(InternalCoroutinesApi::class)
class RunnerMainDispatcherFactory : MainDispatcherFactory {
    override val loadPriority: Int = Int.MAX_VALUE

    override fun createDispatcher(allFactories: List<MainDispatcherFactory>): MainCoroutineDispatcher = RunnerMainDispatcher
}
