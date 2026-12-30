package io.justus.app

/** A page that has loaded but says nothing for this long is shown as it is. It waits up to 2 s for the saved choices. */
internal const val START_COVER_MAX_MS = 5_000L

/**
 * What lies over the page while the app starts, so nobody looks at an empty screen. All of it goes at once: when the
 * page has drawn, or before that when the app is locked, as the lock screen lies under the phone's start screen.
 */
internal class StartCover {
    private val layers = mutableListOf<() -> Unit>()
    var isOver = false
        private set

    /** [remove] takes the layer away. The phone hands over its start screen late, at times after the start is over. */
    fun add(remove: () -> Unit) {
        if (isOver) remove() else layers.add(remove)
    }

    fun end() {
        isOver = true
        layers.forEach { it() }
        layers.clear()
    }
}
