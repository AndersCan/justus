package io.justus.app.network

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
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

/** What the default network reports about itself. */
internal data class DefaultNetworkFacts(
    val notMetered: Boolean,
    val temporarilyNotMetered: Boolean,
    val isVpn: Boolean,
    val overWifi: Boolean,
    val overCellular: Boolean,
)

/**
 * Whether the phone pays for its connection by use. A VPN is metered by
 * default, though it runs over the phone's own network. A metered VPN over WiFi
 * or ethernet is judged by those networks: mobile data only when one of them is
 * metered, or none is known yet. A metered VPN over cellular, or with no WiFi or
 * ethernet under it, is mobile data.
 */
internal fun mobileDataFrom(facts: DefaultNetworkFacts, ownWifiMetered: List<Boolean>): Boolean {
    if (!meteredFrom(facts.notMetered, facts.temporarilyNotMetered)) return false
    if (!facts.isVpn) return true
    if (facts.overCellular || !facts.overWifi) return true
    return ownWifiMetered.isEmpty() || ownWifiMetered.any { it }
}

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
 * changes, the page gets a `justus:networkChanged` event. A VPN over the
 * phone's WiFi or ethernet is judged by those networks, so both the default
 * network and the phone's own WiFi and ethernet networks are watched. Callbacks
 * run on the main thread (the handler below), so the page is told there too.
 */
class NetworkHost(
    activity: AppCompatActivity,
    private val pageScript: (String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val connectivity: ConnectivityManager? = activity.getSystemService(ConnectivityManager::class.java)
    private val told = TellRule()
    private val ownWifiMetered = mutableMapOf<Network, Boolean>()
    private var defaultFacts: DefaultNetworkFacts? = null
    private var closed = false

    /** Keeps the last value when the network is lost: a lost network is not a change to tell. */
    private val defaultCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            if (closed) return
            defaultFacts = factsOf(capabilities)
            tell()
        }
    }

    private val ownCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            if (closed) return
            ownWifiMetered[network] = isMetered(capabilities)
            tell()
        }

        override fun onLost(network: Network) {
            if (closed) return
            ownWifiMetered.remove(network)
            tell()
        }
    }

    private val ownRequest: NetworkRequest = NetworkRequest.Builder()
        .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
        .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
        .build()

    init {
        connectivity?.registerDefaultNetworkCallback(defaultCallback, main)
        connectivity?.registerNetworkCallback(ownRequest, ownCallback, main)
    }

    fun register(registry: HostPluginRegistry) {
        registry.register(PLUGIN, READ_METHOD) { _, _, respond ->
            main.post {
                val facts = connectivity?.run { getNetworkCapabilities(activeNetwork) }?.let(::factsOf)
                // With no network to ask about, the careful answer is mobile data.
                val mobileData = facts?.let { mobileDataFrom(it, ownWifiMetered.values.toList()) } ?: true
                told.answered(mobileData)
                respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("mobileData", mobileData)))
            }
        }
    }

    /** Stops listening. The page and the worklet end with the activity. */
    fun close() {
        if (closed) return
        closed = true
        unregister(defaultCallback)
        unregister(ownCallback)
    }

    private fun unregister(callback: ConnectivityManager.NetworkCallback) {
        try {
            connectivity?.unregisterNetworkCallback(callback)
        } catch (e: IllegalArgumentException) {
            // Never registered: nothing to undo.
        }
    }

    /** Works the answer out again and tells the page when it changed. Nothing is told until the default network is known. */
    private fun tell() {
        val facts = defaultFacts ?: return
        val mobileData = mobileDataFrom(facts, ownWifiMetered.values.toList())
        if (told.changed(mobileData)) emit(mobileData)
    }

    private fun factsOf(capabilities: NetworkCapabilities): DefaultNetworkFacts = DefaultNetworkFacts(
        notMetered = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED),
        temporarilyNotMetered = Build.VERSION.SDK_INT >= 30 &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_TEMPORARILY_NOT_METERED),
        isVpn = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
        overWifi = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET),
        overCellular = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
    )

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
