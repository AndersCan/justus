package io.justus.app.video

import android.content.Context
import android.media.MediaCodecInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import android.system.OsConstants
import androidx.annotation.OptIn
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.Metadata
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import androidx.media3.common.audio.ChannelMixingMatrix
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.InAppMp4Muxer
import androidx.media3.container.Mp4TimestampData
import androidx.media3.muxer.Muxer
import androidx.media3.transformer.AudioEncoderSettings
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.min

/**
 * Shrinks or remuxes one staged source with Media3 Transformer. Main thread only,
 * except the output check, which runs on a single worker thread.
 */
@OptIn(UnstableApi::class)
class VideoShrink(private val context: Context) {

    private class Job(
        val staged: Staged,
        val source: VideoSource,
        val request: ShrinkRequest,
        val onProgress: (Int) -> Unit,
        val onDone: (ShrinkOutcome) -> Unit,
        val startedAt: Long,
        attempt: Int,
    ) {
        // Named per attempt: a cancelled attempt may still be cleaning up when
        // the same video is shrunk again.
        val output = File(staged.dir, "video-$attempt.mp4")
        val poster = File(staged.dir, "poster-$attempt.jpg")
        var transformer: Transformer? = null
        var loader: LoaderFirst? = null
        var poll: Runnable? = null
        var lastPercent = 0
        var lastBytes = 0L
        var idlePolls = 0
        var finished = false
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var current: Job? = null
    private var attempts = 0

    val running: Boolean get() = current != null

    fun start(
        staged: Staged,
        source: VideoSource,
        request: ShrinkRequest,
        onProgress: (Int) -> Unit,
        onDone: (ShrinkOutcome) -> Unit,
    ) {
        if (current != null) {
            main.post { onDone(ShrinkOutcome.Failed(VideoError.BUSY, null)) }
            return
        }
        val job = Job(staged, source, request, onProgress, onDone, SystemClock.elapsedRealtime(), ++attempts)
        current = job
        main.post { begin(job) }
    }

    fun cancel(error: VideoError) {
        val job = current ?: return
        runCatching { cancelExport(job) }
        finish(job, ShrinkOutcome.Failed(error, null))
    }

    private fun cancelExport(job: Job) {
        job.loader?.releaseBeforeCancel()
        job.transformer?.cancel()
    }

    fun close() {
        cancel(VideoError.INTERRUPTED)
        worker.shutdown()
    }

    private fun begin(job: Job) {
        if (job.finished) return
        try {
            if (job.request.remux && job.source.hasTrimEdit != false) {
                throw VideoFailure(VideoError.UNSUPPORTED_SOURCE)
            }
            if (!job.request.remux && (job.source.audioChannels ?: 0) > 6) {
                throw VideoFailure(VideoError.UNSUPPORTED_SOURCE)
            }
            // Media3 takes missing colour information for SDR, so this would come out in wrong colours.
            if (job.source.dolbyOnly) throw VideoFailure(VideoError.CANNOT_CONVERT_HDR, "dolby profile 5")
            VideoFiles(job.staged.dir.parentFile ?: job.staged.dir)
                .requireSpace(job.staged.dir, outputEstimate(job.request, job.source))

            val transformer = if (job.request.remux) remuxTransformer(job) else encodeTransformer(job)
            job.transformer = transformer
            val composition = if (job.request.remux) remuxComposition(job) else encodeComposition(job)
            val poll = Runnable { poll(job) }
            job.poll = poll
            transformer.start(composition, job.output.absolutePath)
            main.postDelayed(poll, POLL_MS)
        } catch (e: VideoFailure) {
            finish(job, ShrinkOutcome.Failed(e.error, e.detail))
        } catch (e: Exception) {
            val error = if (job.source.hdr) VideoError.CANNOT_CONVERT_HDR else VideoError.FAILED
            finish(job, ShrinkOutcome.Failed(error, e.javaClass.simpleName))
        }
    }

    private fun encodeTransformer(job: Job): Transformer {
        val r = job.request
        val encoderFactory = DefaultEncoderFactory.Builder(context)
            .setEnableFallback(true)
            .setRequestedVideoEncoderSettings(
                VideoEncoderSettings.Builder()
                    .setBitrate(r.videoBitrate)
                    .setiFrameIntervalSeconds(r.keyframeSeconds)
                    .setEncodingProfileLevel(
                        MediaCodecInfo.CodecProfileLevel.AVCProfileHigh,
                        MediaCodecInfo.CodecProfileLevel.AVCLevel41,
                    )
                    .build(),
            )
            .setRequestedAudioEncoderSettings(
                AudioEncoderSettings.Builder().setBitrate(r.audioBitrate).build(),
            )
            .build()
        val loader = LoaderFirst(context)
        job.loader = loader
        return Transformer.Builder(context)
            .setAssetLoaderFactory(loader)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .setEncoderFactory(encoderFactory)
            .setMuxerFactory(muxerFactory())
            .setMaxDelayBetweenMuxerSamplesMs(C.TIME_UNSET) // see [stalled]
            .addListener(listener(job))
            .build()
    }

    private fun remuxTransformer(job: Job): Transformer =
        Transformer.Builder(context)
            .setMuxerFactory(muxerFactory())
            .setMaxDelayBetweenMuxerSamplesMs(C.TIME_UNSET) // see [stalled]
            .addListener(listener(job))
            .build()

    private fun encodeComposition(job: Job): Composition {
        val r = job.request
        val src = job.source
        val hasAudio = src.audioCodec != null
        val effects = Effects(
            if (hasAudio) listOf(stereoMixer((src.audioChannels ?: 2).coerceIn(1, 6))) else emptyList(),
            listOf(Presentation.createForWidthAndHeight(r.width, r.height, Presentation.LAYOUT_SCALE_TO_FIT)),
        )
        val item = EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(job.staged.source)))
            .setFrameRate(r.maxFps)
            .setFlattenForSlowMotion(true)
            .setEffects(effects)
            .build()
        return Composition.Builder(sequenceOf(item))
            .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
            .build()
    }

    private fun remuxComposition(job: Job): Composition {
        val item = EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(job.staged.source))).build()
        return Composition.Builder(sequenceOf(item)).build()
    }

    /**
     * The builder that names no track types. With named types Media3 writes
     * silence for a sound track it cannot decode; here the track goes missing
     * instead, and [OutputCheck] refuses the result.
     */
    @Suppress("DEPRECATION")
    private fun sequenceOf(item: EditedMediaItem): EditedMediaItemSequence =
        EditedMediaItemSequence.Builder(item).build()

    /** Drops location, model and dates from the output, and text stored inside the frames. */
    private fun muxerFactory(): Muxer.Factory =
        PictureOnlyMuxer.Factory(
            InAppMp4Muxer.Factory(InAppMp4Muxer.MetadataProvider { entries: MutableSet<Metadata.Entry> ->
                entries.clear()
                entries.add(Mp4TimestampData(0, 0))
            }),
        )

    private fun listener(job: Job) = object : Transformer.Listener {
        override fun onCompleted(composition: Composition, exportResult: ExportResult) {
            // Cancelled or closed with this callback already queued.
            if (job.finished) return discard(job)
            worker.execute { verifyAndPost(job, exportResult) }
        }

        override fun onError(
            composition: Composition,
            exportResult: ExportResult,
            exportException: ExportException,
        ) {
            val error = errorForCode(
                exportException.errorCode,
                job.source.hdr,
                isNoSpace(exportException),
            )
            val cause = exportException.cause?.javaClass?.simpleName ?: "none"
            val detail = "${exportException.errorCodeName} $cause"
            finish(job, ShrinkOutcome.Failed(error, detail, systemMayStop(exportException.errorCode)))
        }
    }

    /** Runs on the worker thread. Posts the outcome back to main. */
    private fun verifyAndPost(job: Job, export: ExportResult) {
        try {
            ReservedSpace.close(job.output)
            OutputCheck.verify(job.output, job.staged.source, job.source, job.request, export)
            VideoPoster.write(job.output, job.poster)
            val encoder = export.videoEncoderName ?: "copy"
            main.post {
                if (current === job && !job.finished) {
                    job.onProgress(100)
                    finish(
                        job,
                        ShrinkOutcome.Done(
                            ShrinkResult(
                                path = job.output.absolutePath,
                                posterPath = job.poster.absolutePath,
                                bytes = job.output.length(),
                                encoder = encoder,
                                elapsedMs = SystemClock.elapsedRealtime() - job.startedAt,
                            ),
                        ),
                    )
                } else {
                    discard(job)
                }
            }
        } catch (e: VideoFailure) {
            postFailure(job, e.error, e.detail)
        } catch (e: Exception) {
            postFailure(job, VideoError.FAILED, e.javaClass.simpleName)
        }
    }

    private fun postFailure(job: Job, error: VideoError, detail: String?) {
        main.post {
            if (current === job) finish(job, ShrinkOutcome.Failed(error, detail)) else discard(job)
        }
    }

    private fun discard(job: Job) {
        job.output.delete()
        job.poster.delete()
    }

    private fun poll(job: Job) {
        val transformer = job.transformer ?: return
        if (job.finished) return
        val holder = ProgressHolder()
        transformer.getProgress(holder)
        val percent = min(99, holder.progress)
        if (percent > job.lastPercent) {
            job.lastPercent = percent
            job.onProgress(percent)
        }
        if (stalled(job)) {
            runCatching { cancelExport(job) }
            return finish(job, ShrinkOutcome.Failed(VideoError.FAILED, "stalled"))
        }
        job.poll?.let { main.postDelayed(it, POLL_MS) }
    }

    /**
     * Media3's own watchdog uses the clock, so it would end a job that Android
     * only froze for a while. Counting polls ignores the time spent frozen.
     */
    private fun stalled(job: Job): Boolean {
        val bytes = job.output.length()
        job.idlePolls = if (bytes == job.lastBytes) job.idlePolls + 1 else 0
        job.lastBytes = bytes
        return job.idlePolls >= STALL_POLLS
    }

    private fun finish(job: Job, outcome: ShrinkOutcome) {
        if (job.finished) return
        job.finished = true
        job.poll?.let { main.removeCallbacks(it) }
        if (current === job) current = null
        if (outcome is ShrinkOutcome.Failed) discard(job)
        job.onDone(outcome)
    }

    private companion object {
        const val POLL_MS = 250L

        /** Two minutes without a byte written. */
        const val STALL_POLLS = 480
    }
}

private fun stereoMixer(channels: Int): AudioProcessor =
    ChannelMixingAudioProcessor().apply {
        putChannelMixingMatrix(
            ChannelMixingMatrix.createForConstantPower(channels, if (channels == 1) 1 else 2),
        )
    }

internal fun outputEstimate(request: ShrinkRequest, source: VideoSource): Long {
    if (request.remux) return source.bytes
    val bits = (request.videoBitrate.toLong() + request.audioBitrate) * source.durationMs / 8000
    return (bits * 1.1).toLong() + 65536
}

internal fun errorForCode(code: Int, hdr: Boolean, noSpace: Boolean): VideoError = when {
    noSpace -> VideoError.NO_SPACE
    code in 2000..2999 -> VideoError.UNREADABLE
    hdr && (code in 3000..3999 || code == 5001) -> VideoError.CANNOT_CONVERT_HDR
    code in 3000..3999 -> VideoError.UNSUPPORTED_SOURCE
    code in 4000..4999 -> VideoError.CANNOT_ENCODE
    else -> VideoError.FAILED
}

/** Codec and frame errors: what a job gets when Android takes its codecs away in the background. */
internal fun systemMayStop(code: Int): Boolean = code in setOf(3001, 3002, 4001, 4002, 5001, 7001)

private fun isNoSpace(error: Throwable?): Boolean {
    var t = error
    var depth = 0
    while (t != null && depth++ < 20) {
        if (t is ErrnoException && t.errno == OsConstants.ENOSPC) return true
        t = t.cause
    }
    return false
}
