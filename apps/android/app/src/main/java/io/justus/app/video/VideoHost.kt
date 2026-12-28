package io.justus.app.video

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.ext.SdkExtensions
import android.provider.MediaStore
import android.util.Log
import android.view.WindowManager
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import io.justus.app.photo.OriginalRefused
import io.justus.app.photo.Refusal
import org.json.JSONArray
import org.json.JSONObject
import to.holepunch.bare.android.HostPluginRegistry
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

private typealias VideoReply = (HostPluginRegistry.HostInvokeOutcome) -> Unit

/** What the picker shows, and the most the user may choose. */
internal class PickRequest(val limit: Int, val shown: ActivityResultContracts.PickVisualMedia.VisualMediaType)

/** The system picker for photos, or photos and videos together. */
internal class PickSeveral : ActivityResultContract<PickRequest, List<Uri>>() {
    private val many = ActivityResultContracts.PickMultipleVisualMedia()

    override fun createIntent(context: Context, input: PickRequest): Intent {
        val request = PickVisualMediaRequest(input.shown)
        val limit = minOf(input.limit, systemPickerLimit())
        // The multiple picker refuses a limit of one.
        if (limit == 1) return ActivityResultContracts.PickVisualMedia().createIntent(context, request)
        return ActivityResultContracts.PickMultipleVisualMedia(limit).createIntent(context, request)
    }

    /** The phone's own most, since `PickMultipleVisualMedia` throws above it. No limit on a phone without the system picker. */
    @SuppressLint("NewApi") // The extension check stands in for Android 13.
    private fun systemPickerLimit(): Int {
        val hasSystemPicker = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ||
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
            SdkExtensions.getExtensionVersion(Build.VERSION_CODES.R) >= 2
        return if (hasSystemPicker) MediaStore.getPickImagesMaxLimit() else Int.MAX_VALUE
    }

    override fun parseResult(resultCode: Int, intent: Intent?): List<Uri> = many.parseResult(resultCode, intent)
}

private class PickedItem(
    val json: JSONObject,
    val source: VideoSource?,
    /** The files staged for a photo. A video's are known by its id. */
    val photoFiles: List<File> = emptyList(),
)

/** What was picked or shared, ready for the page. */
private class Picked(
    val items: List<PickedItem>,
    val skipped: Int = 0,
    val leftOut: Int = 0,
    val tooLarge: Int = 0,
    val noSpace: Int = 0,
) {
    fun toJson(): JSONObject {
        val json = JSONObject().put("items", JSONArray(items.map { it.json }))
        if (skipped > 0) json.put("skipped", skipped)
        if (leftOut > 0) json.put("leftOut", leftOut)
        if (tooLarge > 0) json.put("tooLarge", tooLarge)
        if (noSpace > 0) json.put("noSpace", noSpace)
        return json
    }
}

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
    /** Copies a picked photo and makes the files an album shares. Runs on the worker; null when that failed. */
    private val stagePhoto: (Uri) -> JSONObject?,
    /** Copies a picked photo as it is. Runs on the worker; throws [OriginalRefused] when it was not kept. */
    private val stageOriginal: (Uri) -> JSONObject,
) {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val files = VideoFiles(File(activity.filesDir, STAGING_DIR))
    private val shrink = VideoShrink(activity)
    private val sources = HashMap<String, VideoSource>()
    private var pickLimit = MAX_PICK
    private var pickOriginals = false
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

    private val pickLauncher = activity.registerForActivityResult(PickSeveral()) { uris -> onPicked(uris) }

    init {
        // Leftovers from an earlier run go before anything new is staged.
        worker.execute { clearFiles() }
        activity.lifecycle.addObserver(frontWatcher)
    }

    fun register(registry: HostPluginRegistry) {
        registry.register(PLUGIN, SHARED_METHOD, PICK_TIMEOUT_MS) { args, _, respond ->
            main.post { takeSharedVideos(args, respond) }
        }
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
        pickReply?.let { finishPick(it, Picked(emptyList())) }
        sources.clear()
        worker.execute { clearFiles() }
    }

    /** The page may have read the inbox before a shared video was back in it, so it is told to look again. */
    private fun clearFiles() {
        if (files.clear()) main.post { if (!closed) pageScript(SHARED_NUDGE) }
    }

    private fun takeSharedVideos(args: JSONObject?, reply: VideoReply) {
        if (!beginPick(args, reply)) return
        val ids = args?.optJSONArray(BATCHES_KEY) ?: JSONArray()
        val batches = (0 until ids.length()).map { ids.optString(it) }
        stageAll(reply) { Picked(sharedVideos(sharedInDir, batches).map { takeShared(it) }) }
    }

    private fun startPick(args: JSONObject?, reply: VideoReply) {
        if (!beginPick(args, reply)) return
        pickOriginals = args?.optBoolean(ORIGINALS_KEY) == true
        val photosOnly = args?.optBoolean(PHOTOS_ONLY_KEY) == true
        openPicker(
            reply,
            if (photosOnly) {
                ActivityResultContracts.PickVisualMedia.ImageOnly
            } else {
                ActivityResultContracts.PickVisualMedia.ImageAndVideo
            },
        )
    }

    /** False when this call may not pick: the app is closing, or an earlier pick is still being read. */
    private fun beginPick(args: JSONObject?, reply: VideoReply): Boolean {
        if (closed) return false
        if (pickReply != null) {
            reply(fail(VideoError.BUSY))
            return false
        }
        pickLimit = (args?.optInt(LIMIT_KEY, MAX_PICK) ?: MAX_PICK).coerceIn(1, MAX_PICK)
        pickReply = reply
        return true
    }

    private fun openPicker(reply: VideoReply, shown: ActivityResultContracts.PickVisualMedia.VisualMediaType) {
        beforeOwnScreen()
        try {
            pickLauncher.launch(PickRequest(pickLimit, shown))
        } catch (e: ActivityNotFoundException) {
            pickReply = null
            reply(fail(VideoError.FAILED))
        }
    }

    private fun onPicked(uris: List<Uri>) {
        val reply = pickReply ?: return // closed, or the page restarted
        if (uris.isEmpty()) return finishPick(reply, Picked(emptyList()))
        val chosen = uris.take(pickLimit)
        val leftOut = uris.size - chosen.size
        val originals = pickOriginals
        stageAll(reply) { stageMedia(chosen, leftOut, originals) }
    }

    /** Runs on the worker. In picked order; a photo that cannot be prepared is counted, a video says why. */
    private fun stageMedia(uris: List<Uri>, leftOut: Int, originals: Boolean): Picked {
        val refusals = mutableListOf<Refusal>()
        val items = stageUntil({ closed }, uris) { uri ->
            if (isVideoType(typeOf(uri))) {
                stagePicked(uri).also { it.json.put(KIND_KEY, "video") }
            } else {
                val photo = if (originals) originalOrNull(uri, refusals) else stagePhoto(uri)
                photo?.let { PickedItem(it.put(KIND_KEY, "photo"), null, filesNamedIn(it)) }
            }
        }
        val tooLarge = refusals.count { it == Refusal.TOO_LARGE }
        val noSpace = refusals.count { it == Refusal.NO_SPACE }
        val skipped = uris.size - items.size - tooLarge - noSpace
        return Picked(items, skipped, leftOut, tooLarge, noSpace)
    }

    private fun filesNamedIn(photo: JSONObject): List<File> =
        PHOTO_FILE_KEYS.filter(photo::has).map { File(photo.getString(it)) }

    /** An original can be 100 MB, so none that nobody will use waits for the next launch. */
    private fun deletePhotos(picked: Picked) = picked.items.flatMap { it.photoFiles }.forEach { it.delete() }

    private fun originalOrNull(uri: Uri, refusals: MutableList<Refusal>): JSONObject? = try {
        stageOriginal(uri)
    } catch (e: OriginalRefused) {
        refusals += e.refusal
        null
    }

    private fun typeOf(uri: Uri): String? = try {
        activity.contentResolver.getType(uri)
    } catch (e: SecurityException) {
        null
    }

    private fun stageAll(reply: VideoReply, stage: () -> Picked) {
        worker.execute {
            val picked = stage()
            // Closed while copying: tidy here, since the worker may be shut down by now.
            if (closed) {
                picked.items.mapNotNull { it.source }.forEach { files.giveBack(it.id) }
                deletePhotos(picked)
            } else {
                main.post { finishPick(reply, picked) }
            }
        }
    }

    private fun finishPick(reply: VideoReply, picked: Picked) {
        // Closed, or the page restarted: nobody knows of these photos. The videos are cleared elsewhere.
        if (pickReply !== reply) return deletePhotos(picked)
        pickReply = null
        for (source in picked.items.mapNotNull { it.source }) sources[source.id] = source
        reply(ok(picked.toJson()))
    }

    private fun stagePicked(uri: Uri): PickedItem {
        val video = activity.contentResolver.outsideVideo(uri)
        return stageOne(video.name) { staged -> files.copyFrom(video, staged.source, { closed }).sha256 }
    }

    /** Takes a shared video out of the inbox. A refused one leaves too, once the page has its reason. */
    private fun takeShared(video: SharedVideo): PickedItem = stageOne(video.name) { staged ->
        try {
            if (video.error != null) throw VideoFailure(video.error, "shared")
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
        /** Mirrors `MAX_PICK` in packages/core/src/media/events.ts. */
        const val MAX_PICK = 200
        private const val TAG = "VideoHost"
        private const val PLUGIN = "justus.media"
        private const val PICK_METHOD = "media.pickMedia"
        private const val SHARED_METHOD = "media.takeSharedVideos"
        private const val SHRINK_METHOD = "media.shrinkVideo"
        private const val CANCEL_METHOD = "media.cancelVideo"
        private const val RELEASE_METHOD = "media.releaseVideo"
        private const val STAGING_DIR = "video-staging"
        private const val LIMIT_KEY = "limit"
        private const val BATCHES_KEY = "batches"
        private const val PHOTOS_ONLY_KEY = "photosOnly"
        private const val ORIGINALS_KEY = "originals"
        private const val KIND_KEY = "kind"
        private val PHOTO_FILE_KEYS = listOf("path", "thumb", "original")
        private const val FALLBACK_NAME = "video"

        // As long as the page waits, see packages/core/src/media/events.ts.
        internal const val PICK_TIMEOUT_MS = 60L * 60 * 1000
        internal const val SHRINK_TIMEOUT_MS = 24L * 60 * 60 * 1000

        /** Tells the page that something waits in the inbox of shared files. */
        const val SHARED_NUDGE = "window.dispatchEvent(new CustomEvent('justus:shared'))"
    }
}

/** Whether the picker's file is a video. One of an unknown type is tried as a photo, and counted when it is none. */
internal fun isVideoType(mimeType: String?): Boolean = mimeType?.startsWith("video/", ignoreCase = true) == true

/** Stages one after the other. Once [stopped], nobody is left to use them, so the rest is not touched. */
internal fun <T, R : Any> stageUntil(stopped: () -> Boolean, picked: List<T>, stage: (T) -> R?): List<R> {
    val staged = mutableListOf<R>()
    for (one in picked) {
        if (stopped()) break
        stage(one)?.let(staged::add)
    }
    return staged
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
