package io.justus.app.video

import android.app.Activity
import android.graphics.Color
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Fullscreen for HTML5 video. The page's view covers the window on black with
 * the system bars hidden, until the page, Back, the app lock or onDestroy ends it.
 *
 * Every other callback answers what the WebView does with no client set: JS
 * dialogs are cancelled, pickers and permission requests are refused. So setting
 * this client changes only fullscreen.
 */
class FullscreenVideo(private val activity: Activity) : WebChromeClient() {
    private var view: View? = null
    private var callback: CustomViewCallback? = null
    private var hadDarkIcons = false

    /** False while the app is locked or covered: a video must never show then. */
    var canShow: () -> Boolean = { true }

    val showing: Boolean get() = view != null

    override fun onShowCustomView(view: View, callback: CustomViewCallback) {
        if (showing || !canShow()) {
            callback.onCustomViewHidden()
            return
        }
        this.view = view
        this.callback = callback
        view.setBackgroundColor(Color.BLACK)
        content().addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setBarsShown(false)
    }

    override fun onHideCustomView() {
        finish()
    }

    /** Ends fullscreen if it runs. Safe to call any time. */
    fun exit() {
        finish()
    }

    /** Runs once per show: the WebView's callback is told only when the view is gone. */
    private fun finish() {
        val shown = view ?: return
        val done = callback
        view = null
        callback = null
        (shown.parent as? ViewGroup)?.removeView(shown)
        setBarsShown(true)
        done?.onCustomViewHidden()
    }

    private fun setBarsShown(shown: Boolean) {
        val window = activity.window
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (shown) {
            controller.isAppearanceLightStatusBars = hadDarkIcons
            controller.show(WindowInsetsCompat.Type.systemBars())
        } else {
            // A swipe shows the bars over the black.
            hadDarkIcons = controller.isAppearanceLightStatusBars
            controller.isAppearanceLightStatusBars = false
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun content(): ViewGroup = activity.findViewById(android.R.id.content)

    // Same as no client: dialogs are cancelled, so the page gets no dialog and no answer.
    override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
        result.cancel()
        return true
    }

    override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
        result.cancel()
        return true
    }

    override fun onJsPrompt(
        view: WebView?,
        url: String?,
        message: String?,
        defaultValue: String?,
        result: JsPromptResult,
    ): Boolean {
        result.cancel()
        return true
    }

    override fun onShowFileChooser(
        webView: WebView?,
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: FileChooserParams?,
    ): Boolean {
        filePathCallback?.onReceiveValue(null)
        return true
    }

    override fun onPermissionRequest(request: PermissionRequest?) {
        request?.deny()
    }

    override fun onGeolocationPermissionsShowPrompt(
        origin: String?,
        callback: GeolocationPermissions.Callback?,
    ) {
        callback?.invoke(origin, false, false)
    }

    private companion object {
        const val MATCH_PARENT = ViewGroup.LayoutParams.MATCH_PARENT
    }
}
