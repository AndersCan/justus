package io.justus.app.video

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class Mp4FactsTest {
    @get:Rule
    val tmp = TemporaryFolder()

    // Box builders. Sizes are computed, so a test only states the fields it cares about.

    private fun cat(vararg parts: ByteArray): ByteArray = parts.fold(ByteArray(0)) { acc, b -> acc + b }

    private fun be16(v: Long): ByteArray = byteArrayOf((v shr 8).toByte(), v.toByte())

    private fun be32(v: Long): ByteArray = ByteArray(4) { (v shr (24 - 8 * it)).toByte() }

    private fun be64(v: Long): ByteArray = ByteArray(8) { (v shr (56 - 8 * it)).toByte() }

    private fun zeros(n: Int): ByteArray = ByteArray(n)

    private fun ascii(s: String): ByteArray = s.toByteArray(Charsets.ISO_8859_1)

    /** A box with a 32-bit size: header plus the concatenated [parts]. */
    private fun box(type: String, vararg parts: ByteArray): ByteArray {
        val body = cat(*parts)
        return cat(be32(8L + body.size), ascii(type), body)
    }

    /** A box with size field 1 and a 64-bit size after the type. */
    private fun largeBox(type: String, vararg parts: ByteArray): ByteArray {
        val body = cat(*parts)
        return cat(be32(1), ascii(type), be64(16L + body.size), body)
    }

    /** A full box: version byte and three flag bytes, then [parts]. */
    private fun fullBox(type: String, version: Int, vararg parts: ByteArray): ByteArray =
        box(type, byteArrayOf(version.toByte(), 0, 0, 0), *parts)

    private fun ftyp(): ByteArray = box("ftyp", ascii("isom"), zeros(4))

    private fun mdat(): ByteArray = box("mdat", zeros(100))

    /** mvhd with a 100-byte body, as real files have. Timescale sits at 12 (v0) or 20 (v1). */
    private fun mvhd(timescale: Long, v1: Boolean = false): ByteArray =
        if (v1) {
            fullBox("mvhd", 1, be64(0), be64(0), be32(timescale), be64(5000), zeros(68))
        } else {
            fullBox("mvhd", 0, be32(0), be32(0), be32(timescale), be32(5000), zeros(80))
        }

    /** mdhd: v0 body is 24 bytes, v1 body is 36 bytes. */
    private fun mdhd(timescale: Long, duration: Long, v1: Boolean = false): ByteArray =
        if (v1) {
            fullBox("mdhd", 1, be64(0), be64(0), be32(timescale), be64(duration), zeros(4))
        } else {
            fullBox("mdhd", 0, be32(0), be32(0), be32(timescale), be32(duration), zeros(4))
        }

    /** hdlr: handler type at body offset 8, then reserved bytes and a name. */
    private fun hdlr(kind: String): ByteArray =
        fullBox("hdlr", 0, zeros(4), ascii(kind), zeros(12), byteArrayOf(0))

    /** elst v0 from (segmentDuration, mediaTime) pairs. Media time -1 is an empty edit. */
    private fun elst0(vararg edits: Pair<Long, Long>): ByteArray =
        fullBox(
            "elst", 0, be32(edits.size.toLong()),
            *edits.map { cat(be32(it.first), be32(it.second), be32(0x10000)) }.toTypedArray(),
        )

    /** elst v1: 64-bit duration and media time. */
    private fun elst1(vararg edits: Pair<Long, Long>): ByteArray =
        fullBox(
            "elst", 1, be32(edits.size.toLong()),
            *edits.map { cat(be64(it.first), be64(it.second), be32(0x10000)) }.toTypedArray(),
        )

    /** The children of a trak. Media timescale 1000 and duration 5000 unless a test says otherwise. */
    private fun trakBody(
        kind: String,
        elst: ByteArray? = null,
        mediaTimescale: Long = 1000,
        mediaDuration: Long = 5000,
        mediaV1: Boolean = false,
        mdhdBody: ByteArray? = null,
        stbl: ByteArray = stbl(stts(125L to 40L)),
    ): ByteArray {
        val mdhdBox = mdhdBody?.let { box("mdhd", it) } ?: mdhd(mediaTimescale, mediaDuration, mediaV1)
        val mdia = box("mdia", mdhdBox, hdlr(kind), box("minf", stbl))
        return if (elst == null) mdia else cat(box("edts", elst), mdia)
    }

    private fun trak(kind: String, elst: ByteArray? = null): ByteArray = box("trak", trakBody(kind, elst))

    private fun stbl(vararg parts: ByteArray): ByteArray = box("stbl", *parts)

    private fun stts(vararg runs: Pair<Long, Long>): ByteArray = runTable("stts", *runs)

    private fun ctts(vararg runs: Pair<Long, Long>): ByteArray = runTable("ctts", *runs)

    /** (sample count, value) runs, as `stts` and `ctts` store them. */
    private fun runTable(type: String, vararg runs: Pair<Long, Long>): ByteArray =
        fullBox(
            type, 0, be32(runs.size.toLong()),
            *runs.map { cat(be32(it.first), be32(it.second)) }.toTypedArray(),
        )

    private fun trimOf(elst: ByteArray, stbl: ByteArray): Boolean? =
        trim(moov(mvhd(1000), box("trak", trakBody("vide", elst, stbl = stbl))))

    private fun moov(vararg parts: ByteArray): ByteArray = box("moov", *parts)

    private fun write(bytes: ByteArray): File = tmp.newFile().apply { writeBytes(bytes) }

    private fun trim(bytes: ByteArray): Boolean? = Mp4Facts.hasTrimEdit(write(bytes))

    // hasTrimEdit

    @Test
    fun no_edit_list_is_not_a_trim() {
        assertEquals(false, trim(moov(mvhd(1000), trak("vide"))))
    }

    @Test
    fun elst_v0_matching_length_is_not_a_trim() {
        assertEquals(false, trim(moov(mvhd(1000), trak("vide", elst0(5000L to 0L)))))
    }

    @Test
    fun elst_v1_matching_length_is_not_a_trim_with_v1_movie_header() {
        assertEquals(false, trim(moov(mvhd(1000, v1 = true), trak("soun", elst1(5000L to 0L)))))
    }

    @Test
    fun leading_empty_edit_is_not_a_trim() {
        // The empty edit delays the start by 0.5 s, the presentation is 5.5 s, media is 5 s.
        val edits = elst0(500L to -1L, 5000L to 0L)
        assertEquals(false, trim(moov(mvhd(1000), trak("vide", edits))))
    }

    @Test
    fun trim_at_start_is_a_trim() {
        // Media starts 2 s in.
        assertEquals(true, trim(moov(mvhd(1000), trak("vide", elst0(5000L to 2000L)))))
    }

    @Test
    fun trim_at_end_is_a_trim() {
        // Presentation is 3 s of a 5 s track.
        assertEquals(true, trim(moov(mvhd(1000), trak("vide", elst0(3000L to 0L)))))
    }

    @Test
    fun one_hidden_frame_at_the_start_is_a_trim() {
        assertEquals(true, trim(moov(mvhd(1000), trak("vide", elst0(4960L to 40L)))))
    }

    @Test
    fun one_hidden_frame_at_the_end_is_a_trim() {
        assertEquals(true, trim(moov(mvhd(1000), trak("vide", elst0(4960L to 0L)))))
    }

    @Test
    fun rounded_times_are_not_a_trim() {
        assertEquals(false, trim(moov(mvhd(1000), trak("vide", elst0(4990L to 10L)))))
    }

    @Test
    fun sound_padding_is_not_a_trim() {
        assertEquals(false, trim(moov(mvhd(1000), trak("soun", elst0(4940L to 40L)))))
    }

    @Test
    fun shift_for_reordered_frames_is_not_a_trim() {
        val reordered = stbl(stts(125L to 40L), ctts(1L to 80L, 1L to 200L, 1L to 80L, 1L to 0L, 121L to 80L))
        assertEquals(false, trimOf(elst0(5000L to 80L), reordered))
    }

    @Test
    fun frame_hidden_beyond_the_shift_for_reordered_frames_is_a_trim() {
        val reordered = stbl(stts(125L to 40L), ctts(125L to 80L))
        assertEquals(true, trimOf(elst0(4960L to 120L), reordered))
    }

    @Test
    fun hidden_end_behind_a_leading_empty_edit_is_a_trim() {
        assertEquals(true, trim(moov(mvhd(1000), trak("vide", elst0(2000L to -1L, 3000L to 0L)))))
    }

    @Test
    fun edit_at_another_speed_is_a_trim() {
        val half = fullBox("elst", 0, be32(1), be32(5000), be32(0), be32(0x8000))
        assertEquals(true, trim(moov(mvhd(1000), trak("vide", half))))
    }

    @Test
    fun edit_without_sample_times_is_a_trim() {
        assertEquals(true, trimOf(elst0(5000L to 0L), stbl(stts())))
    }

    @Test
    fun two_media_edits_are_a_trim() {
        assertEquals(true, trim(moov(mvhd(1000), trak("soun", elst0(2000L to 0L, 3000L to 0L)))))
    }

    @Test
    fun sixty_four_bit_box_sizes_are_read() {
        val untrimmed = largeBox("moov", mvhd(1000), largeBox("trak", trakBody("vide", elst0(5000L to 0L))))
        assertEquals(false, trim(untrimmed))
        val trimmedAtEnd = largeBox("moov", mvhd(1000), largeBox("trak", trakBody("vide", elst0(3000L to 0L))))
        assertEquals(true, trim(trimmedAtEnd))
    }

    @Test
    fun truncated_file_is_null() {
        val full = moov(mvhd(1000), trak("vide", elst0(5000L to 0L)))
        assertNull(trim(full.copyOf(full.size - 10)))
    }

    @Test
    fun size_zero_box_runs_to_end_of_file() {
        val body = cat(mvhd(1000), trak("vide", elst0(3000L to 0L)))
        val sizeZeroMoov = cat(be32(0), ascii("moov"), body)
        assertEquals(true, trim(sizeZeroMoov))
    }

    @Test
    fun nonsense_sizes_end_without_throwing() {
        val cases = listOf(
            // size below the 8-byte header
            cat(be32(4), ascii("moov"), zeros(16)),
            // large-size form with a size below its 16-byte header
            cat(be32(1), ascii("moov"), be64(3), zeros(16)),
            // large-size form cut short
            cat(be32(1), ascii("moov"), zeros(4)),
            // size far past the end of the file
            cat(be32(0x7fffffffL), ascii("moov"), zeros(16)),
            // moov without mvhd
            moov(),
            // mvhd body too short for its fields
            moov(box("mvhd", zeros(4))),
            // mdhd body too short for its fields
            moov(mvhd(1000), box("trak", box("mdia", box("mdhd", zeros(4)), hdlr("vide")))),
            // hdlr body too short for the handler type
            moov(mvhd(1000), box("trak", box("mdia", mdhd(1000, 5000), box("hdlr", zeros(4))))),
            // noise
            ByteArray(64) { (it * 37).toByte() },
        )
        for (bytes in cases) {
            val file = write(bytes)
            assertNull(Mp4Facts.hasTrimEdit(file))
            Mp4Facts.moovFirst(file)
        }
    }

    // moovFirst

    @Test
    fun file_that_ends_inside_its_media_is_cut_off() {
        val whole = cat(ftyp(), moov(mvhd(1000)), mdat())
        assertEquals(false, Mp4Facts.isCutOff(write(whole)))
        assertEquals(true, Mp4Facts.isCutOff(write(whole.copyOf(whole.size - 1))))
        assertEquals(true, Mp4Facts.isCutOff(write(cat(ftyp(), mdat()).copyOf(60))))
    }

    @Test
    fun last_frame_that_stays_long_is_known() {
        val still = box("trak", trakBody("vide", stbl = stbl(stts(60L to 40L, 1L to 3000L))))
        val clip = cat(ftyp(), moov(mvhd(1000), trak("soun"), still), mdat())
        assertEquals(3000L, Mp4Facts.lastFrameMs(write(clip)))
        assertEquals(0L, Mp4Facts.lastFrameMs(write(ascii("not a video at all"))))
    }

    @Test
    fun bytes_after_the_last_box_are_not_a_cut() {
        val whole = cat(ftyp(), mdat(), moov(mvhd(1000)))
        assertEquals(false, Mp4Facts.isCutOff(write(cat(whole, ascii("camera trailer")))))
        assertEquals(false, Mp4Facts.isCutOff(write(cat(whole, box("free", zeros(50)).copyOf(20)))))
        assertEquals(false, Mp4Facts.isCutOff(write(cat(ftyp(), be32(0), ascii("mdat"), zeros(9)))))
        assertEquals(false, Mp4Facts.isCutOff(write(ascii("not a video at all"))))
    }

    @Test
    fun moov_before_mdat_is_first() {
        assertEquals(true, Mp4Facts.moovFirst(write(cat(ftyp(), moov(mvhd(1000)), mdat()))))
    }

    @Test
    fun moov_after_mdat_is_not_first() {
        assertEquals(false, Mp4Facts.moovFirst(write(cat(ftyp(), mdat(), moov(mvhd(1000))))))
    }

    @Test
    fun no_moov_is_null() {
        assertNull(Mp4Facts.moovFirst(write(cat(ftyp(), mdat()))))
    }

    @Test
    fun not_an_mp4_is_null() {
        val text = write("hello, this is plain text, not a video".toByteArray())
        assertNull(Mp4Facts.hasTrimEdit(text))
        assertNull(Mp4Facts.moovFirst(text))
        assertNull(Mp4Facts.hasTrimEdit(write(ByteArray(0))))
    }
}
