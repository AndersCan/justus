package io.justus.app.video

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.muxer.BufferInfo
import androidx.media3.muxer.Muxer
import androidx.media3.muxer.MuxerException
import com.google.common.collect.ImmutableList
import java.nio.ByteBuffer

/** Writes H.264 frames without the text stored beside the picture; everything else as it is. */
@OptIn(UnstableApi::class)
internal class PictureOnlyMuxer(private val inner: Muxer) : Muxer by inner {
    private var h264Track: Int? = null

    override fun addTrack(format: Format): Int {
        val track = inner.addTrack(format)
        if (format.sampleMimeType == MimeTypes.VIDEO_H264) h264Track = track
        return track
    }

    override fun writeSampleData(trackId: Int, byteBuffer: ByteBuffer, bufferInfo: BufferInfo) {
        if (trackId != h264Track || !byteBuffer.hasRemaining()) {
            return inner.writeSampleData(trackId, byteBuffer, bufferInfo)
        }
        val picture = PictureUnits.only(byteBuffer)
            ?: throw MuxerException("frame without start codes", IllegalArgumentException())
        inner.writeSampleData(
            trackId,
            picture,
            BufferInfo(bufferInfo.presentationTimeUs, picture.remaining(), bufferInfo.flags),
        )
    }

    class Factory(private val inner: Muxer.Factory) : Muxer.Factory {
        override fun create(path: String): Muxer = PictureOnlyMuxer(inner.create(path))

        override fun getSupportedSampleMimeTypes(trackType: @C.TrackType Int): ImmutableList<String> =
            inner.getSupportedSampleMimeTypes(trackType)

        // A default method of a Java interface: not passed on unless written here.
        override fun supportsWritingNegativeTimestampsInEditList(): Boolean =
            inner.supportsWritingNegativeTimestampsInEditList()
    }
}
