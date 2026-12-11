package com.feycorp.studyfey

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Parcelable
import android.provider.OpenableColumns
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.net.URLDecoder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {

    private data class PendingImport(
        val id: String,
        val name: String,
        val displayName: String,
        val sourceUri: String,
        val mimeType: String,
        val size: Long,
        val storedFileName: String,
        val url: String
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("id", id)
            put("name", name)
            put("displayName", displayName)
            put("uri", sourceUri)
            put("mimeType", mimeType)
            put("size", size)
            put("url", url)
        }
    }

    private data class StagedExport(
        val token: String,
        val fileName: String,
        val mimeType: String,
        val tempFile: File
    )

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var incomingDir: File
    private lateinit var exportStagingDir: File

    private val ioExecutor = Executors.newSingleThreadExecutor()

    private var pendingPermissionRequest: PermissionRequest? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingNativePickerRequestId: String? = null
    private var customVideoView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    @Volatile
    private var isWebReady: Boolean = false

    @Volatile
    private var immersiveModeEnabled: Boolean = true

    private val pendingImports = mutableListOf<PendingImport>()
    private val incomingFileMap = ConcurrentHashMap<String, File>()
    private val stagedExports = ConcurrentHashMap<String, StagedExport>()
    private var activeExportToken: String? = null
    private var pendingNotificationTarget: Pair<String, String>? = null

    private fun grantWebAudioPermission(request: PermissionRequest) {
        runOnUiThread {
            try {
                val audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                if (audioManager != null &&
                    audioManager.mode != AudioManager.MODE_IN_CALL &&
                    audioManager.mode != AudioManager.MODE_IN_COMMUNICATION
                ) {
                    audioManager.mode = AudioManager.MODE_NORMAL
                }
            } catch (_: Exception) {
                // Best-effort AudioManager normalization
            }
            try {
                val audioResources = request.resources
                    .filter { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
                    .toTypedArray()
                if (audioResources.isNotEmpty()) {
                    request.grant(audioResources)
                } else {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                }
            } catch (_: Exception) {
                // Request may have already been canceled by WebView
            }
        }
    }

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        val req = pendingPermissionRequest
        pendingPermissionRequest = null
        val payload = JSONObject().put("granted", isGranted).toString()
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('studyfey-audio-permission', { detail: $payload }));",
                    null
                )
            }
        }
        if (req != null) {
            if (isGranted) {
                if (::webView.isInitialized) {
                    webView.postDelayed({ grantWebAudioPermission(req) }, 120L)
                } else {
                    grantWebAudioPermission(req)
                }
            } else {
                runOnUiThread {
                    try {
                        req.deny()
                    } catch (_: Exception) {
                        // ignore
                    }
                }
            }
        }
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        val payload = JSONObject().put("granted", isGranted).toString()
        runOnUiThread {
            if (!::webView.isInitialized) return@runOnUiThread
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('studyfey-notification-permission', { detail: $payload }));",
                null
            )
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult

        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clipData = data.clipData
        if (clipData != null && clipData.itemCount > 0) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }

        val resolved = if (uris.isNotEmpty()) {
            uris.toTypedArray()
        } else {
            WebChromeClient.FileChooserParams.parseResult(result.resultCode, data)
        }
        callback.onReceiveValue(resolved)
    }

    private val nativeFilePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val requestId = pendingNativePickerRequestId
        pendingNativePickerRequestId = null
        if (requestId == null) return@registerForActivityResult

        val pickedUri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || pickedUri == null) {
            dispatchNativePickerResultToWeb(requestId = requestId, cancelled = true, item = null, error = "")
            return@registerForActivityResult
        }

        ioExecutor.execute {
            try {
                val item = stageUriIntoIncoming(pickedUri, result.data?.type)
                runOnUiThread {
                    dispatchNativePickerResultToWeb(
                        requestId = requestId,
                        cancelled = false,
                        item = item,
                        error = ""
                    )
                }
            } catch (e: Exception) {
                runOnUiThread {
                    dispatchNativePickerResultToWeb(
                        requestId = requestId,
                        cancelled = false,
                        item = null,
                        error = e.message ?: "Could not read selected file."
                    )
                }
            }
        }
    }

    private val createDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val token = activeExportToken
        activeExportToken = null
        val staged = if (token != null) stagedExports.remove(token) else null
        val targetUri = result.data?.data

        if (result.resultCode == Activity.RESULT_OK && targetUri != null && staged != null) {
            ioExecutor.execute {
                var succeeded = false
                var errorMsg = ""
                try {
                    contentResolver.openOutputStream(targetUri, "wt")?.use { outStream ->
                        FileInputStream(staged.tempFile).use { inStream ->
                            inStream.copyTo(outStream, bufferSize = 64 * 1024)
                            outStream.flush()
                        }
                    } ?: throw IllegalStateException("Could not open output stream for destination file.")
                    succeeded = true
                } catch (e: Exception) {
                    errorMsg = e.message ?: "Failed to save file."
                } finally {
                    staged.tempFile.delete()
                }

                runOnUiThread {
                    if (succeeded) {
                        Toast.makeText(
                            this@MainActivity,
                            "Saved ${staged.fileName}",
                            Toast.LENGTH_SHORT
                        ).show()
                    } else {
                        Toast.makeText(
                            this@MainActivity,
                            "Export failed: $errorMsg",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                    dispatchExportResultToWeb(
                        token = staged.token,
                        success = succeeded,
                        cancelled = false,
                        fileName = staged.fileName,
                        error = errorMsg
                    )
                }
            }
        } else {
            staged?.tempFile?.delete()
            if (token != null) {
                dispatchExportResultToWeb(
                    token = token,
                    success = false,
                    cancelled = true,
                    fileName = staged?.fileName ?: "",
                    error = ""
                )
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Enable true edge-to-edge rendering and cutout extension before attaching WebView
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }

        incomingDir = File(cacheDir, "incoming_files").apply { mkdirs() }
        exportStagingDir = File(cacheDir, "export_staging").apply { mkdirs() }

        // Clean up any orphaned temp export files from previous sessions
        exportStagingDir.listFiles()?.forEach { it.delete() }

        val incomingPathHandler = WebViewAssetLoader.PathHandler { path ->
            try {
                val decoded = URLDecoder.decode(path, "UTF-8")
                val candidate = File(incomingDir, decoded).canonicalFile
                val root = incomingDir.canonicalFile
                if (!candidate.path.startsWith(root.path + File.separator) || !candidate.isFile) {
                    return@PathHandler null
                }
                val mimeType = guessMimeTypeFromName(candidate.name)
                val headers = mapOf(
                    "Access-Control-Allow-Origin" to "https://appassets.androidplatform.net",
                    "Cache-Control" to "no-store"
                )
                WebResourceResponse(
                    mimeType,
                    null,
                    200,
                    "OK",
                    headers,
                    FileInputStream(candidate)
                )
            } catch (_: Exception) {
                null
            }
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this@MainActivity))
            .addPathHandler("/incoming/", incomingPathHandler)
            .build()

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#09090b"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                mediaPlaybackRequiresUserGesture = false
                loadWithOverviewMode = true
                useWideViewPort = true
                displayZoomControls = false
                builtInZoomControls = false
                setSupportZoom(false)
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                // Assets are bundled locally in the APK; disable HTTP cache so APK updates never serve stale JS
                cacheMode = WebSettings.LOAD_NO_CACHE
                // Remove "; wv)" token so embedded video players (YouTube/Vimeo) and modern sites load reliably
                if (!userAgentString.isNullOrBlank()) {
                    userAgentString = userAgentString.replace("; wv)", ")")
                }
            }

            // Enable first- and third-party cookies for embedded web pages and video players
            val cookieManager = CookieManager.getInstance()
            cookieManager.setAcceptCookie(true)
            cookieManager.setAcceptThirdPartyCookies(this, true)

            // If APK versionCode or install update timestamp changed, wipe stale WebView disk cache
            // (preserves IndexedDB & localStorage completely so all user notes & cards stay intact)
            clearStaleWebViewCacheOnAppUpdate(this)

            addJavascriptInterface(StudyFeyAndroidBridge(), "StudyFeyAndroid")

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url ?: return false
                    val scheme = uri.scheme?.lowercase() ?: return false
                    val host = uri.host?.lowercase() ?: ""
                    if (host == "appassets.androidplatform.net") {
                        return false
                    }
                    // Allow sub-frame (iframe) web & video embeds to load inline inside the WebView,
                    // except restricted SSO/auth redirects (e.g. login.microsoftonline.com, schoology.com)
                    // which block framing with ERR_BLOCKED_BY_RESPONSE
                    if (!request.isForMainFrame) {
                        if ((scheme == "http" || scheme == "https") && isRestrictedEmbedAuthHost(host, uri.path)) {
                            notifyWebIframeBlocked(uri.toString(), "AUTH_REDIRECT_BLOCKED")
                            return true
                        }
                        return false
                    }
                    // Route top-level external http(s) links to the system browser
                    if (scheme == "http" || scheme == "https") {
                        return launchExternalBrowser(uri)
                    }
                    return false
                }

                override fun onReceivedError(
                    view: WebView,
                    request: WebResourceRequest,
                    error: WebResourceError
                ) {
                    super.onReceivedError(view, request, error)
                    if (!request.isForMainFrame) {
                        val urlStr = request.url?.toString() ?: return
                        val desc = error.description?.toString()?.takeIf { it.isNotBlank() }
                            ?: "ERR_BLOCKED_BY_RESPONSE"
                        notifyWebIframeBlocked(urlStr, desc)
                    }
                }

                override fun onReceivedHttpError(
                    view: WebView,
                    request: WebResourceRequest,
                    errorResponse: WebResourceResponse
                ) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    if (!request.isForMainFrame) {
                        val urlStr = request.url?.toString() ?: return
                        val headers = errorResponse.responseHeaders ?: emptyMap()
                        val hasFrameBlockHeader = headers.entries.any { (k, v) ->
                            val key = k.lowercase()
                            val value = v.lowercase()
                            (key == "x-frame-options" && (value.contains("deny") || value.contains("sameorigin"))) ||
                                (key == "content-security-policy" && value.contains("frame-ancestors"))
                        }
                        if (hasFrameBlockHeader || errorResponse.statusCode in listOf(401, 403, 451)) {
                            notifyWebIframeBlocked(urlStr, "ERR_BLOCKED_BY_RESPONSE")
                        }
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                    if (view == null) {
                        callback?.onCustomViewHidden()
                        return
                    }
                    if (customVideoView != null) {
                        callback?.onCustomViewHidden()
                        return
                    }
                    customVideoView = view
                    customViewCallback = callback
                    rootContainer.addView(
                        view,
                        FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    )
                    webView.visibility = View.GONE
                    applyImmersiveMode(true)
                }

                override fun onHideCustomView() {
                    hideCustomVideoView()
                }
                override fun onPermissionRequest(request: PermissionRequest) {
                    val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (!wantsAudio) {
                        runOnUiThread {
                            try {
                                request.deny()
                            } catch (_: Exception) {
                                // ignore
                            }
                        }
                        return
                    }
                    val hasAudioPermission = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED

                    if (hasAudioPermission) {
                        grantWebAudioPermission(request)
                    } else {
                        runOnUiThread {
                            try {
                                pendingPermissionRequest?.deny()
                            } catch (_: Exception) {
                                // ignore
                            }
                            pendingPermissionRequest = request
                            audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    }
                }

                override fun onPermissionRequestCanceled(request: PermissionRequest?) {
                    if (request != null && pendingPermissionRequest === request) {
                        pendingPermissionRequest = null
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback

                    val allowMultiple =
                        fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                    val acceptCsv = fileChooserParams?.acceptTypes?.joinToString(",") ?: ""
                    val openIntent = buildOpenDocumentIntent(acceptCsv, allowMultiple)

                    return try {
                        fileChooserLauncher.launch(openIntent)
                        true
                    } catch (_: Exception) {
                        try {
                            val fallbackIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = "*/*"
                                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                            }
                            fileChooserLauncher.launch(Intent.createChooser(fallbackIntent, "Select file"))
                            true
                        } catch (_: Exception) {
                            this@MainActivity.filePathCallback?.onReceiveValue(null)
                            this@MainActivity.filePathCallback = null
                            false
                        }
                    }
                }
            }

            loadUrl("https://appassets.androidplatform.net/assets/dist/index.html")
        }

        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#09090b"))
            addView(webView)
        }
        setContentView(rootContainer)
        applyImmersiveMode(immersiveModeEnabled)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customVideoView != null) {
                    hideCustomVideoView()
                    return
                }
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        // Handle cold-launch "Open with StudyFey" or "Share to StudyFey" intent
        handleIncomingIntent(intent)
    }

    private fun hideCustomVideoView() {
        val view = customVideoView ?: return
        rootContainer.removeView(view)
        customVideoView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        webView.visibility = View.VISIBLE
        applyImmersiveMode(immersiveModeEnabled)
    }

    private fun launchExternalBrowser(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase()
        if (scheme != "http" && scheme != "https") return false
        if (uri.host.isNullOrBlank()) return false
        return try {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun isRestrictedEmbedAuthHost(rawHost: String, rawPath: String?): Boolean {
        val host = rawHost.removePrefix("www.").lowercase()
        if (host.isEmpty()) return false
        val authPrefixes = listOf(
            "login.", "signin.", "auth.", "sso.", "idp.", "oauth.", "accounts.", "adfs.", "sts."
        )
        if (authPrefixes.any { host.startsWith(it) }) return true
        val blockedRoots = listOf(
            "microsoftonline.com",
            "login.live.com",
            "schoology.com",
            "okta.com",
            "auth0.com",
            "onelogin.com",
            "duosecurity.com",
            "instructure.com",
            "blackboard.com",
            "clever.com",
            "classlink.com"
        )
        if (blockedRoots.any { host == it || host.endsWith(".$it") }) return true
        val lowerPath = rawPath?.lowercase() ?: ""
        if (lowerPath.startsWith("/login") ||
            lowerPath.startsWith("/signin") ||
            lowerPath.startsWith("/oauth") ||
            lowerPath.startsWith("/saml") ||
            lowerPath.startsWith("/adfs")
        ) {
            return true
        }
        return false
    }

    private fun notifyWebIframeBlocked(url: String, reason: String) {
        val payload = JSONObject()
            .put("url", url)
            .put("reason", reason)
            .toString()
        runOnUiThread {
            if (!::webView.isInitialized) return@runOnUiThread
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('studyfey-iframe-blocked', { detail: $payload }));",
                null
            )
        }
    }

    private fun applyImmersiveMode(enabled: Boolean) {
        immersiveModeEnabled = enabled
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (enabled) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && immersiveModeEnabled) {
            applyImmersiveMode(true)
        }
    }

    private fun clearStaleWebViewCacheOnAppUpdate(targetWebView: WebView) {
        try {
            val prefs = getSharedPreferences("studyfey_boot_prefs", Context.MODE_PRIVATE)
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            val currentVersionCode = BuildConfig.VERSION_CODE
            val currentUpdateTime = pkgInfo.lastUpdateTime
            val savedVersionCode = prefs.getInt("last_version_code", -1)
            val savedUpdateTime = prefs.getLong("last_update_time", -1L)

            if (savedVersionCode != currentVersionCode || savedUpdateTime != currentUpdateTime) {
                targetWebView.clearCache(true)
                prefs.edit()
                    .putInt("last_version_code", currentVersionCode)
                    .putLong("last_update_time", currentUpdateTime)
                    .apply()
            }
        } catch (_: Exception) {
            // Safe fallback: never block startup
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return

        // Handle tap on an FSRS flashcard review notification
        val notifDeckId = intent.getStringExtra(FsrsReminderReceiver.EXTRA_DECK_ID)
        val notifCardId = intent.getStringExtra(FsrsReminderReceiver.EXTRA_CARD_ID)
        if (!notifDeckId.isNullOrBlank()) {
            intent.removeExtra(FsrsReminderReceiver.EXTRA_DECK_ID)
            intent.removeExtra(FsrsReminderReceiver.EXTRA_CARD_ID)
            enqueueOrDispatchNotificationTarget(notifDeckId, notifCardId.orEmpty())
            return
        }

        val action = intent.action ?: return

        when (action) {
            Intent.ACTION_VIEW -> {
                val uri = intent.data
                    ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
                    ?: return
                ingestIncomingUri(uri, intent.type)
            }

            Intent.ACTION_SEND -> {
                val streamUri = getParcelableExtraCompat(intent, Intent.EXTRA_STREAM, Uri::class.java)
                    ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
                if (streamUri != null) {
                    ingestIncomingUri(streamUri, intent.type)
                } else {
                    val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
                    if (!sharedText.isNullOrBlank()) {
                        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
                        ingestIncomingSharedText(sharedText, subject)
                    }
                }
            }

            Intent.ACTION_SEND_MULTIPLE -> {
                val uris = getParcelableArrayListExtraCompat(intent, Intent.EXTRA_STREAM, Uri::class.java)
                if (!uris.isNullOrEmpty()) {
                    uris.forEach { uri ->
                        ingestIncomingUri(uri, intent.type)
                    }
                } else {
                    val clip = intent.clipData
                    if (clip != null) {
                        for (i in 0 until clip.itemCount) {
                            clip.getItemAt(i)?.uri?.let { ingestIncomingUri(it, intent.type) }
                        }
                    }
                }
            }
        }
    }

    private fun enqueueOrDispatchNotificationTarget(deckId: String, cardId: String) {
        if (isWebReady && ::webView.isInitialized) {
            val payload = JSONObject()
                .put("deckId", deckId)
                .put("cardId", cardId)
                .toString()
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('studyfey-open-flashcard', { detail: $payload }));",
                    null
                )
            }
        } else {
            pendingNotificationTarget = Pair(deckId, cardId)
        }
    }

    private fun buildOpenDocumentIntent(acceptCsv: String, allowMultiple: Boolean): Intent {
        val tokens = acceptCsv
            .split(",")
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }

        val mimeTypes = linkedSetOf<String>()
        for (token in tokens) {
            when {
                token == ".pdf" || token == "application/pdf" -> {
                    mimeTypes.add("application/pdf")
                }
                token == ".epub" || token == "application/epub+zip" || token == "application/epub" -> {
                    mimeTypes.add("application/epub+zip")
                    mimeTypes.add("application/epub")
                    mimeTypes.add("application/octet-stream")
                }
                token == ".txt" || token == "text/plain" -> {
                    mimeTypes.add("text/plain")
                }
                token == ".md" || token == ".markdown" || token == "text/markdown" || token == "text/x-markdown" -> {
                    mimeTypes.add("text/markdown")
                    mimeTypes.add("text/x-markdown")
                    mimeTypes.add("text/plain")
                    mimeTypes.add("application/octet-stream")
                }
                token == ".docx" || token == "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> {
                    mimeTypes.add("application/vnd.openxmlformats-officedocument.wordprocessingml.document")
                    mimeTypes.add("application/octet-stream")
                }
                token == ".pptx" || token == "application/vnd.openxmlformats-officedocument.presentationml.presentation" -> {
                    mimeTypes.add("application/vnd.openxmlformats-officedocument.presentationml.presentation")
                    mimeTypes.add("application/octet-stream")
                }
                token == ".xlsx" || token == ".xls" || token == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" || token == "application/vnd.ms-excel" -> {
                    mimeTypes.add("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                    mimeTypes.add("application/vnd.ms-excel")
                    mimeTypes.add("application/octet-stream")
                }
                token == ".apkg" || token == ".colpkg" || token == "application/apkg" || token == "application/zip" || token == "application/x-anki-package" -> {
                    mimeTypes.add("application/apkg")
                    mimeTypes.add("application/x-anki-package")
                    mimeTypes.add("application/zip")
                    mimeTypes.add("application/octet-stream")
                    mimeTypes.add("application/x-zip-compressed")
                }
                token == ".tsv" || token == "text/tab-separated-values" -> {
                    mimeTypes.add("text/tab-separated-values")
                    mimeTypes.add("text/plain")
                    mimeTypes.add("application/octet-stream")
                }
                token == ".csv" || token == "text/csv" || token == "text/comma-separated-values" || token == "application/csv" -> {
                    mimeTypes.add("text/csv")
                    mimeTypes.add("text/comma-separated-values")
                    mimeTypes.add("application/csv")
                    mimeTypes.add("text/plain")
                    mimeTypes.add("application/octet-stream")
                }
                token == ".fey" || token == ".json" || token == "application/json" -> {
                    mimeTypes.add("application/json")
                    mimeTypes.add("application/octet-stream")
                    mimeTypes.add("text/plain")
                }
                token == "image/*" -> {
                    mimeTypes.add("image/*")
                }
                token == ".png" || token == "image/png" -> {
                    mimeTypes.add("image/png")
                }
                token == ".jpg" || token == ".jpeg" || token == "image/jpeg" -> {
                    mimeTypes.add("image/jpeg")
                }
                token == ".webp" || token == "image/webp" -> {
                    mimeTypes.add("image/webp")
                }
                token == ".gif" || token == "image/gif" -> {
                    mimeTypes.add("image/gif")
                }
                token == ".svg" || token == "image/svg+xml" -> {
                    mimeTypes.add("image/svg+xml")
                }
                token == "audio/*" -> {
                    mimeTypes.add("audio/*")
                }
                token == ".mp3" || token == "audio/mpeg" || token == "audio/mp3" -> {
                    mimeTypes.add("audio/mpeg")
                }
                token == ".wav" || token == "audio/wav" || token == "audio/x-wav" -> {
                    mimeTypes.add("audio/wav")
                }
                token == ".m4a" || token == ".aac" || token == "audio/mp4" || token == "audio/aac" -> {
                    mimeTypes.add("audio/mp4")
                    mimeTypes.add("audio/aac")
                }
                token == ".ogg" || token == ".opus" || token == "audio/ogg" -> {
                    mimeTypes.add("audio/ogg")
                }
                token == ".mp4" || token == "video/mp4" -> {
                    mimeTypes.add("video/mp4")
                }
                token == ".webm" || token == "video/webm" || token == "audio/webm" -> {
                    mimeTypes.add("video/webm")
                    mimeTypes.add("audio/webm")
                }
                token.contains("/") && token != "*/*" -> {
                    mimeTypes.add(token)
                }
            }
        }

        return Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            if (mimeTypes.isNotEmpty()) {
                putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
            }
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    private fun stageUriIntoIncoming(uri: Uri, fallbackMime: String?): PendingImport {
        val queriedDisplayName = queryDisplayName(uri)
        val rawDisplayName = queriedDisplayName
            ?: uri.lastPathSegment?.substringAfterLast('/')
            ?: "imported_file"
        val resolvedMime = contentResolver.getType(uri)
            ?: fallbackMime
            ?: guessMimeTypeFromName(rawDisplayName)

        val id = UUID.randomUUID().toString().replace("-", "").take(12)
        val tempFile = File(incomingDir, "${id}_incoming.tmp")

        val inputStream = try {
            contentResolver.openInputStream(uri)
        } catch (_: Exception) {
            null
        } ?: if (uri.scheme == "file" && !uri.path.isNullOrBlank()) {
            FileInputStream(File(uri.path!!))
        } else {
            null
        }

        inputStream?.use { input ->
            FileOutputStream(tempFile).use { output ->
                input.copyTo(output, bufferSize = 64 * 1024)
            }
        } ?: throw IllegalStateException("Unable to open input stream for selected file.")

        // Detect actual format via magic bytes / ZIP structure when URI has no extension (e.g. Samsung My Files)
        val sniffedExt = sniffExtensionFromMagicBytes(tempFile)
        val finalDisplayName = if (sniffedExt != null && !hasRecognizedStudyExtension(rawDisplayName)) {
            val base = rawDisplayName.trim().ifEmpty { "imported_file" }
            val withoutGenericExt = if (base.endsWith(".bin", ignoreCase = true) || base.endsWith(".zip", ignoreCase = true)) {
                base.substringBeforeLast('.')
            } else {
                base
            }
            "$withoutGenericExt$sniffedExt"
        } else {
            ensureFileExtension(rawDisplayName, resolvedMime)
        }
        val finalMimeType = if (sniffedExt != null) {
            guessMimeTypeFromName("file$sniffedExt")
        } else {
            resolvedMime
        }

        val sanitizedLeaf = finalDisplayName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val storedFileName = "${id}_${sanitizedLeaf}"
        val destFile = File(incomingDir, storedFileName)
        if (!tempFile.renameTo(destFile)) {
            tempFile.copyTo(destFile, overwrite = true)
            tempFile.delete()
        }

        val url = "https://appassets.androidplatform.net/incoming/${Uri.encode(storedFileName)}"
        val item = PendingImport(
            id = id,
            name = finalDisplayName,
            displayName = rawDisplayName,
            sourceUri = uri.toString(),
            mimeType = finalMimeType,
            size = destFile.length(),
            storedFileName = storedFileName,
            url = url
        )
        incomingFileMap[id] = destFile
        return item
    }

    private fun hasRecognizedStudyExtension(name: String): Boolean {
        val ext = name.substringAfterLast('.', "").lowercase()
        return ext in setOf(
            "apkg", "colpkg", "fey", "pdf", "epub", "docx", "pptx", "xlsx", "xls",
            "csv", "tsv", "md", "markdown", "txt", "json", "html", "htm",
            "png", "jpg", "jpeg", "webp", "gif", "mp3", "m4a", "wav", "ogg", "aac"
        )
    }

    private fun sniffExtensionFromMagicBytes(file: File): String? {
        return try {
            val header = ByteArray(16)
            val read = FileInputStream(file).use { it.read(header) }
            if (read < 4) return null

            // %PDF
            if (header[0] == 0x25.toByte() &&
                header[1] == 0x50.toByte() &&
                header[2] == 0x44.toByte() &&
                header[3] == 0x46.toByte()
            ) {
                return ".pdf"
            }

            // PNG
            if (read >= 8 &&
                header[0] == 0x89.toByte() &&
                header[1] == 0x50.toByte() &&
                header[2] == 0x4E.toByte() &&
                header[3] == 0x47.toByte()
            ) {
                return ".png"
            }

            // JPEG
            if (header[0] == 0xFF.toByte() &&
                header[1] == 0xD8.toByte() &&
                header[2] == 0xFF.toByte()
            ) {
                return ".jpg"
            }

            // PK\x03\x04 (ZIP-based: .apkg, .epub, .docx, .pptx, .xlsx)
            if (header[0] == 0x50.toByte() &&
                header[1] == 0x4B.toByte() &&
                (header[2] == 0x03.toByte() || header[2] == 0x05.toByte() || header[2] == 0x07.toByte())
            ) {
                return sniffZipBasedStudyExtension(file)
            }

            null
        } catch (_: Exception) {
            null
        }
    }

    private fun sniffZipBasedStudyExtension(file: File): String? {
        return try {
            java.util.zip.ZipFile(file).use { zip ->
                var hasContentTypes = false
                var hasWord = false
                var hasPpt = false
                var hasXl = false
                var hasAnki = false
                var isEpub = false

                val mimetypeEntry = zip.getEntry("mimetype")
                if (mimetypeEntry != null) {
                    val mimeText = zip.getInputStream(mimetypeEntry).bufferedReader().use { it.readText().trim() }
                    if (mimeText.equals("application/epub+zip", ignoreCase = true)) {
                        isEpub = true
                    }
                }
                if (isEpub) return ".epub"

                val entries = zip.entries()
                while (entries.hasMoreElements()) {
                    val entryName = entries.nextElement().name.lowercase()
                    if (entryName == "collection.anki2" ||
                        entryName == "collection.anki21" ||
                        entryName == "collection.anki21b" ||
                        entryName.endsWith("/collection.anki2") ||
                        entryName.endsWith("/collection.anki21")
                    ) {
                        hasAnki = true
                        break
                    }
                    if (entryName == "[content_types].xml") hasContentTypes = true
                    if (entryName.startsWith("word/")) hasWord = true
                    if (entryName.startsWith("ppt/")) hasPpt = true
                    if (entryName.startsWith("xl/")) hasXl = true
                    if (entryName == "meta-inf/container.xml") isEpub = true
                }

                when {
                    hasAnki -> ".apkg"
                    hasContentTypes && hasWord -> ".docx"
                    hasContentTypes && hasPpt -> ".pptx"
                    hasContentTypes && hasXl -> ".xlsx"
                    isEpub -> ".epub"
                    else -> null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun ingestIncomingUri(uri: Uri, fallbackMime: String?) {
        ioExecutor.execute {
            try {
                val item = stageUriIntoIncoming(uri, fallbackMime)
                enqueueOrDispatchImport(item)
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(
                        this@MainActivity,
                        "Could not open file in StudyFey: ${e.message}",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    private fun ingestIncomingSharedText(text: String, subject: String?) {
        ioExecutor.execute {
            try {
                val base = (subject?.takeIf { it.isNotBlank() } ?: "Shared Note")
                    .replace(Regex("[\\\\/:*?\"<>|]"), "_")
                    .trim()
                val finalDisplayName = if (base.endsWith(".txt", ignoreCase = true) || base.endsWith(".md", ignoreCase = true)) {
                    base
                } else {
                    "$base.txt"
                }
                val id = UUID.randomUUID().toString().replace("-", "").take(12)
                val sanitizedLeaf = finalDisplayName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                val storedFileName = "${id}_${sanitizedLeaf}"
                val destFile = File(incomingDir, storedFileName)
                destFile.writeText(text, Charsets.UTF_8)

                val url = "https://appassets.androidplatform.net/incoming/${Uri.encode(storedFileName)}"
                val item = PendingImport(
                    id = id,
                    name = finalDisplayName,
                    displayName = finalDisplayName,
                    sourceUri = "",
                    mimeType = "text/plain",
                    size = destFile.length(),
                    storedFileName = storedFileName,
                    url = url
                )

                incomingFileMap[id] = destFile
                enqueueOrDispatchImport(item)
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun enqueueOrDispatchImport(item: PendingImport) {
        if (isWebReady) {
            runOnUiThread {
                val payload = item.toJson().toString()
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('studyfey-open-file', { detail: $payload }));",
                    null
                )
            }
        } else {
            synchronized(pendingImports) {
                pendingImports.add(item)
            }
        }
    }

    private fun dispatchExportResultToWeb(
        token: String,
        success: Boolean,
        cancelled: Boolean,
        fileName: String,
        error: String
    ) {
        val payload = JSONObject().apply {
            put("token", token)
            put("success", success)
            put("cancelled", cancelled)
            put("fileName", fileName)
            put("error", error)
        }.toString()
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('studyfey-export-complete', { detail: $payload }));",
            null
        )
    }

    private fun dispatchNativePickerResultToWeb(
        requestId: String,
        cancelled: Boolean,
        item: PendingImport?,
        error: String
    ) {
        val payload = JSONObject().apply {
            put("requestId", requestId)
            put("cancelled", cancelled)
            put("error", error)
            if (item != null) {
                put("file", item.toJson())
            }
        }.toString()
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('studyfey-file-picked', { detail: $payload }));",
            null
        )
    }

    private fun queryDisplayName(uri: Uri): String? {
        if (uri.scheme == "content") {
            try {
                contentResolver.query(
                    uri,
                    arrayOf(OpenableColumns.DISPLAY_NAME),
                    null,
                    null,
                    null
                )?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) {
                            val name = cursor.getString(idx)
                            if (!name.isNullOrBlank()) return name
                        }
                    }
                }
            } catch (_: Exception) {
                // Fallback below
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/')
    }

    private fun ensureFileExtension(name: String, mimeType: String): String {
        val cleanName = name.trim().ifEmpty { "imported_file" }
        val dotIndex = cleanName.lastIndexOf('.')
        if (dotIndex > 0 && dotIndex < cleanName.length - 1) {
            return cleanName
        }
        val cleanMime = mimeType.substringBefore(';').trim().lowercase()
        val ext = when (cleanMime) {
            "application/pdf" -> ".pdf"
            "application/epub+zip", "application/epub" -> ".epub"
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> ".docx"
            "application/vnd.openxmlformats-officedocument.presentationml.presentation" -> ".pptx"
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" -> ".xlsx"
            "application/vnd.ms-excel" -> ".xls"
            "application/apkg", "application/x-anki-package" -> ".apkg"
            "text/markdown", "text/x-markdown" -> ".md"
            "text/plain" -> ".txt"
            "text/html" -> ".html"
            "application/json" -> ".json"
            "text/csv", "text/comma-separated-values", "application/csv" -> ".csv"
            "text/tab-separated-values" -> ".tsv"
            "image/png" -> ".png"
            "image/jpeg" -> ".jpg"
            "image/webp" -> ".webp"
            "image/gif" -> ".gif"
            "image/svg+xml" -> ".svg"
            "audio/mpeg", "audio/mp3" -> ".mp3"
            "audio/wav", "audio/x-wav" -> ".wav"
            "audio/mp4", "audio/x-m4a" -> ".m4a"
            "audio/aac" -> ".aac"
            "audio/ogg" -> ".ogg"
            "audio/webm" -> ".webm"
            "video/mp4" -> ".mp4"
            "video/webm" -> ".webm"
            else -> ""
        }
        return "$cleanName$ext"
    }

    private fun guessMimeTypeFromName(name: String): String {
        return when (name.substringAfterLast('.', "").lowercase()) {
            "pdf" -> "application/pdf"
            "epub" -> "application/epub+zip"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            "xls" -> "application/vnd.ms-excel"
            "apkg", "colpkg" -> "application/apkg"
            "csv" -> "text/csv"
            "tsv" -> "text/tab-separated-values"
            "md", "markdown" -> "text/markdown"
            "txt" -> "text/plain"
            "html", "htm" -> "text/html"
            "json" -> "application/json"
            "fey" -> "application/octet-stream"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "svg" -> "image/svg+xml"
            "mp3" -> "audio/mpeg"
            "wav" -> "audio/wav"
            "m4a" -> "audio/mp4"
            "aac" -> "audio/aac"
            "ogg", "opus" -> "audio/ogg"
            "mp4", "m4v" -> "video/mp4"
            "webm" -> "video/webm"
            else -> "application/octet-stream"
        }
    }

    private fun normalizeExportMimeType(fileName: String, rawMime: String?): String {
        val ext = fileName.substringAfterLast('.', "").lowercase()
        // Use application/octet-stream for .fey and .apkg/.colpkg so Android's Save-As dialog
        // preserves the exact file extension instead of appending .zip
        if (ext == "fey" || ext == "apkg" || ext == "colpkg") return "application/octet-stream"
        val cleaned = rawMime?.substringBefore(';')?.trim()?.lowercase().orEmpty()
        if (cleaned.isNotEmpty() && cleaned != "*/*") {
            return cleaned
        }
        return guessMimeTypeFromName(fileName)
    }

    private fun <T : Parcelable> getParcelableExtraCompat(intent: Intent, key: String, clazz: Class<T>): T? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(key, clazz)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(key)
        }
    }

    private fun <T : Parcelable> getParcelableArrayListExtraCompat(
        intent: Intent,
        key: String,
        clazz: Class<T>
    ): ArrayList<T>? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayListExtra(key, clazz)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableArrayListExtra(key)
        }
    }

    inner class StudyFeyAndroidBridge {

        @JavascriptInterface
        fun isAvailable(): Boolean = true

        @JavascriptInterface
        fun isImmersiveFullscreen(): Boolean = immersiveModeEnabled

        @JavascriptInterface
        fun setImmersiveFullscreen(enabled: Boolean): Boolean {
            immersiveModeEnabled = enabled
            runOnUiThread {
                applyImmersiveMode(enabled)
            }
            return enabled
        }

        @JavascriptInterface
        fun notifyWebReady() {
            isWebReady = true
            val queued: List<PendingImport>
            synchronized(pendingImports) {
                queued = pendingImports.toList()
                pendingImports.clear()
            }
            val queuedNotif = pendingNotificationTarget
            pendingNotificationTarget = null

            if (queued.isNotEmpty() || queuedNotif != null) {
                runOnUiThread {
                    queued.forEach { item ->
                        val payload = item.toJson().toString()
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('studyfey-open-file', { detail: $payload }));",
                            null
                        )
                    }
                    if (queuedNotif != null) {
                        val payload = JSONObject()
                            .put("deckId", queuedNotif.first)
                            .put("cardId", queuedNotif.second)
                            .toString()
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('studyfey-open-flashcard', { detail: $payload }));",
                            null
                        )
                    }
                }
            }
        }

        @JavascriptInterface
        fun consumePendingImports(): String {
            val arr = JSONArray()
            synchronized(pendingImports) {
                pendingImports.forEach { arr.put(it.toJson()) }
                pendingImports.clear()
            }
            isWebReady = true
            return arr.toString()
        }

        @JavascriptInterface
        fun cleanupIncomingFile(id: String) {
            val file = incomingFileMap.remove(id)
            file?.delete()
        }

        @JavascriptInterface
        fun openFilePicker(requestId: String, acceptCsv: String): Boolean {
            runOnUiThread {
                pendingNativePickerRequestId = requestId
                val openIntent = buildOpenDocumentIntent(acceptCsv, allowMultiple = false)
                try {
                    nativeFilePickerLauncher.launch(openIntent)
                } catch (_: Exception) {
                    try {
                        val fallbackIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                        nativeFilePickerLauncher.launch(Intent.createChooser(fallbackIntent, "Select file"))
                    } catch (e: Exception) {
                        pendingNativePickerRequestId = null
                        dispatchNativePickerResultToWeb(
                            requestId = requestId,
                            cancelled = false,
                            item = null,
                            error = e.message ?: "Unable to open Android file picker."
                        )
                    }
                }
            }
            return true
        }

        @JavascriptInterface
        fun startExport(fileName: String, mimeType: String): String {
            val token = UUID.randomUUID().toString().replace("-", "").take(12)
            val safeName = fileName.trim().ifEmpty { "studyfey_export.txt" }
            val normalizedMime = normalizeExportMimeType(safeName, mimeType)
            val tempFile = File(exportStagingDir, "export_${token}.tmp")
            if (tempFile.exists()) tempFile.delete()
            tempFile.createNewFile()
            stagedExports[token] = StagedExport(
                token = token,
                fileName = safeName,
                mimeType = normalizedMime,
                tempFile = tempFile
            )
            return token
        }

        @JavascriptInterface
        fun appendExportChunk(token: String, base64Chunk: String): Boolean {
            val staged = stagedExports[token] ?: return false
            return try {
                val bytes = Base64.decode(base64Chunk, Base64.DEFAULT)
                FileOutputStream(staged.tempFile, true).use { out ->
                    out.write(bytes)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun finishExport(token: String): Boolean {
            val staged = stagedExports[token] ?: return false
            runOnUiThread {
                activeExportToken = token
                val createIntent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = staged.mimeType
                    putExtra(Intent.EXTRA_TITLE, staged.fileName)
                }
                try {
                    createDocumentLauncher.launch(createIntent)
                } catch (e: Exception) {
                    activeExportToken = null
                    stagedExports.remove(token)?.tempFile?.delete()
                    dispatchExportResultToWeb(
                        token = token,
                        success = false,
                        cancelled = false,
                        fileName = staged.fileName,
                        error = e.message ?: "Unable to open Save dialog."
                    )
                }
            }
            return true
        }

        @JavascriptInterface
        fun cancelExport(token: String) {
            stagedExports.remove(token)?.tempFile?.delete()
        }

        private fun resolveBackupDir(): File {
            val base = getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS) ?: filesDir
            return File(base, "StudyFey_Backups").apply { mkdirs() }
        }

        private fun sanitizeBackupFileName(raw: String): String {
            val cleaned = raw.trim().replace(Regex("[^A-Za-z0-9._-]"), "_")
            if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") {
                return "studyfey-backup-${System.currentTimeMillis()}.json"
            }
            return if (cleaned.endsWith(".json", ignoreCase = true)) cleaned else "$cleaned.json"
        }

        @JavascriptInterface
        fun writeAutoBackupFile(fileName: String, contentUtf8: String, maxKeep: Int): String {
            return try {
                val dir = resolveBackupDir()
                val safeName = sanitizeBackupFileName(fileName)
                val target = File(dir, safeName).canonicalFile
                val root = dir.canonicalFile
                if (!target.path.startsWith(root.path + File.separator)) {
                    return JSONObject().put("ok", false).put("error", "Invalid backup path").toString()
                }
                val bytes = contentUtf8.toByteArray(Charsets.UTF_8)
                FileOutputStream(target, false).use { out ->
                    out.write(bytes)
                    out.flush()
                }

                val keepCount = maxKeep.coerceIn(1, 20)
                val existing = dir.listFiles { f ->
                    f.isFile && f.name.endsWith(".json", ignoreCase = true)
                }?.sortedByDescending { it.lastModified() } ?: emptyList()

                if (existing.size > keepCount) {
                    existing.drop(keepCount).forEach { old ->
                        try {
                            old.delete()
                        } catch (_: Exception) {
                            // ignore rotation error
                        }
                    }
                }

                val kept = dir.listFiles { f ->
                    f.isFile && f.name.endsWith(".json", ignoreCase = true)
                }?.sortedByDescending { it.lastModified() } ?: emptyList()

                val filesJson = JSONArray()
                kept.forEach { f ->
                    filesJson.put(
                        JSONObject()
                            .put("fileName", f.name)
                            .put("sizeBytes", f.length())
                            .put("timestamp", f.lastModified())
                    )
                }

                JSONObject()
                    .put("ok", true)
                    .put("fileName", safeName)
                    .put("sizeBytes", bytes.size)
                    .put("location", "Documents/StudyFey_Backups/$safeName")
                    .put("files", filesJson)
                    .toString()
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("error", e.message ?: "Failed to write local backup")
                    .toString()
            }
        }

        @JavascriptInterface
        fun listAutoBackupFiles(): String {
            return try {
                val dir = resolveBackupDir()
                val files = dir.listFiles { f ->
                    f.isFile && f.name.endsWith(".json", ignoreCase = true)
                }?.sortedByDescending { it.lastModified() } ?: emptyList()
                val arr = JSONArray()
                files.forEach { f ->
                    arr.put(
                        JSONObject()
                            .put("fileName", f.name)
                            .put("sizeBytes", f.length())
                            .put("timestamp", f.lastModified())
                    )
                }
                arr.toString()
            } catch (_: Exception) {
                "[]"
            }
        }

        @JavascriptInterface
        fun readAutoBackupFile(fileName: String): String {
            return try {
                val dir = resolveBackupDir()
                val safeName = sanitizeBackupFileName(fileName)
                val target = File(dir, safeName).canonicalFile
                val root = dir.canonicalFile
                if (!target.path.startsWith(root.path + File.separator) || !target.isFile) {
                    return ""
                }
                target.readText(Charsets.UTF_8)
            } catch (_: Exception) {
                ""
            }
        }

        private fun isRestrictedAddress(addr: InetAddress): Boolean {
            if (addr.isAnyLocalAddress ||
                addr.isLoopbackAddress ||
                addr.isLinkLocalAddress ||
                addr.isSiteLocalAddress ||
                addr.isMulticastAddress
            ) {
                return true
            }
            val bytes = addr.address
            if (bytes.size == 4) {
                val b0 = bytes[0].toInt() and 0xFF
                val b1 = bytes[1].toInt() and 0xFF
                // Block 0.0.0.0/8, 100.64.0.0/10 (CGNAT), 169.254.0.0/16, 127.0.0.0/8
                if (b0 == 0 || b0 == 127) return true
                if (b0 == 100 && (b1 in 64..127)) return true
                if (b0 == 169 && b1 == 254) return true
            } else if (bytes.size == 16) {
                val b0 = bytes[0].toInt() and 0xFF
                // Block IPv6 unique local fc00::/7
                if ((b0 and 0xFE) == 0xFC) return true
            }
            return false
        }

        private fun validatePublicHttpUrl(rawUrl: String): URL {
            val parsed = URL(rawUrl.trim())
            val scheme = parsed.protocol.lowercase()
            if (scheme != "http" && scheme != "https") {
                throw SecurityException("Only http and https URLs are allowed.")
            }
            val host = parsed.host.orEmpty().trim()
            if (host.isEmpty() || host.equals("localhost", ignoreCase = true)) {
                throw SecurityException("Invalid or restricted host.")
            }
            val addresses = InetAddress.getAllByName(host)
            if (addresses.isEmpty() || addresses.any { isRestrictedAddress(it) }) {
                throw SecurityException("Private or local network URLs are blocked.")
            }
            return parsed
        }

        @JavascriptInterface
        fun fetchUrlNative(urlString: String, asBase64: Boolean): String {
            return try {
                var currentUrl = validatePublicHttpUrl(urlString)
                val maxBytes = if (asBase64) 12 * 1024 * 1024 else 4 * 1024 * 1024
                var redirects = 0
                var conn: HttpURLConnection

                while (true) {
                    conn = (currentUrl.openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 10_000
                        readTimeout = 15_000
                        requestMethod = "GET"
                        setRequestProperty(
                            "User-Agent",
                            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
                        )
                        setRequestProperty(
                            "Accept",
                            if (asBase64) "*/*" else "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8"
                        )
                    }
                    val status = conn.responseCode
                    if (status in 300..399) {
                        val location = conn.getHeaderField("Location")
                        conn.disconnect()
                        if (location.isNullOrBlank() || redirects >= 4) {
                            throw IllegalStateException("Too many redirects.")
                        }
                        val nextUrl = URL(currentUrl, location).toString()
                        currentUrl = validatePublicHttpUrl(nextUrl)
                        redirects++
                        continue
                    }
                    break
                }

                val status = conn.responseCode
                val contentType = conn.contentType ?: "application/octet-stream"
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                val baos = ByteArrayOutputStream()
                if (stream != null) {
                    stream.use { input ->
                        val buffer = ByteArray(16 * 1024)
                        var total = 0
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            total += read
                            if (total > maxBytes) {
                                conn.disconnect()
                                return JSONObject()
                                    .put("ok", false)
                                    .put("status", status)
                                    .put("error", "Remote file exceeds offline cache size limit.")
                                    .toString()
                            }
                            baos.write(buffer, 0, read)
                        }
                    }
                }
                conn.disconnect()

                val bytes = baos.toByteArray()
                val body = if (asBase64) {
                    Base64.encodeToString(bytes, Base64.NO_WRAP)
                } else {
                    String(bytes, Charsets.UTF_8)
                }

                JSONObject()
                    .put("ok", status in 200..299)
                    .put("status", status)
                    .put("contentType", contentType)
                    .put("finalUrl", currentUrl.toString())
                    .put("isBase64", asBase64)
                    .put("body", body)
                    .toString()
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("status", 0)
                    .put("error", e.message ?: "Failed to fetch URL")
                    .toString()
            }
        }

        @JavascriptInterface
        fun openExternalUrl(urlString: String): Boolean {
            val trimmed = urlString.trim()
            if (trimmed.isEmpty()) return false
            val uri = try {
                Uri.parse(trimmed)
            } catch (_: Exception) {
                return false
            }
            val scheme = uri.scheme?.lowercase()
            if (scheme != "http" && scheme != "https") return false
            if (uri.host.isNullOrBlank()) return false
            runOnUiThread {
                launchExternalBrowser(uri)
            }
            return true
        }

        @JavascriptInterface
        fun hasAudioPermission(): Boolean {
            return ContextCompat.checkSelfPermission(
                this@MainActivity,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
        }

        @JavascriptInterface
        fun requestAudioPermission(): Boolean {
            if (hasAudioPermission()) {
                return true
            }
            runOnUiThread {
                try {
                    audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                } catch (_: Exception) {
                    // ignore launch failure
                }
            }
            return false
        }

        @JavascriptInterface
        fun hasNotificationPermission(): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission(): Boolean {
            FsrsReminderReceiver.ensureNotificationChannel(this@MainActivity)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                return true
            }
            if (hasNotificationPermission()) {
                return true
            }
            runOnUiThread {
                try {
                    notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                } catch (_: Exception) {
                    // ignore launch failure
                }
            }
            return false
        }

        @JavascriptInterface
        fun scheduleFsrsReminder(
            notificationId: Int,
            triggerAtMillis: Long,
            title: String,
            body: String,
            deckId: String,
            cardId: String
        ): Boolean {
            return try {
                FsrsReminderReceiver.ensureNotificationChannel(this@MainActivity)
                val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                    ?: return false

                val receiverIntent = Intent(this@MainActivity, FsrsReminderReceiver::class.java).apply {
                    putExtra(FsrsReminderReceiver.EXTRA_NOTIFICATION_ID, notificationId)
                    putExtra(FsrsReminderReceiver.EXTRA_TITLE, title)
                    putExtra(FsrsReminderReceiver.EXTRA_BODY, body)
                    putExtra(FsrsReminderReceiver.EXTRA_DECK_ID, deckId)
                    putExtra(FsrsReminderReceiver.EXTRA_CARD_ID, cardId)
                }
                val pendingIntent = PendingIntent.getBroadcast(
                    this@MainActivity,
                    notificationId,
                    receiverIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                val safeTriggerAt = maxOf(triggerAtMillis, System.currentTimeMillis() + 1000L)
                val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    alarmManager.canScheduleExactAlarms()
                } else {
                    true
                }

                if (canExact) {
                    alarmManager.setExactAndAllowWhileIdle(
                        AlarmManager.RTC_WAKEUP,
                        safeTriggerAt,
                        pendingIntent
                    )
                } else {
                    alarmManager.setAndAllowWhileIdle(
                        AlarmManager.RTC_WAKEUP,
                        safeTriggerAt,
                        pendingIntent
                    )
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun cancelFsrsReminder(notificationId: Int): Boolean {
            return try {
                val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                val receiverIntent = Intent(this@MainActivity, FsrsReminderReceiver::class.java)
                val existing = PendingIntent.getBroadcast(
                    this@MainActivity,
                    notificationId,
                    receiverIntent,
                    PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                )
                if (existing != null) {
                    alarmManager?.cancel(existing)
                    existing.cancel()
                }
                val notifManager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                notifManager?.cancel(notificationId)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun consumePendingNotificationTarget(): String {
            val target = pendingNotificationTarget ?: return ""
            pendingNotificationTarget = null
            return JSONObject()
                .put("deckId", target.first)
                .put("cardId", target.second)
                .toString()
        }

        @JavascriptInterface
        fun setScreenOrientation(mode: String): Boolean {
            val normalized = mode.trim().lowercase()
            val targetOrientation = when (normalized) {
                "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            runOnUiThread {
                requestedOrientation = targetOrientation
            }
            return true
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        ioExecutor.shutdownNow()
        webView.destroy()
    }
}
