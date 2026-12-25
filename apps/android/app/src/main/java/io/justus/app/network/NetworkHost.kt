package io.justus.app.network

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject
import to.holepunch.bare.android.HostPluginRegistry

/**
 * A connection is metered when it is not marked not-metered. A network that is
 * only temporarily unmetered (API 30+) counts as not metered.
 */
internal fun meteredFrom(notMetered: Boolean, temporarilyNotMetered: Boolean): Boolean =
    !(notMetered || temporarilyNotMetered)

/** Remembers the value the page was last told, so only a real change is sent. */
internal class TellRule(private var last: Boolean? = null) {
    /** A read answered [mobileData]: the page knows it now. */
    fun answered(mobileData: Boolean) {
        last = mobileData
    }

    /** The network is now [mobileData]. True when the page must be told. */
    fun changed(mobileData: Boolean): Boolean {
        if (mobileData == last) return false
        last = mobileData
        return true
    }
}

/**
 * Glue between the `justus.network` plugin and the connectivity manager. The
 * page asks whether the phone pays for its connection by use; when that
 * changes, the page gets a `justus:networkChanged` event. Callbacks run on the
 * main thread (the handler below), so the page is told there too.
 */
class NetworkHost(
    activity: AppCompatActivity,
    private val pageScript: (String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val connectivity: ConnectivityManager? = activity.getSystemService(ConnectivityManager::class.java)
    private val told = TellRule()
    private var closed = false

    /** Keeps the last value when the network is lost: a lost network is not a change to tell. */
    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            if (closed) return
            val metered = isMetered(capabilities)
            if (told.changed(metered)) emit(metered)
        }
    }

    init {
        connectivity?.registerDefaultNetworkCallback(callback, main)
    }

    fun register(registry: HostPluginRegistry) {
        registry.register(PLUGIN, READ_METHOD) { _, _, respond ->
            main.post {
                // With no network to ask about, the careful answer is mobile data.
                val capabilities = connectivity?.run { getNetworkCapabilities(activeNetwork) }
                val mobileData = capabilities?.let(::isMetered) ?: true
                told.answered(mobileData)
                respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("mobileData", mobileData)))
            }
        }
    }

    /** Stops listening. The page and the worklet end with the activity. */
    fun close() {
        if (closed) return
        closed = true
        try {
            connectivity?.unregisterNetworkCallback(callback)
        } catch (e: IllegalArgumentException) {
            // Never registered: nothing to undo.
        }
    }

    private fun isMetered(capabilities: NetworkCapabilities): Boolean = meteredFrom(
        notMetered = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED),
        temporarilyNotMetered = Build.VERSION.SDK_INT >= 30 &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_TEMPORARILY_NOT_METERED),
    )

    private fun emit(mobileData: Boolean) {
        if (closed) return
        pageScript(
            "window.dispatchEvent(new CustomEvent('justus:networkChanged',{detail:{mobileData:$mobileData}}))",
        )
    }

    private companion object {
        const val PLUGIN = "justus.network"
        const val READ_METHOD = "network.read"
    }
}
