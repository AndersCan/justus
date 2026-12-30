package io.justus.app

import org.junit.Assert.assertEquals
import org.junit.Test

class StartCoverTest {
    private val removed = mutableListOf<String>()
    private val cover = StartCover()

    @Test fun everyLayerStaysUntilTheStartIsOver() {
        cover.add { removed.add("logo") }
        cover.add { removed.add("start screen") }
        assertEquals(emptyList<String>(), removed)
        cover.end()
        assertEquals(listOf("logo", "start screen"), removed)
    }

    @Test fun aStartScreenThatComesAfterTheLockScreenGoesAtOnce() {
        cover.end()
        cover.add { removed.add("start screen") }
        assertEquals(listOf("start screen"), removed)
    }

    @Test fun aLayerIsTakenAwayOnce() {
        cover.add { removed.add("logo") }
        cover.end()
        cover.end()
        assertEquals(listOf("logo"), removed)
    }
}
