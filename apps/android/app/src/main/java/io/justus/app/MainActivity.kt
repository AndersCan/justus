package io.justus.app

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.OpenableColumns
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import io.justus.app.keyboard.keepAboveKeyboard
import io.justus.app.network.NetworkHost
import io.justus.app.photo.ConvertHost
import io.justus.app.photo.OriginalPhotos
import io.justus.app.video.FullscreenVideo
import io.justus.app.video.VideoError
import io.justus.app.video.VideoFailure
import io.justus.app.video.VideoFiles
import io.justus.app.video.VideoHost
import io.justus.app.video.outsideVideo
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import to.holepunch.bare.android.BareWebViewClient
import to.holepunch.bare.android.ErrorCodes
import to.holepunch.bare.android.HostIpcCoordinator
import to.holepunch.bare.android.HostPluginRegistry
import to.holepunch.bare.android.registerDefaultHostPlugins
import to.holepunch.bare.kit.IPC
import to.holepunch.bare.kit.Worklet
import java.io.File
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Justus Android host: starts the Bare worklet (apps/backend bundle), wires
 * the vendor.media and justus.media pick/capture host plugins, and loads the built web app from
 * the worklet's loopback server (cookie auth via the handoff bootstrap nonce).
 */
class MainActivity : AppCompatActivity() {
    private lateinit var worklet: Worklet
    private lateinit var ipc: IPC
    private lateinit var webView: WebView
    private val fullscreen = FullscreenVideo(this).apply {
        canShow = { !(locked || covered) }
        onShowingChanged = { applyStatusIcons() }
    }
    private val webViewClient = object : BareWebViewClient() {
        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
            super.onPageStarted(view, url, favicon)
            videoHost?.pageRestarted()
            startWithPageLook()
        }

        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val uri = request?.url
            if (request != null && uri != null &&
                opensMailApp(uri.scheme, request.isForMainFrame, request.hasGesture())
            ) {
                try {
                    this@MainActivity.startActivity(
                        Intent(Intent.ACTION_SENDTO, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                } catch (e: ActivityNotFoundException) {
                    // No mail app installed: nothing to open.
                }
                return true
            }
            return super.shouldOverrideUrlLoading(view, request)
        }
    }
    private val hostPlugins = HostPluginRegistry()
    private var videoHost: VideoHost? = null
    private var convertHost: ConvertHost? = null
    private var networkHost: NetworkHost? = null
    private lateinit var storageDir: File
    private lateinit var webappDir: File
    private val mainHandler = Handler(Looper.getMainLooper())
    private val startCover = StartCover()

    // Debug builds get a much longer handoff window so slow cold emulator boots (AAR + worklet
    // bundle) don't make the WebView give up before handoff.json appears (release keeps 15s).
    private val handoffTimeoutMs: Long =
        if (BuildConfig.DEBUG) 90_000L else 15_000L

    private lateinit var pickLauncher: ActivityResultLauncher<PickVisualMediaRequest>
    private lateinit var imageCaptureLauncher: ActivityResultLauncher<Uri>
    private lateinit var videoCaptureLauncher: ActivityResultLauncher<Uri>
    /** The page shows an album in which Sharing is off for this person. The page says so again when it loads. */
    private var screenshotsBlocked = false
    /** What the page said is behind the status bar. Until it speaks, the light or dark the app starts in. */
    private var isDarkBehindBar = false
    /** Whether the app's own screens were last drawn dark. */
    private var isDrawnDark = false
    @Volatile
    private var pendingMedia: ((HostPluginRegistry.HostInvokeOutcome) -> Unit)? = null
    @Volatile
    private var pendingCaptureFile: File? = null
    @Volatile
    private var pendingCaptureName = false

    /** Picked/captured files are staged here: inside the worklet's cache dir
     * (the third argv dir), which makes it an allowed `photos.add` import
     * root (#93/#97). Cleared on every launch. */
    private lateinit var importsDir: File

    /** Photos shared in from other apps wait here. Unlike `importsDir` it is
     * not cleared at launch. */
    private lateinit var sharedInDir: File

    /** Copies picked files off the main thread (a batch can be many MB). */
    private val stagingExecutor = Executors.newSingleThreadExecutor()

    // A justus://join/... link that opened the app before the page loaded;
    // handed to the web layer as window.__justusInvite at document start.
    private var pendingInvite: String? = null
    private var pageLoaded = false

    // App lock state (main thread only). See AppLock.kt for the 30s rule.
    private var locked = false
    private var covered = false
    private var stoppedAt: Long? = null
    private var ownScreenOpen = false
    private var promptShownThisLock = false
    private var pendingPrompt: (() -> Unit)? = null

    /** Not in onCreate: loading the web view puts back the colours the activity was attached with. */
    override fun attachBaseContext(newBase: Context) {
        startWithKeptTheme(themePrefs(newBase))
        super.attachBaseContext(newBase)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        coverUntilDrawn()
        keepAboveKeyboard(findViewById(R.id.webview))
        pendingInvite = inviteFrom(intent)

        // bare-fs cannot read APK assets by path — copy the built web app out
        // of assets/ into the cache dir for the worklet to serve over loopback.
        // Albums and keys live in app storage (filesDir), not the cache dir, so
        // "Clear cache" cannot delete them. Installs from before move once.
        val workletCache = File(cacheDir, "bare-cache").apply { mkdirs() }
        storageDir = moveLegacyStorage(File(cacheDir, "bare"), File(filesDir, "bare")) {
            Log.i("JUSTUS_ANDROID", it)
        }.apply { mkdirs() }
        val storage = storageDir
        Thread { removeLayout1Leftovers(storage) }.start()
        importsDir = File(workletCache, "imports")
        importsDir.deleteRecursively()
        importsDir.mkdirs()
        sharedInDir = File(workletCache, SharedIn.DIR).apply { mkdirs() }
        // Queued behind a copy that a recreated activity left running.
        shareExecutor.execute { SharedIn.removeUnfinished(sharedInDir) }
        current = this
        webappDir = File(cacheDir, "webapp")
        copyWebAssets(webappDir)

        // A previous run may have left a handoff file pointing at a dead
        // ephemeral port; remove it so polling never loads a stale origin.
        File(storageDir, "handoff.json").delete()

        worklet = Worklet(
            Worklet.Options()
                .memoryLimit(128 * 1024 * 1024)
                .assets(File(workletCache, "asset-cache").absolutePath),
        )

        try {
            assets.open("main.core.bundle").use { bundleStream ->
                worklet.start(
                    "/main.core.bundle",
                    bundleStream,
                    arrayOf(webappDir.absolutePath, storageDir.absolutePath, workletCache.absolutePath),
                )
            }
            ipc = IPC(worklet)
            registerDefaultHostPlugins(hostPlugins)
            registerMediaHostPlugins(hostPlugins)
            registerLockHostPlugins(hostPlugins)
            registerNetworkHostPlugins(hostPlugins)
            registerShareHostPlugins(hostPlugins)
            HostIpcCoordinator(ipc, hostPlugins).start()
        } catch (e: Exception) {
            Log.e("JUSTUS_ANDROID", "Failed to start worklet", e)
        }
        // A recreate (font size, process restore) carries the same intent again.
        if (savedInstanceState == null) stageShared(intent)

        webView = findViewById(R.id.webview)
        stoppedAt = savedInstanceState?.takeIf { it.containsKey(K_STOPPED) }?.getLong(K_STOPPED)
        locked = savedInstanceState?.getBoolean(K_LOCKED) == true ||
            lockDue(lockEnabled(this), stoppedAt, SystemClock.elapsedRealtime())
        listenForUnlock()
        Log.i("JUSTUS_ANDROID", "lock create locked=$locked pref=${readLockPref(this)} secure=${isDeviceSecure(this)} stoppedAt=$stoppedAt")
        startWithPageLook()
        renderLock()
        applyRecentsScreenshot()
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        // Without this the page cannot start a video's sound unless the person taps it first.
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        // The page is served over loopback HTTP; it never needs file:// or
        // content:// access, so a hostile document cannot reach them either.
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        // Pinch zoom as in a browser, without the old +/- buttons.
        webView.settings.setSupportZoom(true)
        webView.settings.builtInZoomControls = true
        webView.settings.displayZoomControls = false
        webView.webViewClient = webViewClient
        webView.webChromeClient = fullscreen

        // Photos used to be kept in the web view's disk cache, where deleted
        // photos survived. Clear that cache once, on the first launch of this build.
        val webCache = getSharedPreferences("web-cache", MODE_PRIVATE)
        if (!webCache.getBoolean("cleared-v1", false)) {
            webView.clearCache(true)
            webCache.edit().putBoolean("cleared-v1", true).apply()
        }

        // Maestro drives WebView content via Chrome DevTools; only meaningful in debug.
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        closeWebViewNetwork { waitForHandoffAndLoad() }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (fullscreen.showing) {
                        fullscreen.exit()
                        return
                    }
                    if (locked || covered) {
                        moveTaskToBack(true)
                        return
                    }
                    if (!::webView.isInitialized) {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        return
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            },
        )
    }

    /** The phone's own start screen stays, on Android 12 and later. The app has a logo of its own for where there is none. */
    private fun coverUntilDrawn() {
        val logo = findViewById<View>(R.id.start_cover)
        startCover.add { logo.visibility = View.GONE }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        splashScreen.setOnExitAnimationListener { startScreen ->
            startCover.add {
                startScreen.remove()
                applyStatusIcons()
            }
        }
    }

    /** The page has spoken, so what it holds now is its first screen: the cover goes once that can be drawn. */
    private fun uncoverOnceDrawn() {
        if (startCover.isOver) return
        val whenDrawn = object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) = startCover.end()
        }
        webView.postVisualStateCallback(0, whenDrawn)
    }

    // The WebView's own services (form-hint lookups and the like) call Google
    // from inside the page process, and no switch turns them all off. Send
    // everything it fetches to a proxy nobody listens on, except the app's own
    // loopback origin. https://developer.android.com/reference/androidx/webkit/ProxyController
    private fun closeWebViewNetwork(then: () -> Unit) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            Log.w("JUSTUS_ANDROID", "WebView cannot override its proxy")
            then()
            return
        }
        val config = ProxyConfig.Builder()
            .addProxyRule("127.0.0.1:9")
            .addBypassRule("127.0.0.1")
            .addBypassRule("localhost")
            .build()
        ProxyController.getInstance().setProxyOverride(config, { it.run() }, { then() })
    }

    override fun onStart() {
        super.onStart()
        if (!::webView.isInitialized) return
        val now = SystemClock.elapsedRealtime()
        if (locked && !isDeviceSecure(this)) {
            locked = false
        } else if (!locked && stoppedAt != null && lockDue(lockEnabled(this), stoppedAt, now, if (ownScreenOpen) OWN_SCREEN_LOCK_AFTER_MS else LOCK_AFTER_MS)) {
            locked = true
            promptShownThisLock = false
        }
        ownScreenOpen = false
        stoppedAt = null
        renderLock()
    }

    /** The phone turned light or dark, or the choice in Settings did: the page stays as it is, only colours change. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!::webView.isInitialized || isDrawnDark == resources.configuration.isDark()) return
        // Before Android 12 a choice in Settings reaches the activity only, so the page would keep its old colours.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) webView.dispatchConfigurationChanged(newConfig)
        showAppBackground()
        redrawLockScreen()
    }

    override fun onPause() {
        super.onPause()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU && ::webView.isInitialized && lockEnabled(this)) {
            covered = true
            renderLock()
        }
    }

    override fun onResume() {
        super.onResume()
        covered = false
        if (::webView.isInitialized) {
            renderLock()
            applyRecentsScreenshot()
        }
        Log.i("JUSTUS_ANDROID", "lock resume locked=$locked prompted=$promptShownThisLock")
        if (locked && !promptShownThisLock) {
            promptShownThisLock = true
            mainHandler.post { if (locked) requestUnlock() }
        }
    }

    override fun onStop() {
        super.onStop()
        stoppedAt = SystemClock.elapsedRealtime()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(K_LOCKED, locked)
        stoppedAt?.let { outState.putLong(K_STOPPED, it) }
    }

    private fun applySecure(window: android.view.Window, isSecure: Boolean) {
        if (isSecure) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun renderLock() {
        val hidden = locked || covered
        if (hidden) {
            fullscreen.exit()
            startCover.end()
        }
        findViewById<View>(R.id.lock_screen).visibility = if (hidden) View.VISIBLE else View.GONE
        webView.visibility = if (hidden) View.INVISIBLE else View.VISIBLE
        applyStatusIcons()
    }

    /** Before Android 15 the status bar has its own colour. */
    private fun applyStatusIcons() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return
        val behind = behindBarFor(isLocked = locked, isCovered = covered, isFullscreen = fullscreen.showing)
        WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars =
            statusIconsAreDark(behind, resources.configuration.isDark(), isDarkBehindBar)
    }

    /** For a page that has not said how it looks: the app is light or dark as the page will be. */
    private fun startWithPageLook() {
        isDarkBehindBar = resources.configuration.isDark()
        showAppBackground()
        applyStatusIcons()
    }

    /** Seen where the page has not drawn yet. */
    private fun showAppBackground() {
        isDrawnDark = resources.configuration.isDark()
        val color = getColor(R.color.app_background)
        window.setBackgroundDrawable(ColorDrawable(color))
        webView.setBackgroundColor(color)
    }

    /** Views keep the colours they were made with, so a new light or dark needs a new lock screen. */
    private fun redrawLockScreen() {
        val old = findViewById<View>(R.id.lock_screen)
        val parent = old.parent as ViewGroup
        parent.removeView(old)
        layoutInflater.inflate(R.layout.lock_screen, parent)
        listenForUnlock()
        renderLock()
    }

    private fun listenForUnlock() {
        findViewById<View>(R.id.lock_unlock).setOnClickListener { requestUnlock() }
    }

    private fun applyRecentsScreenshot() {
        // Recents opened straight from the app shows a task snapshot that setRecentsScreenshotEnabled
        // does not cover; a secure window is blank there on every API level.
        applySecure(window, windowIsSecure(lockEnabled(this), screenshotsBlocked))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(!lockEnabled(this))
        }
    }

    private fun requestUnlock() {
        ownScreenOpen = true
        showUnlockPrompt(this) { result ->
            ownScreenOpen = false
            if (result is UnlockResult.Success) {
                locked = false
                renderLock()
            }
        }
    }

    /** justus.network host handler: whether the connection is paid for by use. */
    private fun registerNetworkHostPlugins(registry: HostPluginRegistry) {
        networkHost = NetworkHost(
            this,
            pageScript = { js -> if (pageLoaded) webView.evaluateJavascript(js, null) },
        ).also { it.register(registry) }
    }

    /** justus.lock host handlers: status, the (prompt-guarded) on/off switch, and an unlock that changes nothing. */
    private fun registerLockHostPlugins(registry: HostPluginRegistry) {
        registry.register("justus.lock", "lock.status") { _, _, respond ->
            mainHandler.post {
                val available = isDeviceSecure(this)
                respond(
                    HostPluginRegistry.HostInvokeOutcome.Ok(
                        JSONObject().put("available", available).put("enabled", available && readLockPref(this)),
                    ),
                )
            }
        }
        registry.register(
            "justus.lock",
            "lock.confirm",
            HostPluginRegistry.INTERACTIVE_TIMEOUT_MS,
        ) { _, _, respond ->
            mainHandler.post {
                val answer = { available: Boolean, confirmed: Boolean ->
                    respond(
                        HostPluginRegistry.HostInvokeOutcome.Ok(
                            JSONObject().put("available", available).put("confirmed", confirmed),
                        ),
                    )
                }
                when (confirmStep(isDeviceSecure(this), pendingPrompt != null, supportFragmentManager.isStateSaved)) {
                    ConfirmStep.NO_SCREEN_LOCK -> answer(false, false)
                    ConfirmStep.NOT_NOW -> answer(true, false)
                    ConfirmStep.PROMPT -> {
                        pendingPrompt = { answer(true, false) }
                        ownScreenOpen = true
                        showUnlockPrompt(this) { result ->
                            if (pendingPrompt == null) return@showUnlockPrompt
                            pendingPrompt = null
                            ownScreenOpen = false
                            answer(true, result is UnlockResult.Success)
                        }
                    }
                }
            }
        }
        registry.register(
            "justus.lock",
            "lock.setEnabled",
            HostPluginRegistry.INTERACTIVE_TIMEOUT_MS,
        ) { args, _, respond ->
            mainHandler.post {
                val fail = { msg: String ->
                    respond(HostPluginRegistry.HostInvokeOutcome.Fail(ErrorCodes.HOST_ERROR, msg))
                }
                val requested = args?.opt("enabled") as? Boolean
                val old = readLockPref(this)
                if (requested == null) {
                    fail("Missing enabled")
                } else if (!isDeviceSecure(this)) {
                    fail("No screen lock set")
                } else if (requested == old) {
                    respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("enabled", old)))
                } else if (pendingPrompt != null) {
                    fail("Unlock already in progress")
                } else if (supportFragmentManager.isStateSaved) {
                    fail("Unlock cannot be shown now")
                } else {
                    pendingPrompt = { respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("enabled", old))) }
                    ownScreenOpen = true
                    showUnlockPrompt(this) { result ->
                        if (pendingPrompt == null) return@showUnlockPrompt
                        pendingPrompt = null
                        ownScreenOpen = false
                        when (result) {
                            is UnlockResult.Success -> {
                                writeLockPref(this, requested)
                                applyRecentsScreenshot()
                                respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("enabled", requested)))
                            }
                            is UnlockResult.Cancelled ->
                                respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("enabled", old)))
                            is UnlockResult.Failed -> fail(result.message)
                        }
                    }
                }
            }
        }
    }

    /** justus.share host handlers: open the system share sheet and answer once it is shown, or save files to the phone. */
    private fun registerShareHostPlugins(registry: HostPluginRegistry) {
        registry.register("justus.share", "share.block_screenshots") { args, _, respond ->
            mainHandler.post {
                screenshotsBlocked = args?.optBoolean("isBlocked") == true
                applyRecentsScreenshot()
                respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("isBlocked", screenshotsBlocked)))
            }
        }
        registry.register("justus.share", "share.status_bar") { args, _, respond ->
            mainHandler.post {
                val theme = appThemeFor(args?.optString("theme"))
                isDarkBehindBar = args?.optBoolean("isDark") == true
                useTheme(this, theme)
                applyStatusIcons()
                uncoverOnceDrawn()
                respond(
                    HostPluginRegistry.HostInvokeOutcome.Ok(
                        JSONObject().put("isDark", isDarkBehindBar).put("theme", theme.pageName),
                    ),
                )
            }
        }
        registry.register("justus.share", "share.send") { args, _, respond ->
            mainHandler.post {
                val text = args?.opt("text") as? String
                if (text.isNullOrBlank()) {
                    respond(HostPluginRegistry.HostInvokeOutcome.Fail(ErrorCodes.HOST_ERROR, "Missing text"))
                    return@post
                }
                showShareSheet(respond) { putExtra(Intent.EXTRA_TEXT, text) }
            }
        }
        registry.register("justus.share", "share.send_logs") { args, _, respond ->
            mainHandler.post {
                val file = (args?.opt("name") as? String)?.let { savedLogs(File(cacheDir, "bare-cache"), it) }
                if (file == null) {
                    respond(HostPluginRegistry.HostInvokeOutcome.Fail(ErrorCodes.HOST_ERROR, "No such file"))
                    return@post
                }
                showShareSheet(respond) {
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
                    putExtra(Intent.EXTRA_STREAM, uri)
                    // The app that is chosen may read the file through this, and no other file.
                    clipData = ClipData.newRawUri(null, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
        }
        registry.register("justus.share", "share.send_files") { args, _, respond ->
            mainHandler.post {
                val files = filesToSend(args)
                if (files == null) {
                    respond(HostPluginRegistry.HostInvokeOutcome.Fail(ErrorCodes.HOST_ERROR, "No such file"))
                    return@post
                }
                val mimeType = sharedOutType(files.map { it.name })
                val action = if (files.size == 1) Intent.ACTION_SEND else Intent.ACTION_SEND_MULTIPLE
                showShareSheet(respond, action, mimeType) {
                    val uris = files.map { FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", it) }
                    if (uris.size == 1) {
                        putExtra(Intent.EXTRA_STREAM, uris[0])
                    } else {
                        putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
                    }
                    // The app that is chosen may read these files through this, and no other file.
                    clipData = ClipData.newRawUri(null, uris[0]).also { clip ->
                        uris.drop(1).forEach { clip.addItem(ClipData.Item(it)) }
                    }
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
        }
        registry.register("justus.share", "share.save_files") { args, _, respond ->
            // A thread of its own: up to 200 files may not hold up a pick or a photo shared in.
            Thread {
                val outcome = saveFiles(args)
                mainHandler.post { respond(outcome) }
            }.start()
        }
    }

    /** Null when the worklet did not make these files. See [sharedOut]. */
    private fun filesToSend(args: JSONObject?): List<File>? {
        val names = args?.optJSONArray("names")?.let { array ->
            (0 until array.length()).map { array.opt(it) as? String ?: "" }
        }.orEmpty()
        return (args?.opt("batch") as? String)?.let { sharedOut(File(cacheDir, "bare-cache"), it, names) }
    }

    private fun saveFiles(args: JSONObject?): HostPluginRegistry.HostInvokeOutcome {
        val files = filesToSend(args)
            ?: return HostPluginRegistry.HostInvokeOutcome.Fail(ErrorCodes.HOST_ERROR, "No such file")
        return try {
            val saved = SaveOut(MediaSaveStore(contentResolver), MediaSaveStore::freeBytes).save(files)
            HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("saved", saved))
        } catch (e: Exception) {
            Log.w("JUSTUS_ANDROID", "save failed", e)
            val code = if (e is SaveNoSpace) SAVE_NO_SPACE else ErrorCodes.HOST_ERROR
            HostPluginRegistry.HostInvokeOutcome.Fail(code, "Couldn't save: ${e.message}")
        }
    }

    private fun showShareSheet(
        respond: (HostPluginRegistry.HostInvokeOutcome) -> Unit,
        action: String = Intent.ACTION_SEND,
        mimeType: String = "text/plain",
        fill: Intent.() -> Unit,
    ) {
        try {
            val send = Intent(action).apply {
                type = mimeType
                fill()
            }
            startActivity(Intent.createChooser(send, null))
            Log.i("JUSTUS_ANDROID", "share opened")
            respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("shown", true)))
        } catch (e: Exception) {
            Log.w("JUSTUS_ANDROID", "share failed", e)
            respond(HostPluginRegistry.HostInvokeOutcome.Fail(ErrorCodes.HOST_ERROR, "Couldn't open the share sheet: ${e.message}"))
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        stageShared(intent)
        val invite = inviteFrom(intent) ?: return
        if (pageLoaded) {
            // The web layer listens for this and shows the join consent sheet.
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('justus:invite',{detail:${JSONObject.quote(invite)}}))",
                null,
            )
        } else {
            pendingInvite = invite
        }
    }

    /** Copies photos and videos another app shared into the inbox, then nudges the page. */
    private fun stageShared(intent: Intent?) {
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val uris = shareUris(intent)
        if (uris.isEmpty()) return
        val own = "$packageName.fileprovider"
        shareExecutor.execute {
            val sources = uris
                .filter { SharedIn.acceptedSource(it.scheme, it.authority, own) }
                .map { SharedIn.Source(it.toString(), contentResolver.getType(it), displayNameOf(it)) }
            val id = UUID.randomUUID().toString()
            val staged = SharedIn.stage(
                sharedInDir,
                id,
                SharedIn.receivedAt(java.time.Instant.now()),
                sources,
                { source, dest -> copyShared(Uri.parse(source.uri), dest) },
                { original, dir -> SharedCopies.make(original, dir) },
                { source, dest -> copySharedVideo(Uri.parse(source.uri), dest) },
            )
            val skipped = uris.size - (staged?.items ?: 0)
            Log.i("JUSTUS_ANDROID", "share-in staged id=${staged?.id} items=${staged?.items ?: 0} dropped=$skipped")
            if (staged == null) {
                // The page never hears of a share with nothing in it, so the person is told here.
                val (photos, videos) = SharedIn.notAdded(uris.size, sources)
                val text = listOf(R.plurals.share_no_photo_added to photos, R.plurals.share_no_video_added to videos)
                    .filter { (_, count) -> count > 0 }
                    .joinToString("\n") { (line, count) -> resources.getQuantityString(line, count, count) }
                runOnUiThread { Toast.makeText(this, text, Toast.LENGTH_LONG).show() }
            } else {
                runOnUiThread { current?.nudgeShared() }
            }
        }
    }

    private fun nudgeShared() {
        if (pageLoaded) webView.evaluateJavascript(VideoHost.SHARED_NUDGE, null)
    }

    private fun shareUris(intent: Intent): List<Uri> =
        when (intent.action) {
            Intent.ACTION_SEND ->
                listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE ->
                IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) ?: emptyList()
            else -> emptyList()
        }

    private fun displayNameOf(uri: Uri): String? =
        try {
            contentResolver
                .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        } catch (e: Exception) {
            null
        }

    /** The same copy as for a picked video, so the same files are taken. Null when it went well. */
    private fun copySharedVideo(uri: Uri, dest: File): VideoError? =
        try {
            VideoFiles(sharedInDir).copyFrom(contentResolver.outsideVideo(uri), dest, { false })
            null
        } catch (e: Exception) {
            Log.w("JUSTUS_ANDROID", "Failed to copy shared video", e)
            (e as? VideoFailure)?.error ?: VideoError.FAILED
        }

    /** Copies a shared photo, stopping at the 50 MB cap. Null when it failed or was too big. */
    private fun copyShared(uri: Uri, dest: File): Long? =
        try {
            contentResolver.openInputStream(uri)?.use { input ->
                dest.outputStream().use { output ->
                    var total = 0L
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > SharedIn.MAX_BYTES) return@use total
                        output.write(buf, 0, n)
                    }
                    total
                }
            }
        } catch (e: Exception) {
            Log.e("JUSTUS_ANDROID", "Failed to copy shared photo", e)
            null
        }

    private fun inviteFrom(intent: android.content.Intent?): String? =
        if (intent?.action == android.content.Intent.ACTION_VIEW && intent.data?.scheme == "justus") {
            intent.dataString
        } else {
            null
        }

    /** Polls the worklet's `handoff.json`, injects the one-time bootstrap nonce, loads the
     * page from the loopback origin. */
    private fun waitForHandoffAndLoad() {
        val handoff = File(storageDir, "handoff.json")
        val deadline = System.currentTimeMillis() + handoffTimeoutMs
        fun poll() {
            val text = if (handoff.exists()) handoff.readText() else null
            if (text != null) {
                try {
                    val json = JSONObject(text)
                    val origin = json.getString("origin")
                    val port = json.getInt("port")
                    val bootstrap = json.getString("bootstrap")
                    WebViewCompat.addDocumentStartJavaScript(
                        webView,
                        "window.__ekrooh={bootstrap:${JSONObject.quote(bootstrap)}};window.BareShell=true;" +
                            (pendingInvite?.let { "window.__justusInvite=${JSONObject.quote(it)};" } ?: ""),
                        setOf("http://127.0.0.1:$port"),
                    )
                    pendingInvite = null
                    // Confine the WebView to this origin before the first load.
                    webViewClient.allowedOrigin = "http://127.0.0.1:$port"
                    webView.loadUrl("$origin/index.html")
                    pageLoaded = true
                    mainHandler.postDelayed(startCover::end, START_COVER_MAX_MS)
                    return
                } catch (e: Exception) {
                    Log.e("JUSTUS_ANDROID", "Handoff malformed", e)
                }
            }
            if (System.currentTimeMillis() < deadline) {
                mainHandler.postDelayed({ poll() }, 100)
            } else {
                Log.e("JUSTUS_ANDROID", "Timed out waiting for worklet handoff file")
            }
        }
        poll()
    }

    /** Copies the web build (`assets/web/` in the APK) so the worklet can
     * serve it from the filesystem. */
    private fun copyWebAssets(destDir: File) {
        destDir.deleteRecursively()
        destDir.mkdirs()
        try {
            copyAssetDir({ assets.list(it) }, { assets.open(it) }, "web", destDir)
        } catch (e: Exception) {
            Log.e("JUSTUS_ANDROID", "Failed to copy web assets", e)
        }
    }

    override fun onDestroy() {
        // A recreated activity (e.g. font size) drops the prompt; answer the web side now.
        pendingPrompt?.let { cancel ->
            pendingPrompt = null
            cancel()
        }
        fullscreen.exit()
        videoHost?.close()
        convertHost?.close()
        networkHost?.close()
        super.onDestroy()
        stagingExecutor.shutdown()
        if (current === this) current = null
        mainHandler.removeCallbacksAndMessages(null)
        if (::ipc.isInitialized) ipc.close()
        if (::worklet.isInitialized) worklet.terminate()
    }

    /** vendor.media host handlers: pick/capture natively, return a filesystem
     * path the worklet serves over loopback. */
    private fun registerMediaHostPlugins(registry: HostPluginRegistry) {
        val originals = OriginalPhotos(contentResolver, File(importsDir, OriginalPhotos.DIR))
        videoHost = VideoHost(
            this,
            pageScript = { js -> if (pageLoaded) webView.evaluateJavascript(js, null) },
            beforeOwnScreen = { ownScreenOpen = true },
            sharedInDir = sharedInDir,
            stagePhoto = { uri -> copyUriToCache(uri)?.withCopies()?.toJson() },
            stageOriginal = { uri -> originals.stage(uri, displayNameOf(uri)) },
        ).also { it.register(registry) }
        convertHost = ConvertHost(this).also { it.register(registry) }
        pickLauncher = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            val respond = pendingMedia ?: return@registerForActivityResult
            pendingMedia = null
            if (uri == null) {
                respond(
                    HostPluginRegistry.HostInvokeOutcome.Fail(
                        ErrorCodes.HOST_ERROR,
                        "Media pick cancelled",
                    ),
                )
                return@registerForActivityResult
            }
            stagingExecutor.execute {
                // Answer on the main thread, where the picker callback started.
                val reply = { o: HostPluginRegistry.HostInvokeOutcome -> mainHandler.post { respond(o) } }
                val staged = copyUriToCache(uri)
                if (staged == null) {
                    reply(
                        HostPluginRegistry.HostInvokeOutcome.Fail(
                            ErrorCodes.HOST_ERROR,
                            "Failed to copy picked media",
                        ),
                    )
                } else {
                    reply(HostPluginRegistry.HostInvokeOutcome.Ok(staged.toJson()))
                }
            }
        }
        imageCaptureLauncher = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
            finishCapture(ok)
        }
        videoCaptureLauncher =
            registerForActivityResult(ActivityResultContracts.TakeVideo()) { thumbnail ->
                finishCapture(thumbnail != null)
            }

        registry.register("vendor.media", "media.pick") { args, _, respond ->
            val kind = args?.optString("kind") ?: "image"
            pendingMedia = respond
            val selector =
                if (kind == "video") {
                    ActivityResultContracts.PickVisualMedia.VideoOnly
                } else {
                    ActivityResultContracts.PickVisualMedia.ImageOnly
                }
            mainHandler.post { ownScreenOpen = true; pickLauncher.launch(PickVisualMediaRequest(selector)) }
        }
        registry.register("vendor.media", "media.capture") { args, _, respond ->
            launchCapture(args?.optString("kind") ?: "image", respond, named = false)
        }
        registry.register(
            "justus.media",
            "media.capture",
            HostPluginRegistry.INTERACTIVE_TIMEOUT_MS,
        ) { args, _, respond ->
            launchCapture(args?.optString("kind") ?: "image", respond, named = true)
        }
    }

    /** Opens the camera, writing straight into the imports dir. `named` adds
     * a dated display name (justus.media) so the photo isn't called
     * `capture-<millis>.jpg`. */
    private fun launchCapture(
        kind: String,
        respond: (HostPluginRegistry.HostInvokeOutcome) -> Unit,
        named: Boolean,
    ) {
        pendingMedia = respond
        pendingCaptureName = named
        val ext = if (kind == "video") ".mp4" else ".jpg"
        val file = File(importsDir, "capture-${System.currentTimeMillis()}$ext")
        pendingCaptureFile = file
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        mainHandler.post {
            ownScreenOpen = true
            if (kind == "video") videoCaptureLauncher.launch(uri) else imageCaptureLauncher.launch(uri)
        }
    }

    private fun finishCapture(success: Boolean) {
        val respond = pendingMedia ?: return
        pendingMedia = null
        val file = pendingCaptureFile ?: return
        pendingCaptureFile = null
        if (success && file.exists() && file.length() > 0L) {
            if (!pendingCaptureName) {
                respond(HostPluginRegistry.HostInvokeOutcome.Ok(JSONObject().put("path", file.absolutePath)))
                return
            }
            // justus.media: a dated name, and the copies the album shares
            // (encoding takes a moment, so off the main thread).
            val stamp = java.text.SimpleDateFormat("yyyyMMdd_HHmmss", java.util.Locale.US)
                .format(java.util.Date())
            stagingExecutor.execute {
                val staged = StagedMedia(file.absolutePath, "IMG_$stamp.${file.extension}").withCopies()
                mainHandler.post {
                    if (staged == null) {
                        respond(
                            HostPluginRegistry.HostInvokeOutcome.Fail(
                                ErrorCodes.HOST_ERROR,
                                "Could not prepare the photo",
                            ),
                        )
                    } else {
                        respond(HostPluginRegistry.HostInvokeOutcome.Ok(staged.toJson()))
                    }
                }
            }
        } else {
            respond(
                HostPluginRegistry.HostInvokeOutcome.Fail(
                    ErrorCodes.HOST_ERROR,
                    "Capture cancelled or failed",
                ),
            )
        }
    }

    /** Copies a picker content:// URI into the app cache so the worklet can
     * serve it from the filesystem. */
    private data class StagedMedia(
        val path: String,
        val name: String?,
        val thumb: String? = null,
        val original: String? = null,
        val takenAt: String? = null,
    ) {
        fun toJson(): JSONObject =
            JSONObject().put("path", path).apply {
                if (name != null) put("name", name)
                if (thumb != null) put("thumb", thumb)
                if (original != null) put("original", original)
                if (takenAt != null) put("takenAt", takenAt)
            }
    }

    /** `PickedMedia` with the shared copies (`justus.media`): `path` becomes
     * the display copy and the original is passed along only to be hashed and
     * read for its date. Null when the photo can't be re-encoded; the original
     * is deleted then, so it never reaches the album without its copy. */
    private fun StagedMedia.withCopies(): StagedMedia? {
        val copies = SharedCopies.make(File(path), importsDir)
        if (copies == null) {
            File(path).delete()
            return null
        }
        return copy(
            path = copies.display.absolutePath,
            thumb = copies.thumb.absolutePath,
            original = path,
            takenAt = copies.takenAt,
        )
    }

    private fun copyUriToCache(uri: Uri): StagedMedia? {
        return try {
            // Preserve the real media type from the content MIME subtype instead
            // of forcing .jpg/.mp4 by class: a picked PNG/WebP/HEIC must keep its
            // own extension so the loopback spool serves it with the right content
            // type (#102). The native capture path encodes to JPEG/MP4 explicitly,
            // so only the picker (which copies the original bytes) needs this.
            val ext =
                contentResolver.getType(uri)?.let { mime ->
                    // The MIME comes from the provider, so it is untrusted: keep
                    // only a plain alphanumeric subtype so it can never alter
                    // the destination path.
                    val sub = mime.substringAfter("/", "").lowercase()
                    if (sub.matches(Regex("[a-z0-9]+"))) ".$sub" else null
                } ?: ".bin"
            // A UUID, not a timestamp: a batch stages many files per millisecond.
            val dest = File(importsDir, "media-${UUID.randomUUID()}$ext")
            val copied =
                contentResolver.openInputStream(uri)?.use { input ->
                    dest.outputStream().use { output -> input.copyTo(output) }
                }
            if (copied == null) {
                null
            } else {
                // Thread the picker's original display name through (#99) so the
                // stored photo keeps the user's file name rather than the temp
                // staging name. Some providers omit DISPLAY_NAME — the backend
                // falls back to the basename in that case.
                val name =
                    contentResolver
                        .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                        ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
                StagedMedia(dest.absolutePath, name)
            }
        } catch (e: Exception) {
            Log.e("JUSTUS_ANDROID", "Failed to copy picked media", e)
            null
        }
    }

    private companion object {
        const val K_LOCKED = "app_lock_locked"
        const val K_STOPPED = "app_lock_stopped_at"

        /** Copies shared files. A long video goes on when the activity is recreated, so this outlives it. */
        val shareExecutor: ExecutorService = Executors.newSingleThreadExecutor()

        /** The activity whose page hears of a finished copy. Main thread only. */
        var current: MainActivity? = null
    }
}
