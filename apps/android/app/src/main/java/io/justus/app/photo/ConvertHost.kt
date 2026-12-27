package io.justus.app.photo

import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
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
        if (convertLater(phoneState()) || !busy.compareAndSet(false, true)) return reply(ConvertResult.LATER)
        val path = args?.optString("path").orEmpty()
        val out = args?.optString("out").orEmpty()
        val hdr = args?.optBoolean("hdr") == true
        worker.execute {
            val result = try {
                // The backend stops waiting at the deadline, so a file made later would stay for ever.
                converter.toJpeg(path, out, hdr) { SystemClock.elapsedRealtime() < deadline }
            } finally {
                busy.set(false)
            }
            main.post { if (!closed) reply(result) }
        }
    }

    private fun phoneState(): PhoneState {
        val battery = activity.getSystemService(BatteryManager::class.java)
        return PhoneState(
            batterySaver = activity.getSystemService(PowerManager::class.java).isPowerSaveMode,
            batteryPercent = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY),
            charging = battery.isCharging,
            inFront = activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED),
        )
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

internal data class PhoneState(
    val batterySaver: Boolean,
    /** Negative on a phone that does not tell. */
    val batteryPercent: Int,
    val charging: Boolean,
    val inFront: Boolean,
)

/** Whether converting a photo for somebody else has to wait for a better moment. */
internal fun convertLater(phone: PhoneState): Boolean {
    val isLow = phone.batteryPercent in 0 until LOW_BATTERY_PERCENT && !phone.charging
    return phone.batterySaver || isLow || !phone.inFront
}

private const val LOW_BATTERY_PERCENT = 20
