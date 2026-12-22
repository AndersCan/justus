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
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import androidx.media3.common.audio.ChannelMixingMatrix
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.InAppMp4Muxer
import androidx.media3.container.Mp4TimestampData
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
    ) {
        var transformer: Transformer? = null
        var poll: Runnable? = null
        var lastPercent = 0
        var finished = false
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var current: Job? = null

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
        val job = Job(staged, source, request, onProgress, onDone, SystemClock.elapsedRealtime())
        current = job
        main.post { begin(job) }
    }

    fun cancel(error: VideoError) {
        val job = current ?: return
        runCatching { job.transformer?.cancel() }
        finish(job, ShrinkOutcome.Failed(error, null))
    }

    fun close() {
        cancel(VideoError.INTERRUPTED)
        worker.shutdown()
    }

    private fun begin(job: Job) {
        if (job.finished) return
        try {
            if (job.request.remux && job.source.hasTrimEdit == true) {
                throw VideoFailure(VideoError.UNSUPPORTED_SOURCE)
            }
            if (!job.request.remux && (job.source.audioChannels ?: 0) > 6) {
                throw VideoFailure(VideoError.UNSUPPORTED_SOURCE)
            }
            VideoFiles(job.staged.dir.parentFile ?: job.staged.dir)
                .requireSpace(job.staged.dir, outputEstimate(job.request, job.source))

            val transformer = if (job.request.remux) remuxTransformer(job) else encodeTransformer(job)
            job.transformer = transformer
            val composition = if (job.request.remux) remuxComposition(job) else encodeComposition(job)
            val poll = Runnable { poll(job) }
            job.poll = poll
            transformer.start(composition, job.staged.output.absolutePath)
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
        return Transformer.Builder(context)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .setEncoderFactory(encoderFactory)
            .setMuxerFactory(muxerFactory())
            .addListener(listener(job))
            .build()
    }

    private fun remuxTransformer(job: Job): Transformer =
        Transformer.Builder(context)
            .setMuxerFactory(muxerFactory())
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
        val sequence = if (hasAudio) {
            EditedMediaItemSequence.withAudioAndVideoFrom(listOf(item))
        } else {
            EditedMediaItemSequence.withVideoFrom(listOf(item))
        }
        return Composition.Builder(sequence)
            .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
            .build()
    }

    private fun remuxComposition(job: Job): Composition {
        val item = EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(job.staged.source))).build()
        val sequence = if (job.source.audioCodec != null) {
            EditedMediaItemSequence.withAudioAndVideoFrom(listOf(item))
        } else {
            EditedMediaItemSequence.withVideoFrom(listOf(item))
        }
        return Composition.Builder(sequence).build()
    }

    /** Drops location, model and dates from the output. */
    private fun muxerFactory(): InAppMp4Muxer.Factory =
        InAppMp4Muxer.Factory(InAppMp4Muxer.MetadataProvider { entries: MutableSet<Metadata.Entry> ->
            entries.clear()
            entries.add(Mp4TimestampData(0, 0))
        })

    private fun listener(job: Job) = object : Transformer.Listener {
        override fun onCompleted(composition: Composition, exportResult: ExportResult) {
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
            finish(job, ShrinkOutcome.Failed(error, "${exportException.errorCodeName} $cause"))
        }
    }

    /** Runs on the worker thread. Posts the outcome back to main. */
    private fun verifyAndPost(job: Job, export: ExportResult) {
        try {
            OutputCheck.verify(job.staged.output, job.source, job.request, export)
            VideoPoster.write(job.staged.output, job.staged.poster)
            val encoder = export.videoEncoderName ?: "copy"
            main.post {
                if (current === job && !job.finished) {
                    job.onProgress(100)
                    finish(
                        job,
                        ShrinkOutcome.Done(
                            ShrinkResult(
                                path = job.staged.output.absolutePath,
                                posterPath = job.staged.poster.absolutePath,
                                bytes = job.staged.output.length(),
                                encoder = encoder,
                                elapsedMs = SystemClock.elapsedRealtime() - job.startedAt,
                            ),
                        ),
                    )
                } else {
                    discard(job.staged)
                }
            }
        } catch (e: VideoFailure) {
            main.post { if (current === job) finish(job, ShrinkOutcome.Failed(e.error, e.detail)) else discard(job.staged) }
        } catch (e: Exception) {
            val error = if (job.source.hdr) VideoError.CANNOT_CONVERT_HDR else VideoError.FAILED
            main.post { if (current === job) finish(job, ShrinkOutcome.Failed(error, e.javaClass.simpleName)) else discard(job.staged) }
        }
    }

    private fun discard(staged: Staged) {
        staged.removeOutput()
        staged.poster.delete()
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
        job.poll?.let { main.postDelayed(it, POLL_MS) }
    }

    private fun finish(job: Job, outcome: ShrinkOutcome) {
        if (job.finished) return
        job.finished = true
        job.poll?.let { main.removeCallbacks(it) }
        if (current === job) current = null
        if (outcome is ShrinkOutcome.Failed) job.staged.removeOutput()
        job.onDone(outcome)
    }

    private companion object {
        const val POLL_MS = 250L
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

private fun isNoSpace(error: Throwable?): Boolean {
    var t = error
    var depth = 0
    while (t != null && depth++ < 20) {
        if (t is ErrnoException && t.errno == OsConstants.ENOSPC) return true
        t = t.cause
    }
    return false
}
