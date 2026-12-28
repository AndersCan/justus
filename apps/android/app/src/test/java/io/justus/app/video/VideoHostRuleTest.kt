package io.justus.app.video

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoHostRuleTest {
    /** An interrupted job is answered when the app is opened again, so the bridge must still be waiting. */
    @Test
    fun aShrinkInterruptedOvernightCanStillBeAnswered() {
        assertTrue(VideoHost.SHRINK_TIMEOUT_MS > 12L * 60 * 60 * 1000)
    }

    @Test
    fun aVideoAskedForAgainTakesUpItsJobAndAnotherOneIsRefused() {
        val steps = listOf(null, "a", "b").map { shrinkStep("a", runningId = it) }
        assertEquals(listOf(ShrinkStep.START, ShrinkStep.TAKE_UP, ShrinkStep.REFUSE), steps)
    }

    @Test
    fun aPickedFileOfAnUnknownTypeIsTriedAsAPhoto() {
        val types = listOf("video/mp4", "VIDEO/quicktime", "image/heic", null)
        assertEquals(listOf(true, true, false, false), types.map(::isVideoType))
    }

    @Test
    fun nothingMoreIsCopiedOnceTheAppCloses() {
        val copied = mutableListOf<Int>()
        val staged = stageUntil({ copied.size == 2 }, listOf(1, 2, 3, 4)) { copied += it; it }
        assertEquals(listOf(1, 2), staged)
        assertEquals(listOf(1, 2), copied)
    }

    private val codecError = systemMayStop(3001)

    @Test
    fun codecErrorInBackgroundIsInterruption() {
        assertTrue(interruptedBySystem(codecError, inFront = false, leftFrontDuringJob = true, msSinceFront = 0))
    }

    @Test
    fun codecErrorRightAfterReturnIsInterruption() {
        assertTrue(interruptedBySystem(codecError, inFront = true, leftFrontDuringJob = true, msSinceFront = 100))
    }

    @Test
    fun codecErrorLongAfterReturnIsNotInterruption() {
        assertFalse(interruptedBySystem(codecError, inFront = true, leftFrontDuringJob = true, msSinceFront = 60_000))
    }

    @Test
    fun codecErrorNeverLeftFrontIsNotInterruption() {
        assertFalse(interruptedBySystem(codecError, inFront = true, leftFrontDuringJob = false, msSinceFront = 0))
    }

    @Test
    fun nonCodecErrorIsNeverInterruption() {
        val other = systemMayStop(2001)
        assertFalse(other)
        assertFalse(interruptedBySystem(other, inFront = false, leftFrontDuringJob = true, msSinceFront = 0))
        assertFalse(interruptedBySystem(other, inFront = true, leftFrontDuringJob = true, msSinceFront = 100))
    }
}
