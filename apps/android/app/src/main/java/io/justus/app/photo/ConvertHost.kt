package io.justus.app.photo

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject
import to.holepunch.bare.android.HostPluginRegistry
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Glue between the `justus.convert` plugin and [PhotoConvert]. The backend calls it, never the page. */
class ConvertHost(private val activity: AppCompatActivity) {
    private val main = Handler(Looper.getMainLooper())
    private val converter = PhotoConvert(activity.cacheDir)

    /** Main thread only. */
    private var closed = false

    init {
        worker.execute { converter.clear() }
    }

    fun register(registry: HostPluginRegistry) {
        registry.register(PLUGIN, CONVERT_METHOD, TIMEOUT_MS) { args, _, respond ->
            val deadline = SystemClock.elapsedRealtime() + TIMEOUT_MS
            main.post {
                start(args, deadline) { result ->
                    respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("result", result.code)))
                }
            }
        }
    }

    /** Nobody is left to answer: the worklet ends with the activity. */
    fun close() {
        closed = true
    }

    private fun start(args: JSONObject?, deadline: Long, reply: (ConvertResult) -> Unit) {
        if (closed) return
        if (!busy.compareAndSet(false, true)) return reply(ConvertResult.LATER)
        val path = args?.optString("path").orEmpty()
        val out = args?.optString("out").orEmpty()
        worker.execute {
            val result = try {
                // The backend stops waiting at the deadline, so a file made later would stay for ever.
                converter.toJpeg(path, out) { SystemClock.elapsedRealtime() < deadline }
            } finally {
                busy.set(false)
            }
            main.post { if (!closed) reply(result) }
        }
    }

    private companion object {
        const val PLUGIN = "justus.convert"
        const val CONVERT_METHOD = "convert.toJpeg"
        const val TIMEOUT_MS = 120_000L

        /** One photo at a time takes hundreds of MB, so a recreated activity shares these. */
        val worker: ExecutorService = Executors.newSingleThreadExecutor()
        val busy = AtomicBoolean(false)
    }
}
