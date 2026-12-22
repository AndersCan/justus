package io.justus.app.video

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Log
import android.view.WindowManager
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import to.holepunch.bare.android.HostPluginRegistry
import java.io.File
import java.util.concurrent.Executors

private typealias VideoReply = (HostPluginRegistry.HostInvokeOutcome) -> Unit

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
) {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val files = VideoFiles(File(activity.filesDir, STAGING_DIR))
    private val shrink = VideoShrink(activity)
    private val sources = HashMap<String, VideoSource>()
    private var pickLimit = MAX_PICK
    private var pickReply: VideoReply? = null
    private var jobId: String? = null
    private var jobReply: VideoReply? = null

    // Read on the worker while copying, so it is volatile.
    @Volatile
    private var closed = false

    private val pickLauncher = activity.registerForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(MAX_PICK),
    ) { uris -> onPicked(uris) }

    init {
        // Leftovers from an earlier run go before anything new is staged.
        worker.execute { files.clear() }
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

    /** Answers the open pick and any running job as interrupted; no callback after this. */
    fun close() {
        if (closed) return
        closed = true
        pickReply?.let { reply ->
            pickReply = null
            reply(ok(JSONObject().put("error", VideoError.INTERRUPTED.code)))
        }
        shrink.close()
        worker.shutdown()
    }

    private fun startPick(args: JSONObject?, reply: VideoReply) {
        if (closed) return
        if (pickReply != null) return reply(fail(VideoError.BUSY))
        pickLimit = (args?.optInt(LIMIT_KEY, MAX_PICK) ?: MAX_PICK).coerceIn(1, MAX_PICK)
        pickReply = reply
        beforeOwnScreen()
        pickLauncher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly))
    }

    private fun onPicked(uris: List<Uri>) {
        if (pickReply == null) return // closed, or already answered
        if (uris.isEmpty()) return finishPick(emptyList())
        val chosen = uris.take(pickLimit)
        worker.execute {
            val picked = chosen.map { stageOne(it) }
            // Closed while copying: release here, since the worker may be shut down by now.
            if (closed) picked.forEach { files.release(it.json.getString("id")) } else main.post { finishPick(picked) }
        }
    }

    private fun finishPick(picked: List<PickedItem>) {
        val reply = pickReply ?: return
        pickReply = null
        val items = JSONArray()
        for (p in picked) {
            p.source?.let { sources[it.id] = it }
            items.put(p.json)
        }
        reply(ok(JSONObject().put("items", items)))
    }

    /** Runs on the worker. Failures become `{id, name, error}` items. */
    private fun stageOne(uri: Uri): PickedItem {
        val info = displayInfo(uri)
        val name = info.first?.takeIf { it.isNotBlank() } ?: FALLBACK_NAME
        val staged = files.create()
        return try {
            val source = copyAndProbe(uri, staged, name, info.second)
            PickedItem(source.toJson(), source)
        } catch (e: VideoFailure) {
            failedItem(staged, name, e.error, e.detail)
        } catch (e: Exception) {
            failedItem(staged, name, VideoError.FAILED, e.javaClass.simpleName)
        }
    }

    private fun copyAndProbe(uri: Uri, staged: Staged, name: String, size: Long?): VideoSource {
        size?.let { files.requireSpace(staged.dir, it) }
        val copied = activity.contentResolver.openInputStream(uri)?.use { input ->
            files.copyIn(input, staged.source, null) { closed }
        } ?: throw VideoFailure(VideoError.UNREADABLE)
        if (copied !is CopyResult.Copied) throw VideoFailure(VideoError.UNREADABLE)
        return VideoProbe.read(staged.source, staged.id, name, copied.sha256)
    }

    private fun failedItem(staged: Staged, name: String, error: VideoError, detail: String?): PickedItem {
        files.release(staged.id)
        Log.w(TAG, "pick item failed: ${error.code} ${detail.orEmpty()}")
        val json = JSONObject().put("id", staged.id).put("name", name).put("error", error.code)
        return PickedItem(json, null)
    }

    /** Name and size from the provider; either may be missing. Runs on the worker. */
    private fun displayInfo(uri: Uri): Pair<String?, Long?> = try {
        activity.contentResolver.query(uri, PROJECTION, null, null, null)?.use { c ->
            if (!c.moveToFirst()) return@use null
            val nameCol = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            val sizeCol = c.getColumnIndex(OpenableColumns.SIZE)
            val name = if (nameCol >= 0) c.getString(nameCol) else null
            val size = if (sizeCol >= 0 && !c.isNull(sizeCol)) c.getLong(sizeCol).takeIf { it > 0 } else null
            name to size
        } ?: (null to null)
    } catch (e: Exception) {
        null to null
    }

    private fun startShrink(args: JSONObject?, reply: VideoReply) {
        if (closed) return
        val id = args?.optString("id").orEmpty()
        val source = sources[id] ?: return reply(fail(VideoError.UNREADABLE))
        val staged = files.find(id) ?: return reply(fail(VideoError.UNREADABLE))
        val request = args?.let { ShrinkRequest.from(it) } ?: return reply(fail(VideoError.FAILED))
        if (shrink.running) return reply(fail(VideoError.BUSY))
        jobId = id
        jobReply = reply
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

    private fun cancelJob(id: String?, reply: VideoReply) {
        if (closed) return
        if (id != null && id == jobId) shrink.cancel(VideoError.CANCELLED)
        reply(ok(JSONObject()))
    }

    private fun releaseSource(id: String?, reply: VideoReply) {
        if (closed) return
        if (id != null && id == jobId) shrink.cancel(VideoError.CANCELLED)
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
        private const val FALLBACK_NAME = "video"
        private const val PICK_TIMEOUT_MS = 30L * 60 * 1000
        private const val SHRINK_TIMEOUT_MS = 3L * 60 * 60 * 1000
        private val PROJECTION = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
    }
}
