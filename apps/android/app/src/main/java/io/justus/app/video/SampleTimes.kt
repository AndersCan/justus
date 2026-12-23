package io.justus.app.video

import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min

/**
 * When the stored samples of one track start and end, in units of its timescale.
 * Reordered frames move the start away from zero, so a media edit alone does not
 * say whether anything is hidden.
 */
internal data class SampleTimes(val start: Long, val end: Long, val lastFrom: Long, val count: Long) {
    companion object {
        /** Far more than any real track; keeps the sums below inside a long. */
        private const val MAX_SAMPLES = 1L shl 30
        private const val HEADER = 8
        private const val ENTRY = 8
        private const val UINT_MASK = 0xFFFFFFFFL

        /** Reads the bodies of `stts` and `ctts`. Null when they hold no samples or are malformed. */
        fun read(stts: ByteArray, ctts: ByteArray?): SampleTimes? {
            val lengths = runs(stts) ?: return null
            val total = lengths.sumOf { it.count }
            if (total == 0L || total > MAX_SAMPLES) return null
            val shifts = ctts?.let { runs(it) ?: return null } ?: listOf(Run(total, 0))
            if (shifts.sumOf { it.count } < total) return null

            var start = Long.MAX_VALUE
            var end = Long.MIN_VALUE
            var lastFrom = Long.MIN_VALUE
            var decodeTime = 0L
            var at = 0
            var left = shifts[0].count
            for (run in lengths) {
                val length = run.value.toLong() and UINT_MASK
                var todo = run.count
                while (todo > 0) {
                    while (left == 0L) left = shifts[++at].count
                    val step = min(todo, left)
                    // Negative shifts are common, also in the version that has none by the letter.
                    val shift = shifts[at].value.toLong()
                    start = min(start, decodeTime + shift)
                    decodeTime += step * length
                    end = max(end, decodeTime + shift)
                    lastFrom = max(lastFrom, decodeTime + shift - length)
                    todo -= step
                    left -= step
                }
            }
            return SampleTimes(start, end, lastFrom, total)
        }

        private class Run(val count: Long, val value: Int)

        private fun runs(body: ByteArray): List<Run>? {
            if (body.size < HEADER) return null
            val bb = ByteBuffer.wrap(body)
            val entries = bb.getInt(4).toLong() and UINT_MASK
            if (entries * ENTRY > body.size - HEADER) return null
            return List(entries.toInt()) { i ->
                val at = HEADER + i * ENTRY
                Run(bb.getInt(at).toLong() and UINT_MASK, bb.getInt(at + 4))
            }
        }
    }
}
