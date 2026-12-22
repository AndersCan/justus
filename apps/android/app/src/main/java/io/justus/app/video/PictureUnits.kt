package io.justus.app.video

import java.nio.ByteBuffer

/**
 * The parts of an H.264 frame that a decoder needs. Cameras and apps put text
 * beside them, such as the place, the camera and captions, and a copied frame
 * would carry it along.
 */
internal object PictureUnits {
    /** Slices, parameter sets, and the marks that start or end a picture. */
    private val KEPT = setOf(1, 2, 3, 4, 5, 7, 8, 9, 10, 11)
    private const val TYPE_BITS = 0x1f
    private const val CODE_BYTES = 3

    /**
     * The frame without its other units. Media3 hands frames over with a start code
     * before each unit. Null when [frame] does not begin with one.
     */
    fun only(frame: ByteBuffer): ByteBuffer? {
        val bytes = ByteArray(frame.remaining()).also { frame.duplicate().get(it) }
        var code = nextCode(bytes, 0)
        if (code == bytes.size || (0 until code).any { bytes[it] != ZERO }) return null
        val out = ByteBuffer.allocateDirect(bytes.size + units(bytes))
        while (code < bytes.size) {
            val unit = code + CODE_BYTES
            val next = nextCode(bytes, unit)
            if (unit < next && (bytes[unit].toInt() and TYPE_BITS) in KEPT) {
                // A fourth byte before a start code belongs to the code, not to the unit before it.
                val end = if (next < bytes.size && bytes[next - 1] == ZERO) next - 1 else next
                out.putInt(1).put(bytes, unit, end - unit)
            }
            code = next
        }
        out.flip()
        return out
    }

    /** One byte for each unit, in case its start code was the short one. */
    private fun units(bytes: ByteArray): Int =
        generateSequence(nextCode(bytes, 0)) { nextCode(bytes, it + CODE_BYTES) }.takeWhile { it < bytes.size }.count()

    /** Where the next 00 00 01 is at or after [from], or the size when there is none. */
    private fun nextCode(bytes: ByteArray, from: Int): Int {
        var at = from
        while (at + CODE_BYTES <= bytes.size) {
            if (bytes[at] == ZERO && bytes[at + 1] == ZERO && bytes[at + 2] == ONE) return at
            at++
        }
        return bytes.size
    }

    private const val ZERO: Byte = 0
    private const val ONE: Byte = 1
}
