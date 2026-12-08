package uz.ustozim.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.View
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast

/**
 * USTOZIM APP — ilova sayti (GitHub Pages) ni to'liq ekranda ochadi.
 * Ilova ichidagi hamma yangilanishlar saytdan keladi; bu APK faqat "qobiq".
 */
class MainActivity : Activity() {

    companion object {
        const val HOME = "https://xusniddin-del.github.io/yuksak-app/index.html?source=apk"
        const val HOST = "xusniddin-del.github.io"
        const val REQ_FILE = 11
        const val REQ_CAM_PERM = 12
        const val REQ_CAM_PERM_FILE = 13
    }

    private lateinit var web: WebView
    private var fileCb: ValueCallback<Array<Uri>>? = null
    private var pendingParams: WebChromeClient.FileChooserParams? = null
    private var cameraUri: Uri? = null
    private var pendingPerm: PermissionRequest? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#17202C"))
        setContentView(web)

        val st = web.settings
        st.javaScriptEnabled = true
        st.domStorageEnabled = true
        st.databaseEnabled = true
        st.allowFileAccess = false
        st.mediaPlaybackRequiresUserGesture = false
        st.cacheMode = WebSettings.LOAD_DEFAULT
        // Ekranga moslash: sahifadagi viewport (width=device-width) ishlasin, telefon shrift o'lchami dizaynni buzmasin
        st.useWideViewPort = true
        st.loadWithOverviewMode = true
        st.textZoom = 100
        st.setSupportZoom(false)
        st.builtInZoomControls = false
        st.displayZoomControls = false
        st.layoutAlgorithm = WebSettings.LayoutAlgorithm.NORMAL
        st.userAgentString = st.userAgentString + " UstozimApp/1"
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean = handleUrl(req.url)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCb?.onReceiveValue(null)
                fileCb = cb
                pendingParams = params
                val wantsCamera = params.isCaptureEnabled || params.acceptTypes.any { it.startsWith("image") || it.isBlank() }
                if (wantsCamera && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAM_PERM_FILE)
                } else {
                    openChooser()
                }
                return true
            }

            // Kamera (davomat QR, Face ID, dumaloq video) va mikrofon (ovozli xabar) ruxsati
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val res = request.resources.filter { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
                    if (res.isEmpty()) { request.deny(); return@runOnUiThread }
                    val need = res.map { if (it == PermissionRequest.RESOURCE_VIDEO_CAPTURE) Manifest.permission.CAMERA else Manifest.permission.RECORD_AUDIO }
                        .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
                    if (need.isEmpty()) request.grant(res.toTypedArray())
                    else { pendingPerm = request; requestPermissions(need.toTypedArray(), REQ_CAM_PERM) }
                }
            }
        }
        web.setDownloadListener { url, _, _, _, _ ->
            if (url.startsWith("http")) openExternal(Uri.parse(url))
            else Toast.makeText(this, "Faylni yuklab bo'lmadi", Toast.LENGTH_SHORT).show()
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState) else web.loadUrl(HOME)
    }

    private fun handleUrl(u: Uri): Boolean {
        val scheme = u.scheme ?: return false
        if ((scheme == "https" || scheme == "http") && u.host == HOST && !u.path.orEmpty().endsWith(".apk")) return false
        if (scheme == "https" && u.host != null && u.host!!.endsWith("google.com") && u.path.orEmpty().startsWith("/macros")) return false
        openExternal(u)
        return true
    }

    private fun openExternal(u: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, "Ochadigan ilova topilmadi", Toast.LENGTH_SHORT).show()
        }
    }

    private fun newCameraUri(): Uri? = try {
        val v = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "ustozim_${System.currentTimeMillis()}.jpg")
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
        }
        contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v)
    } catch (e: Exception) {
        null
    }

    private fun openChooser() {
        val params = pendingParams
        val types = params?.acceptTypes?.filter { it.isNotBlank() }.orEmpty()
        val imagesOnly = types.isNotEmpty() && types.all { it.startsWith("image") }
        val camOk = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

        var camIntent: Intent? = null
        if (camOk && (imagesOnly || types.isEmpty() || params?.isCaptureEnabled == true)) {
            cameraUri = newCameraUri()
            if (cameraUri != null) {
                camIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, cameraUri)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            }
        }
        if (params?.isCaptureEnabled == true && camIntent != null) {
            startForResultSafe(camIntent)
            return
        }
        val pick = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
        pick.type = if (types.size == 1) types[0] else if (imagesOnly) "image/*" else "*/*"
        if (types.size > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
        if (params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        val chooser = Intent.createChooser(pick, "Fayl tanlang")
        if (camIntent != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(camIntent))
        startForResultSafe(chooser)
    }

    private fun startForResultSafe(i: Intent) {
        try {
            startActivityForResult(i, REQ_FILE)
        } catch (e: Exception) {
            fileCb?.onReceiveValue(null); fileCb = null
            Toast.makeText(this, "Galereya ochilmadi", Toast.LENGTH_SHORT).show()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_FILE) return
        val cb = fileCb ?: return
        fileCb = null
        var result: Array<Uri>? = null
        if (resultCode == RESULT_OK) {
            val clip = data?.clipData
            result = when {
                clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                data?.data != null -> arrayOf(data.data!!)
                cameraUri != null -> arrayOf(cameraUri!!)
                else -> null
            }
        } else if (cameraUri != null) {
            try { contentResolver.delete(cameraUri!!, null, null) } catch (_: Exception) {}
        }
        if (result != null && cameraUri != null && !result.contains(cameraUri!!)) {
            try { contentResolver.delete(cameraUri!!, null, null) } catch (_: Exception) {}
        }
        cameraUri = null
        cb.onReceiveValue(result)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val ok = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
        when (requestCode) {
            REQ_CAM_PERM -> {
                val r = pendingPerm; pendingPerm = null
                if (r != null) {
                    val granted = r.resources.filter {
                        (it == PermissionRequest.RESOURCE_VIDEO_CAPTURE && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) ||
                        (it == PermissionRequest.RESOURCE_AUDIO_CAPTURE && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                    }
                    if (granted.isNotEmpty()) r.grant(granted.toTypedArray()) else r.deny()
                }
            }
            REQ_CAM_PERM_FILE -> openChooser()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    override fun onResume() { super.onResume(); web.onResume() }
    override fun onPause() { web.onPause(); CookieManager.getInstance().flush(); super.onPause() }
}
