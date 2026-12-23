package io.justus.app.video

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.WindowManager
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import org.json.JSONArray
import org.json.JSONObject
import to.holepunch.bare.android.HostPluginRegistry
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

private typealias VideoReply = (HostPluginRegistry.HostInvokeOutcome) -> Unit

/** The system video picker. The input is the most videos the user may choose. */
internal class PickVideos : ActivityResultContract<Int, List<Uri>>() {
    private val many = ActivityResultContracts.PickMultipleVisualMedia()

    override fun createIntent(context: Context, input: Int): Intent {
        val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)
        // The multiple picker refuses a limit of one.
        if (input == 1) return ActivityResultContracts.PickVisualMedia().createIntent(context, request)
        return ActivityResultContracts.PickMultipleVisualMedia(input).createIntent(context, request)
    }

    override fun parseResult(resultCode: Int, intent: Intent?): List<Uri> = many.parseResult(resultCode, intent)
}

private class PickedItem(val json: JSONObject, val source: VideoSource?)

/**
 * Glue between the `justus.media` video methods and the video pipeline. Host
 * handlers run on a binder thread, so they hop to [main]; file work runs on one
 * worker so copies and probes never overlap.
 */
class VideoHost(
    private val activity: AppCompatActivity,
    private val pageScript: (String) -> Unit,
    private val beforeOwnScreen: () -> Unit,
    private val sharedInDir: File,
) {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val files = VideoFiles(File(activity.filesDir, STAGING_DIR))
    private val shrink = VideoShrink(activity)
    private val sources = HashMap<String, VideoSource>()
    private var pickLimit = MAX_PICK
    private var maxLengthMs = Long.MAX_VALUE
    private var pickReply: VideoReply? = null
    private var jobId: String? = null
    private var jobReply: VideoReply? = null

    /**
     * The job was stopped by the system while the app was away. The caller
     * retries at once, which only helps in front, so the answer waits for that.
     */
    private var interruptHeld = false
    private var leftFrontDuringJob = false
    private var frontAt = 0L
    private val frontWatcher = object : DefaultLifecycleObserver {
        override fun onStart(owner: LifecycleOwner) {
            frontAt = SystemClock.elapsedRealtime()
            answerHeld(VideoError.INTERRUPTED)
        }

        override fun onStop(owner: LifecycleOwner) {
            leftFrontDuringJob = jobId != null
        }
    }

    // Read on the worker while copying, so it is volatile.
    @Volatile
    private var closed = false

    private val pickLauncher = activity.registerForActivityResult(PickVideos()) { uris -> onPicked(uris) }

    init {
        // Leftovers from an earlier run go before anything new is staged.
        worker.execute { clearFiles() }
        activity.lifecycle.addObserver(frontWatcher)
    }

    fun register(registry: HostPluginRegistry) {
        registry.register(PLUGIN, PICK_METHOD, PICK_TIMEOUT_MS) { args, _, respond ->
            main.post { startPick(args, respond) }
        }
        registry.register(PLUGIN, SHRINK_METHOD, SHRINK_TIMEOUT_MS) { args, _, respond ->
            main.post { startShrink(args, respond) }
        }
        registry.register(PLUGIN, CANCEL_METHOD) { args, _, respond ->
            main.post { cancelJob(args?.optString("id"), respond) }
        }
        registry.register(PLUGIN, RELEASE_METHOD) { args, _, respond ->
            main.post { releaseSource(args?.optString("id"), respond) }
        }
    }

    /** Stops everything. Nobody is left to answer: the page and the worklet end with the activity. */
    fun close() {
        if (closed) return
        closed = true
        pickReply = null
        jobReply = null
        activity.lifecycle.removeObserver(frontWatcher)
        shrink.close()
        worker.shutdown()
    }

    /**
     * The page loaded again, so it no longer knows any id. Ends its job and
     * removes its files, or both would stay until the next launch. The files go
     * on the worker, after any copy that still runs.
     */
    fun pageRestarted() {
        if (closed) return
        stopJob(jobId)
        pickReply?.let { finishPick(it, emptyList()) }
        sources.clear()
        worker.execute { clearFiles() }
    }

    /** The page may have read the inbox before a shared video was back in it, so it is told to look again. */
    private fun clearFiles() {
        if (files.clear()) main.post { if (!closed) pageScript(SHARED_NUDGE) }
    }

    private fun startPick(args: JSONObject?, reply: VideoReply) {
        if (closed) return
        if (pickReply != null) return reply(fail(VideoError.BUSY))
        pickLimit = (args?.optInt(LIMIT_KEY, MAX_PICK) ?: MAX_PICK).coerceIn(1, MAX_PICK)
        maxLengthMs = args?.optLong(MAX_LENGTH_KEY)?.takeIf { it > 0 } ?: Long.MAX_VALUE
        pickReply = reply
        args?.optJSONArray(SHARED_KEY)?.let { ids ->
            val batches = (0 until ids.length()).map { ids.optString(it) }
            val longest = maxLengthMs
            return stageAll(reply) { sharedVideos(sharedInDir, batches).map { takeShared(it, longest) } }
        }
        beforeOwnScreen()
        try {
            pickLauncher.launch(pickLimit)
        } catch (e: ActivityNotFoundException) {
            pickReply = null
            reply(fail(VideoError.FAILED))
        }
    }

    private fun onPicked(uris: List<Uri>) {
        val reply = pickReply ?: return // closed, or the page restarted
        if (uris.isEmpty()) return finishPick(reply, emptyList())
        val chosen = uris.take(pickLimit)
        val longest = maxLengthMs
        stageAll(reply) { chosen.map { stagePicked(it, longest) } }
    }

    private fun stageAll(reply: VideoReply, stage: () -> List<PickedItem>) {
        worker.execute {
            val picked = stage()
            // Closed while copying: tidy here, since the worker may be shut down by now.
            if (closed) picked.forEach { files.giveBack(it.json.getString("id")) } else main.post { finishPick(reply, picked) }
        }
    }

    private fun finishPick(reply: VideoReply, picked: List<PickedItem>) {
        if (pickReply !== reply) return // closed, or the page restarted
        pickReply = null
        val items = JSONArray()
        for (p in picked) {
            p.source?.let { sources[it.id] = it }
            items.put(p.json)
        }
        reply(ok(JSONObject().put("items", items)))
    }

    private fun stagePicked(uri: Uri, longest: Long): PickedItem {
        val video = activity.contentResolver.outsideVideo(uri)
        return stageOne(video.name) { staged -> files.copyFrom(video, staged.source, { closed }, longest).sha256 }
    }

    /** Takes a shared video out of the inbox. A refused one leaves too, once the page has its reason. */
    private fun takeShared(video: SharedVideo, longest: Long): PickedItem = stageOne(video.name) { staged ->
        try {
            if (video.error != null) throw VideoFailure(video.error, "shared")
            files.requireLength(lengthMsOf(video.file), longest)
        } catch (refused: VideoFailure) {
            video.file.delete()
            throw refused
        }
        files.moveIn(video.file, staged)
    }

    /** Runs on the worker. [fill] puts the video in place and answers its sha256. Failures become `{id, name, error}` items. */
    private fun stageOne(givenName: String?, fill: (Staged) -> String): PickedItem {
        val name = givenName?.takeIf { it.isNotBlank() } ?: FALLBACK_NAME
        val staged = try {
            files.create()
        } catch (e: VideoFailure) {
            val json = JSONObject().put("id", UUID.randomUUID().toString()).put("name", name)
            return PickedItem(json.put("error", e.error.code), null)
        }
        return try {
            val source = VideoProbe.read(staged.source, staged.id, name, fill(staged))
            PickedItem(source.toJson(), source)
        } catch (e: VideoFailure) {
            failedItem(staged, name, e.error, e.detail)
        } catch (e: Exception) {
            failedItem(staged, name, VideoError.FAILED, e.javaClass.simpleName)
        }
    }

    private fun failedItem(staged: Staged, name: String, error: VideoError, detail: String?): PickedItem {
        files.release(staged.id)
        Log.w(TAG, "pick item failed: ${error.code} ${detail.orEmpty()}")
        val json = JSONObject().put("id", staged.id).put("name", name).put("error", error.code)
        return PickedItem(json, null)
    }

    private fun startShrink(args: JSONObject?, reply: VideoReply) {
        if (closed) return
        val id = args?.optString("id").orEmpty()
        val source = sources[id] ?: return reply(fail(VideoError.UNREADABLE))
        val staged = files.find(id) ?: return reply(fail(VideoError.UNREADABLE))
        val request = args?.let { ShrinkRequest.from(it) } ?: return reply(fail(VideoError.FAILED))
        when (shrinkStep(id, runningId = jobId)) {
            ShrinkStep.TAKE_UP -> {
                jobReply?.invoke(fail(VideoError.INTERRUPTED))
                jobReply = reply
                return
            }
            ShrinkStep.REFUSE -> return reply(fail(VideoError.BUSY))
            ShrinkStep.START -> Unit
        }
        jobId = id
        jobReply = reply
        leftFrontDuringJob = false
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        shrink.start(
            staged,
            source,
            request,
            onProgress = { percent -> progress(id, percent) },
            onDone = ::onShrinkDone,
        )
    }

    private fun progress(id: String, percent: Int) {
        if (closed) return
        pageScript(
            "window.dispatchEvent(new CustomEvent('justus:videoProgress',{detail:{id:'$id',percent:$percent}}))",
        )
    }

    private fun onShrinkDone(outcome: ShrinkOutcome) {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (outcome is ShrinkOutcome.Failed && stoppedBySystem(outcome)) {
            Log.w(TAG, "shrink interrupted: ${outcome.detail.orEmpty()}")
            interruptHeld = true
            if (inFront()) answerHeld(VideoError.INTERRUPTED)
            return
        }
        val reply = jobReply
        jobReply = null
        jobId = null
        when (outcome) {
            is ShrinkOutcome.Done -> reply?.invoke(ok(outcome.result.toJson()))
            is ShrinkOutcome.Failed -> {
                Log.w(TAG, "shrink failed: ${outcome.error.code} ${outcome.detail.orEmpty()}")
                reply?.invoke(fail(outcome.error))
            }
        }
    }

    private fun inFront() = activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

    /** A codec error in the background, or right after coming back from it, is Android's doing. */
    private fun stoppedBySystem(outcome: ShrinkOutcome.Failed): Boolean =
        interruptedBySystem(
            systemMayHaveStopped = outcome.systemMayHaveStopped,
            inFront = inFront(),
            leftFrontDuringJob = leftFrontDuringJob,
            msSinceFront = SystemClock.elapsedRealtime() - frontAt,
        )

    private fun answerHeld(error: VideoError) {
        if (!interruptHeld) return
        interruptHeld = false
        val reply = jobReply
        jobReply = null
        jobId = null
        reply?.invoke(fail(error))
    }

    private fun stopJob(id: String?) {
        if (id == null || id != jobId) return
        if (interruptHeld) answerHeld(VideoError.CANCELLED) else shrink.cancel(VideoError.CANCELLED)
    }

    private fun cancelJob(id: String?, reply: VideoReply) {
        if (closed) return
        stopJob(id)
        reply(ok(JSONObject()))
    }

    private fun releaseSource(id: String?, reply: VideoReply) {
        if (closed) return
        stopJob(id)
        if (id != null) sources.remove(id)
        // find() accepts only ids this app created, so an id can never name another path.
        if (id != null && files.find(id) != null) worker.execute { files.release(id) }
        reply(ok(JSONObject()))
    }

    private fun ok(json: JSONObject): HostPluginRegistry.HostInvokeOutcome.Ok =
        HostPluginRegistry.HostInvokeOutcome.Ok(json)

    private fun fail(error: VideoError): HostPluginRegistry.HostInvokeOutcome.Ok =
        ok(JSONObject().put("error", error.code))

    companion object {
        const val MAX_PICK = 50
        private const val TAG = "VideoHost"
        private const val PLUGIN = "justus.media"
        private const val PICK_METHOD = "media.pickVideos"
        private const val SHRINK_METHOD = "media.shrinkVideo"
        private const val CANCEL_METHOD = "media.cancelVideo"
        private const val RELEASE_METHOD = "media.releaseVideo"
        private const val STAGING_DIR = "video-staging"
        private const val LIMIT_KEY = "limit"
        private const val MAX_LENGTH_KEY = "maxDurationMs"
        private const val SHARED_KEY = "shared"
        private const val FALLBACK_NAME = "video"

        // As long as the page waits, see packages/core/src/media/events.ts.
        internal const val PICK_TIMEOUT_MS = 60L * 60 * 1000
        internal const val SHRINK_TIMEOUT_MS = 24L * 60 * 60 * 1000

        /** Tells the page that something waits in the inbox of shared files. */
        const val SHARED_NUDGE = "window.dispatchEvent(new CustomEvent('justus:shared'))"
    }
}

internal enum class ShrinkStep { START, TAKE_UP, REFUSE }

/** The page asks again for the video being shrunk when it lost its connection, and with it the answer. */
internal fun shrinkStep(id: String, runningId: String?): ShrinkStep = when (runningId) {
    null -> ShrinkStep.START
    id -> ShrinkStep.TAKE_UP
    else -> ShrinkStep.REFUSE
}

/** A codec error counts as an interruption only when Android may have stopped the codecs in the background. */
internal fun interruptedBySystem(
    systemMayHaveStopped: Boolean,
    inFront: Boolean,
    leftFrontDuringJob: Boolean,
    msSinceFront: Long,
): Boolean {
    if (!systemMayHaveStopped) return false
    return !inFront || (leftFrontDuringJob && msSinceFront < BACK_IN_FRONT_MS)
}

private const val BACK_IN_FRONT_MS = 5_000L
