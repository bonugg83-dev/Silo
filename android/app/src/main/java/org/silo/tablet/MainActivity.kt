package org.silo.tablet

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RenderEffect
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.PixelCopy
import android.widget.ImageView
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.provider.Settings
import android.view.WindowInsets
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

/**
 * Silo 안드로이드 앱 (태블릿은 가로 고정, 핸드폰은 세로 고정)
 *
 *   위쪽 줄 ─ 뒤로, 새로고침, 열린 창(마이픽 / 편집 화면 151쪽 × / 테스트 화면 ×), 테스트, 패널 접기
 *   왼쪽     ─ 마이픽 사이트. 사이트가 여는 창(편집 화면 등)은 따로 뜨지 않고 왼쪽 칸에 겹쳐 열림
 *   오른쪽   ─ Silo 패널 (app/sidepanel.html, 모든 플랫폼이 같이 쓰는 앱 코드)
 *   로그인 화면·시작 모션 동안은 패널이 화면 전체
 *   핸드폰(짧은 쪽 600dp 미만): 세로. 위쪽 줄 없이 패널이 화면 전체이고, 마이픽은 패널이 알려 준 자리에 얹음 (placeSite, app/lib/phone.js)
 *
 * 앱 코드는 플랫폼 창구(window.siloPlatform, res/raw/silo_platform.js)로만 부탁하고, 실제 일은 이 파일이 한다.
 * 앱 페이지는 패널과 테스트 화면(왼쪽 칸에 탭으로 열림) 두 가지이고, 둘 다 창구를 받는다. 사이트 페이지는 받지 않는다.
 */
class MainActivity : Activity() {
    companion object {
        const val HOME = "https://www.mypickebook.org/"
        const val APP_ORIGIN = "https://appassets.androidplatform.net"
        const val PANEL_URL = "$APP_ORIGIN/assets/sidepanel.html"
        const val PRACTICE_URL = "$APP_ORIGIN/assets/practice/practice.html?idx=0&book_page=1"
        const val REQ_FILE = 7
        const val SITE_ID = 1
        const val TAG = "Silo"
        @Volatile var firstLoadDone = false
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var store: Store
    private lateinit var vault: Vault
    private lateinit var frame: FrameLayout
    private lateinit var root: LinearLayout
    private lateinit var topBar: LinearLayout
    private lateinit var strip: LinearLayout
    private lateinit var stage: FrameLayout // 앱 화면: content, 핸드폰이면 그 위에 siteArea
    private lateinit var content: LinearLayout
    private lateinit var siteArea: FrameLayout
    private lateinit var divider: View
    private lateinit var panel: WebView
    private lateinit var togglePanel: TextView
    private lateinit var updateBtn: TextView
    private lateinit var updater: Updater

    /** 탭 = 마이픽 사이트(1번), 사이트가 연 창들, 테스트 화면 */
    private val tabs = LinkedHashMap<Int, WebView>()
    /** 창구를 받는 앱 페이지: 웹뷰 → 탭 번호 (패널은 null) */
    private val appViews = LinkedHashMap<WebView, Int?>()
    private var filePick: ValueCallback<Array<Uri>>? = null
    private var nextTabId = 2
    private var shownPopup: Int? = null

    // 화면 배치
    private var booting = true      // 패널이 배치를 알려 오기 전: 패널(검정)만 화면 전체
    private var authOpen = false
    private var splashOpen = false
    private var wideSeq = 0 // 넓혀 달라는 요청 번호: 닫은 뒤 늦게 온 답은 버림
    private fun openWide(seq: Int) {
        if (seq != wideSeq || wideOpen) return
        freezeThen { if (seq == wideSeq && !wideOpen) { wideOpen = true; applyLayout() } }
    }
    private fun closeWide() {
        if (!wideOpen) return
        freezeThen { if (wideOpen) { wideOpen = false; applyLayout() } }
    }

    // 깜빡임 막기 (0.5.10): WebView는 크기·자리가 바뀐 뒤 새로 그릴 때까지 예전 그림을 왼쪽 위에 붙여 한두 장면 보여 줌
    // (넓힐 때 좁은 패널 그림이 왼쪽에, 좁힐 때 마이픽 사진이 오른쪽에 번쩍). 그래서 바꾸기 직전 화면을 그대로 찍어
    // 맨 위에 덮어 두고, 바꾼 뒤 패널이 새 모습을 그릴 준비가 되면(postVisualStateCallback) 걷어 낸다.
    private var freezeCover: ImageView? = null
    private var freezeSeq = 0L
    private fun freezeThen(change: () -> Unit) {
        if (freezeCover != null || frame.width == 0 || frame.height == 0) { change(); return }
        val bmp = try { Bitmap.createBitmap(frame.width, frame.height, Bitmap.Config.ARGB_8888) } catch (_: Throwable) { change(); return }
        val loc = IntArray(2)
        frame.getLocationInWindow(loc)
        try {
            PixelCopy.request(window, android.graphics.Rect(loc[0], loc[1], loc[0] + frame.width, loc[1] + frame.height), bmp, { r ->
                if (r != PixelCopy.SUCCESS || freezeCover != null) { change(); return@request }
                val cover = ImageView(this).apply { setImageBitmap(bmp); scaleType = ImageView.ScaleType.FIT_XY }
                frame.addView(cover, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                freezeCover = cover
                val id = ++freezeSeq
                var gone = false
                val drop = {
                    if (!gone) {
                        gone = true
                        if (freezeCover === cover) freezeCover = null
                        frame.removeView(cover)
                    }
                }
                change()
                // 배치가 끝난 뒤(post) 패널에 '지금 모습이 그려지면 알려 줘'를 걸고, 알려 오면 한 장면 더 기다렸다 걷음
                panel.post {
                    panel.postVisualStateCallback(id, object : WebView.VisualStateCallback() {
                        override fun onComplete(requestId: Long) { panel.postOnAnimation { panel.postOnAnimation { drop() } } }
                    })
                }
                main.postDelayed({ drop() }, 600) // 답이 없어도 잠시 뒤에는 걷음
            }, main)
        } catch (e: Exception) {
            Log.w(TAG, "화면 멈춤 찍기 실패: ${e.message}"); change()
        }
    }
    private var wideOpen = false // 설정·패치노트 가운데 창이 떠 있음: 패널이 잠깐 화면 전체를 덮음 (0.5.8)
    private var panelHidden = false
    @Volatile private var dockShift = "{\"dx\":0,\"dy\":0}"

    private val dp get() = resources.displayMetrics.density
    private fun px(v: Int) = (v * dp).toInt()

    /** 핸드폰인지: 태블릿은 짧은 쪽이 600dp 이상. 접는 폰은 펴고 접을 때 바뀌지만, 교정이 도는 동안은 바꾸지 않음 (fitDevice) */
    @Volatile private var phone = false
    private fun phoneSized() = resources.configuration.smallestScreenWidthDp < 600
    private val barHeight get() = px(48)
    private fun panelWidth(w: Int): Int = (w * 0.34f).toInt().coerceIn(px(360), px(520))

    // ---------------------------------------------------------------- 화면 만들기
    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(filesDir)
        vault = Vault(filesDir)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        phone = phoneSized()
        turnScreen()
        frame = FrameLayout(this)
        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.BLACK) }
        topBar = buildTopBar()
        content = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        siteArea = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        divider = View(this).apply { setBackgroundColor(Color.parseColor("#2c2c2c")) }
        panel = buildAppView(null)
        content.addView(siteArea, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        content.addView(divider, LinearLayout.LayoutParams(px(1), ViewGroup.LayoutParams.MATCH_PARENT))
        content.addView(panel, LinearLayout.LayoutParams(px(400), ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, barHeight))
        stage = FrameLayout(this)
        stage.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(stage, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        if (phone) moveSiteArea()
        // 맨 바깥은 겹쳐 놓는 판: 앱 화면(root) 위에 새 버전 안내를 덮을 수 있게
        frame.addView(root, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(frame)
        fitSystemBars()

        val site = newSiteView()
        tabs[SITE_ID] = site
        siteArea.addView(site, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        siteArea.addView(siteNotice, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updateDockShift() }
        applyLayout()
        main.postDelayed({ if (booting) { booting = false; applyLayout() } }, 6000) // 패널이 끝내 알려 오지 않아도
        panel.loadUrl(PANEL_URL)
        site.loadUrl(HOME)

        // 자동 업데이트: 켜고 10초 뒤, 그리고 켜 둔 동안 4시간마다 확인
        updater = Updater(this, BuildConfig.VERSION_NAME) { v -> main.post { showUpdate(v) } }
        val every = object : Runnable { override fun run() { updater.check(); main.postDelayed(this, 4 * 3600 * 1000L) } }
        main.postDelayed(every, 10_000)
        noticeUpdated()
        if (WakeAlarm.isOn(this)) WakeAlarm.schedule(this) // 알람이 빠져 있어도 다시
        // 알람으로 새로 켜졌을 때만. 최근 앱 목록에서 다시 열거나 시스템이 화면을 되살리면 지난 알람의 인텐트가 그대로 다시 온다
        val again = savedInstanceState != null || ((intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
        if (!again && intent?.getBooleanExtra(WakeAlarm.EXTRA_WAKE, false) == true) onWake()
    }

    // ---------------------------------------------------------------- 평일 19시에 Silo 켜기 (WakeAlarm.kt)
    private fun canFullScreen(): Boolean =
        Build.VERSION.SDK_INT < 34 || getSystemService(android.app.NotificationManager::class.java).canUseFullScreenIntent()

    /** 알람으로 켜졌다는 표시: 패널이 아직 안 떴으면 패널이 시작할 때 wake.launched() 로 가져감 */
    private var wakePending = false
    private val dropScreenOn = Runnable { window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(WakeAlarm.EXTRA_WAKE, false)) onWake()
    }

    /** 알람으로 켜짐: 화면을 켜고(잠금 화면 위에도) 70분 동안 꺼지지 않게, 다음 평일 알람 걸기, 패널에 알림 */
    private fun onWake() {
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        main.removeCallbacks(dropScreenOn)
        main.postDelayed(dropScreenOn, 70 * 60 * 1000L)
        WakeAlarm.schedule(this)
        getSystemService(android.app.NotificationManager::class.java).cancel(WakeAlarm.NOTICE_WAKE)
        wakePending = true
        emitAll("wake")
    }

    /**
     * 안드로이드 15부터 앱이 화면 끝까지 그려지므로(edge-to-edge), 시간·배터리 표시줄과 아래 제스처 막대,
     * 화면 키보드 자리만큼 안쪽으로 비운다. 키보드가 올라오면 그만큼 화면이 줄어 입력칸이 가려지지 않는다.
     */
    private fun fitSystemBars() {
        if (Build.VERSION.SDK_INT < 30) return // 안드로이드 10: 시스템이 알아서 비워 줌 (adjustResize)
        window.setDecorFitsSystemWindows(false)
        root.setOnApplyWindowInsetsListener { v, insets ->
            val ime = insets.getInsets(WindowInsets.Type.ime())
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsets.CONSUMED
        }
    }

    // ---------------------------------------------------------------- 핸드폰 (세로)
    private fun turnScreen() {
        requestedOrientation = if (phone) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    }

    /** 마이픽 칸을 옮김: 태블릿은 패널 왼쪽 칸, 핸드폰은 패널 위에 얹는 자리 */
    private fun moveSiteArea() {
        (siteArea.parent as ViewGroup).removeView(siteArea)
        siteRect = null
        if (phone) {
            stage.addView(siteArea, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        } else {
            siteArea.translationX = 0f
            content.addView(siteArea, 0, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        }
    }

    /** 핸드폰에서 마이픽이 보일 자리 (패널이 알려 준 CSS px = dp). null이면 가려 둠 */
    private var siteRect: JSONObject? = null
    private fun placeSite(o: JSONObject?) {
        if (!phone) return
        val r = o?.takeIf { it.optBoolean("show") }
        siteRect = r
        if (r != null) {
            fun at(k: String) = Math.round(r.optDouble(k, 0.0) * dp).toInt()
            val lp = siteArea.layoutParams as FrameLayout.LayoutParams
            lp.leftMargin = at("x"); lp.topMargin = at("y"); lp.width = at("w"); lp.height = at("h")
            siteArea.layoutParams = lp
        }
        shiftSite()
    }

    /** 가릴 때는 숨기지 않고 화면 밖으로 옮김: 숨기면 웹뷰가 쪽을 재워서 교정이 멈출 수 있음 */
    private fun shiftSite() {
        val shown = siteRect != null && !(booting || authOpen || splashOpen)
        siteArea.translationX = if (shown) 0f else 3f * resources.displayMetrics.widthPixels
    }

    /** 마이픽 쪽이 그려지기 전에 돌릴 스크립트 (편집 화면을 세로 폭에 맞춤, app/lib/page.js pagePhone) */
    private var siteScript = ""
    private val siteScripts = HashMap<WebView, ScriptHandler>()
    private fun addSiteScript(w: WebView) {
        if (!phone || siteScript.isEmpty() || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        siteScripts.remove(w)?.remove()
        siteScripts[w] = WebViewCompat.addDocumentStartJavaScript(w, siteScript, setOf("https://www.mypickebook.org"))
    }

    /** 접는 폰을 펴고 접으면 핸드폰 배치와 태블릿 배치를 오감. 교정이 도는 동안은 그대로 두고 끝난 뒤에 */
    private fun fitDevice() {
        if (phone == phoneSized() || keeping || isFinishing) return
        phone = !phone
        turnScreen()
        moveSiteArea()
        if (!phone) {
            for ((w, h) in siteScripts) { h.remove(); w.evaluateJavascript("document.getElementById('siloPhoneCss')?.remove()", null) }
            siteScripts.clear()
            siteScript = ""
        }
        wideOpen = false
        root.requestApplyInsets()
        applyLayout()
        panel.reload() // 패널은 시작할 때 핸드폰 화면인지 정함
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        root.post { fitDevice() } // 새 폭을 잰 뒤에
    }

    /** 업데이트 뒤 처음 켰을 때 한 번 알려 줌 */
    private fun noticeUpdated() {
        val prefs = getSharedPreferences("silo", MODE_PRIVATE)
        val last = prefs.getString("lastVersion", "") ?: ""
        val now = BuildConfig.VERSION_NAME
        if (last.isNotEmpty() && last != now) Toast.makeText(this, "새 버전 ${now}로 업데이트했어요.", Toast.LENGTH_LONG).show()
        if (last != now) prefs.edit().putString("lastVersion", now).apply()
    }

    private fun showUpdate(v: String) {
        updateBtn.text = "새 버전 $v · 설치"
        updateBtn.visibility = View.VISIBLE
        readyVersion = v
        emitAll("update", JSONObject.quote(v)) // 핸드폰: 설정의 "새 버전" 줄
        promptUpdate(v)
    }

    // ---------------------------------------------------------------- 새 버전 안내
    // 다 받으면 앱 전체를 흐리게 덮고 가운데에 "확인 / 다음에 하기" (켠 동안 한 번만).
    // 다음에 하기를 눌러도 위쪽 줄의 설치 버튼은 남는다.
    private var updatePrompted = false
    private var readyVersion = ""
    private var updateOverlay: View? = null

    /** 로그인·시작 모션·교정이 도는 동안은 띄우지 않고 30초 뒤에 다시 봄 */
    private fun promptUpdate(v: String) {
        if (updatePrompted || isFinishing || updater.ready == null) return
        if (booting || authOpen || splashOpen || store.runLockActive()) {
            main.postDelayed({ promptUpdate(v) }, 30_000); return
        }
        updatePrompted = true
        captureScreen { shot -> showUpdateOverlay(v, shot) }
    }

    /** 지금 화면을 작게 찍는다 (작게 찍은 걸 크게 늘리면 흐려짐). 못 찍으면 null: 어둡게만 덮음 */
    private fun captureScreen(done: (Bitmap?) -> Unit) {
        val w = (frame.width / 10).coerceAtLeast(1)
        val h = (frame.height / 10).coerceAtLeast(1)
        if (frame.width == 0) { done(null); return }
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        try {
            PixelCopy.request(window, bmp, { r -> done(if (r == PixelCopy.SUCCESS) bmp else null) }, main)
        } catch (e: Exception) {
            Log.w(TAG, "화면 찍기 실패: ${e.message}"); done(null)
        }
    }

    private fun showUpdateOverlay(v: String, shot: Bitmap?) {
        if (updateOverlay != null) return
        val overlay = FrameLayout(this).apply {
            isClickable = true // 뒤 화면을 누르지 못하게
            isFocusable = true
            setBackgroundColor(Color.BLACK)
        }
        if (shot != null) {
            overlay.addView(ImageView(this).apply {
                setImageBitmap(shot)
                scaleType = ImageView.ScaleType.FIT_XY
                if (Build.VERSION.SDK_INT >= 31) setRenderEffect(RenderEffect.createBlurEffect(px(6).toFloat(), px(6).toFloat(), Shader.TileMode.CLAMP))
            }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        overlay.addView(View(this).apply { setBackgroundColor(Color.parseColor("#80000000")) },
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(px(28), px(28), px(28), px(20))
            background = GradientDrawable().apply {
                cornerRadius = px(18).toFloat(); setColor(Color.parseColor("#1c1c1c")); setStroke(px(1), Color.parseColor("#2c2c2c"))
            }
            elevation = px(24).toFloat()
        }
        fun text(s: CharSequence, sp: Float, color: String, bold: Boolean = false) = TextView(this).apply {
            text = s
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
            setTextColor(Color.parseColor(color))
            gravity = Gravity.CENTER
            if (bold) setTypeface(typeface, Typeface.BOLD)
            setLineSpacing(0f, 1.25f)
        }
        val wrap = { top: Int -> LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = px(top) } }
        card.addView(text("↓", 22f, "#4f9dff", bold = true).apply {
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#264f9dff")) }
        }, LinearLayout.LayoutParams(px(48), px(48)))
        card.addView(text("새 버전이 준비됐어요", 20f, "#f1f1f1", bold = true), wrap(14))
        val ver = SpannableString("${BuildConfig.VERSION_NAME} → $v").apply {
            setSpan(ForegroundColorSpan(Color.parseColor("#4f9dff")), length - v.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            setSpan(StyleSpan(Typeface.BOLD), length - v.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        card.addView(text(ver, 14f, "#9a9a9a"), wrap(4))
        card.addView(text("업데이트하면 설치 화면이 뜨고, 설치를 한 번 누르면 새 버전으로 바뀌어요. 작업 기록은 그대로 남아요.", 14f, "#cfcfcf"), wrap(12))

        val btns = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val later = pill("다음에 하기") { hideUpdateOverlay() }.apply {
            (background as GradientDrawable).apply { cornerRadius = px(24).toFloat(); setColor(Color.parseColor("#272727")); setStroke(px(1), Color.parseColor("#6b6b6b")) }
            setTypeface(typeface, Typeface.BOLD)
        }
        val ok = pill("확인") { hideUpdateOverlay(); installUpdate() }.apply {
            (background as GradientDrawable).apply { cornerRadius = px(24).toFloat(); setColor(Color.parseColor("#f1f1f1")) }
            setTextColor(Color.parseColor("#0b0b0b"))
            setTypeface(typeface, Typeface.BOLD)
        }
        btns.addView(later, LinearLayout.LayoutParams(0, px(48), 1f).apply { marginEnd = px(8) })
        btns.addView(ok, LinearLayout.LayoutParams(0, px(48), 1f))
        card.addView(btns, wrap(22))
        card.addView(text(if (phone) "다음에 하기를 누르면 설정 → 계정의 새 버전에서 언제든 설치할 수 있어요."
            else "다음에 하기를 누르면 위쪽 줄의 설치 버튼으로 언제든 설치할 수 있어요.", 12f, "#9a9a9a"), wrap(12))

        val cardW = minOf(px(400), resources.displayMetrics.widthPixels - px(32))
        overlay.addView(card, FrameLayout.LayoutParams(cardW, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        overlay.alpha = 0f
        frame.addView(overlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        overlay.animate().alpha(1f).setDuration(250).start()
        updateOverlay = overlay
        ok.requestFocus()
    }

    private fun hideUpdateOverlay() {
        val o = updateOverlay ?: return
        updateOverlay = null
        o.animate().alpha(0f).setDuration(150).withEndAction { frame.removeView(o) }.start()
    }

    /** 받아 둔 새 버전 설치: 안드로이드 설치 화면이 뜨고 "설치"를 한 번 누름. 교정 중이면 하지 않음 */
    private fun installUpdate() {
        val f = updater.ready ?: return
        if (store.runLockActive()) {
            Toast.makeText(this, "교정이 끝난 뒤에 눌러 주세요.", Toast.LENGTH_LONG).show(); return
        }
        if (!packageManager.canRequestPackageInstalls()) {
            Toast.makeText(this, "Silo에서 앱 설치를 허용해 주세요. 허용한 뒤 돌아와 다시 누르세요.", Toast.LENGTH_LONG).show()
            try { startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))) } catch (_: Exception) {}
            return
        }
        store.flush()
        CookieManager.getInstance().flush()
        val uri = FileProvider.getUriForFile(this, "$packageName.updates", f)
        startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun pill(text: String, onClick: () -> Unit) = TextView(this).apply {
        this.text = text
        setTextColor(Color.parseColor("#f1f1f1"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        gravity = Gravity.CENTER
        maxLines = 1
        minWidth = px(44)
        val side = px(12)
        setPadding(side, 0, side, 0)
        background = GradientDrawable().apply { cornerRadius = px(10).toFloat(); setColor(Color.parseColor("#1c1c1c")) }
        isClickable = true
        setOnClickListener { onClick() }
    }

    private fun buildTopBar(): LinearLayout {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#0b0b0b"))
            setPadding(px(8), px(4), px(8), px(4))
        }
        val lp = { LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { marginEnd = px(6) } }
        bar.addView(pill("◀") { goBack() }.apply { contentDescription = "뒤로" }, lp())
        bar.addView(pill("⟳") { reloadCurrent() }.apply { contentDescription = "새로고침" }, lp())
        strip = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val scroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(strip) }
        bar.addView(scroll, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        // 테스트 앱에만: 마이픽 배정 없이 예시 쪽으로 교정해 보는 화면
        if (BuildConfig.VERSION_NAME.contains("-test.")) {
            bar.addView(pill("테스트") { openAppTab(PRACTICE_URL) }.apply { contentDescription = "테스트 화면 열기" }, lp())
        }
        // 패치노트 (0.5.8, 예전 '테스트' 버튼 자리): 패널이 가운데 창으로 띄움
        bar.addView(pill("패치노트") { panel.evaluateJavascript("window.__siloOpenNotes && window.__siloOpenNotes()", null) }.apply { contentDescription = "패치노트 보기" }, lp())
        updateBtn = pill("새 버전 · 설치") { installUpdate() }.apply {
            visibility = View.GONE
            (background as GradientDrawable).setStroke(px(2), Color.parseColor("#4f9dff"))
        }
        bar.addView(updateBtn, lp())
        togglePanel = pill("패널 접기") { panelHidden = !panelHidden; applyLayout() }
        bar.addView(togglePanel, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT))
        return bar
    }

    /** 위쪽 줄의 열린 창 목록: 마이픽 / 편집 화면 151쪽 × */
    private fun renderStrip() {
        strip.removeAllViews()
        for ((id, web) in tabs) {
            val on = (shownPopup ?: SITE_ID) == id
            val label = if (id == SITE_ID) "마이픽" else popupTitle(web)
            val chip = pill(label) { showTab(id) }.apply {
                (background as GradientDrawable).setColor(Color.parseColor(if (on) "#2c2c2c" else "#151515"))
                setTextColor(Color.parseColor(if (on) "#f1f1f1" else "#9a9a9a"))
            }
            strip.addView(chip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { marginEnd = px(4) })
            if (id != SITE_ID) {
                strip.addView(pill("×") { closeTab(id) }.apply { contentDescription = "$label 닫기" },
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { marginEnd = px(10) })
            }
        }
    }

    private fun popupTitle(web: WebView): String {
        val u = web.url ?: ""
        if (appViews.containsKey(web)) return "테스트 화면"
        if (Regex("mypickebook\\.org/making/make_book\\.html").containsMatchIn(u)) {
            val n = Regex("[?&]book_page=(\\d+)").find(u)?.groupValues?.get(1)
            return if (n != null) "편집 화면 ${n}쪽" else "편집 화면"
        }
        val t = web.title ?: ""
        return if (t.isNotBlank() && !t.startsWith("http") && !t.startsWith("about:")) t.take(20) else "새 창"
    }

    // ---------------------------------------------------------------- 배치
    private fun applyLayout() {
        if (phone) {
            topBar.visibility = View.GONE
            divider.visibility = View.GONE
            siteArea.visibility = View.VISIBLE
            panel.visibility = View.VISIBLE
            panel.translationX = 0f
            panel.layoutParams = (panel.layoutParams as LinearLayout.LayoutParams).apply { width = 0; weight = 1f }
            shiftSite()
            updateDockShift()
            return
        }
        val full = booting || authOpen || splashOpen
        topBar.visibility = if (full) View.GONE else View.VISIBLE
        siteArea.visibility = if (full) View.GONE else View.VISIBLE
        divider.visibility = if (full || panelHidden) View.GONE else View.VISIBLE
        val lp = panel.layoutParams as LinearLayout.LayoutParams
        val slp = siteArea.layoutParams as LinearLayout.LayoutParams
        if (wideOpen && !full && siteArea.width > 0) {
            // 가운데 창: 마이픽 칸 크기는 그대로 두고(다시 그려지지 않게) 패널을 왼쪽으로 옮겨 화면 전체를 덮음
            val sw = siteArea.width
            val dw = if (divider.visibility == View.VISIBLE) divider.width else 0
            slp.weight = 0f; slp.width = sw
            siteArea.layoutParams = slp
            panel.visibility = View.VISIBLE
            lp.weight = 0f; lp.width = contentWidth()
            panel.layoutParams = lp
            panel.translationX = -(sw + dw).toFloat()
            return
        }
        slp.weight = 1f; slp.width = 0
        siteArea.layoutParams = slp
        panel.translationX = 0f
        if (full) {
            panel.visibility = View.VISIBLE
            lp.width = 0; lp.weight = 1f
        } else {
            panel.visibility = if (panelHidden) View.GONE else View.VISIBLE
            lp.weight = 0f
            lp.width = panelWidth(contentWidth())
        }
        panel.layoutParams = lp
        togglePanel.text = if (panelHidden) "패널 펴기" else "패널 접기"
        renderStrip()
        root.post { updateDockShift() }
    }

    /** 가운데 창 뒤에 깔 마이픽 칸 사진 (작게 찍어 JPEG data: 주소로). 못 찍으면 null */
    private fun snapSite(done: (String?) -> Unit) {
        val w = siteArea.width
        val h = siteArea.height
        if (w == 0 || h == 0 || siteArea.visibility != View.VISIBLE) { done(null); return }
        val loc = IntArray(2)
        siteArea.getLocationInWindow(loc)
        val bmp = Bitmap.createBitmap((w / 3).coerceAtLeast(1), (h / 3).coerceAtLeast(1), Bitmap.Config.ARGB_8888)
        try {
            PixelCopy.request(window, android.graphics.Rect(loc[0], loc[1], loc[0] + w, loc[1] + h), bmp, { r ->
                if (r != PixelCopy.SUCCESS) { done(null); return@request }
                val out = java.io.ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 70, out)
                done("data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP))
            }, main)
        } catch (e: Exception) {
            Log.w(TAG, "마이픽 화면 찍기 실패: ${e.message}"); done(null)
        }
    }

    /** 시작 모션이 끝나는 자리: 오른쪽 패널로 줄어든 뒤 패널 머리 로고 자리 (CSS 픽셀) */
    private fun contentWidth(): Int =
        (root.width - root.paddingLeft - root.paddingRight).takeIf { it > 0 } ?: resources.displayMetrics.widthPixels

    private fun updateDockShift() {
        if (phone) { dockShift = "{\"dx\":0,\"dy\":0}"; return } // 패널이 처음부터 제자리
        val w = contentWidth()
        if (w <= 0) return
        dockShift = JSONObject().put("dx", ((w - panelWidth(w)) / dp).toDouble()).put("dy", (barHeight / dp).toDouble()).toString()
    }

    // ---------------------------------------------------------------- 마이픽 사이트와 사이트가 연 창
    @SuppressLint("SetJavaScriptEnabled")
    private fun newSiteView(): WebView = SiloWebView(this).apply {
        setBackgroundColor(Color.WHITE)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.setSupportMultipleWindows(true)
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        settings.allowFileAccess = false
        // 마이픽이 모바일 화면으로 보내지 않게: PC 크롬처럼 (안드로이드·앱 표시 빼기)
        val chrome = Regex("Chrome/[\\d.]+").find(settings.userAgentString)?.value ?: "Chrome/131.0.0.0"
        settings.userAgentString = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) $chrome Safari/537.36"
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
        webViewClient = SiteClient()
        webChromeClient = SiteChrome()
        addSiteScript(this)
    }

    private fun idOf(web: WebView?): Int? = tabs.entries.firstOrNull { it.value === web }?.key

    // ---- 보안 연결 실패 안내: 웹뷰는 인증서를 믿지 못하면 아무 말 없이 흰 화면만 둔다. 까닭과 다시 시도를 대신 보여 줌
    private val mainHost = java.util.concurrent.ConcurrentHashMap<WebView, String>() // 웹뷰마다 마지막으로 연 쪽의 주소(호스트)
    private val sslFailed = HashMap<WebView, SslError>()
    private val siteNotice by lazy {
        TextView(this).apply {
            setBackgroundColor(Color.WHITE)
            setTextColor(Color.parseColor("#222222"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            setLineSpacing(0f, 1.35f)
            gravity = Gravity.CENTER
            setPadding(px(32), px(32), px(32), px(32))
            visibility = View.GONE
            setOnClickListener { reloadCurrent() }
        }
    }

    private fun updateSiteNotice() {
        val err = sslFailed[current()]
        siteNotice.visibility = if (err == null) View.GONE else View.VISIBLE
        if (err == null) return
        val device = if (phone) "핸드폰" else "태블릿"
        val dateWrong = err.hasError(SslError.SSL_EXPIRED) || err.hasError(SslError.SSL_NOTYETVALID) || err.hasError(SslError.SSL_DATE_INVALID)
        val why = if (dateWrong) "${device}의 날짜와 시간이 맞는지 확인해 주세요."
            else "이 ${device}이 사이트의 보안 인증서를 확인하지 못했어요. Silo를 새 버전으로 업데이트해 보세요."
        siteNotice.text = "사이트에 안전하게 연결하지 못했어요.\n$why\n\n여기를 누르면 다시 시도해요.\n(${Uri.parse(err.url).host} · 오류 ${err.primaryError})"
        siteNotice.bringToFront()
    }

    private fun reloadCurrent() {
        val w = current()
        val err = sslFailed.remove(w) ?: return w.reload()
        updateSiteNotice()
        w.loadUrl(err.url)
    }

    private inner class SiteClient : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (request.isForMainFrame) mainHost[view] = request.url.host ?: ""
            return null
        }
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel() // 믿지 못하는 연결은 그대로 막음
            Log.w(TAG, "보안 연결 실패: $error")
            if (Uri.parse(error.url).host != mainHost[view]) return // 쪽 안의 그림 등
            sslFailed[view] = error
            updateSiteNotice()
        }
        override fun onPageCommitVisible(view: WebView, url: String?) {
            if (sslFailed.remove(view) != null) updateSiteNotice()
        }
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.isForMainFrame) mainHost[view] = request.url.host ?: "" // 다른 주소로 넘겨질 때(redirect)
            val s = request.url.scheme ?: ""
            if (s == "http" || s == "https" || s == "about" || s == "blob" || s == "data") return false
            try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (_: Exception) {}
            return true
        }
        override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
            val id = idOf(view) ?: return
            emitUpdated(id, JSONObject().put("status", "loading").put("url", url ?: ""))
        }
        override fun onPageFinished(view: WebView, url: String?) {
            val id = idOf(view) ?: return
            emitUpdated(id, JSONObject().put("status", "complete"))
            renderStrip()
        }
    }

    private inner class SiteChrome : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            val w = newSiteView()
            val id = nextTabId++
            tabs[id] = w
            siteArea.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            (resultMsg.obj as WebView.WebViewTransport).webView = w
            resultMsg.sendToTarget()
            showTab(id)
            return true
        }
        override fun onCloseWindow(window: WebView) { idOf(window)?.let { closeTab(it) } }
        override fun onReceivedTitle(view: WebView, title: String?) { renderStrip() }
        // 사이트 알림창 글을 패널에 알린다 (책 가져오기: WP517 "작업 요청 완료한 도서" → 오늘은 그만). 알림창은 그대로 띄움
        override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
            emitAll("dialog", JSONObject.quote(message ?: ""), JSONObject.quote(url ?: ""))
            return false
        }
    }

    private fun current(): WebView = tabs[shownPopup ?: SITE_ID] ?: tabs[SITE_ID]!!

    /** 고른 탭만 보임. 핸드폰은 교정하는 동안 책 고르기를 봐도 편집 화면이 뒤에서 계속 돌게, 가리지 않고 겹쳐만 둠 */
    private fun layerTabs() {
        val top = shownPopup ?: SITE_ID
        for ((tid, w) in tabs) w.visibility = if (tid == top || (phone && keeping)) View.VISIBLE else View.INVISIBLE
        tabs[top]?.bringToFront()
    }

    private fun showTab(id: Int) {
        if (!tabs.containsKey(id)) return
        shownPopup = if (id == SITE_ID) null else id
        layerTabs()
        updateSiteNotice()
        renderStrip()
        emitAll("activated", JSONObject().put("tabId", id).put("windowId", id).toString())
    }

    private fun closeTab(id: Int) {
        if (id == SITE_ID) return
        val w = tabs.remove(id) ?: return
        appViews.remove(w)
        sslFailed.remove(w)
        mainHost.remove(w)
        siteScripts.remove(w)
        siteArea.removeView(w)
        w.destroy()
        if (shownPopup == id) showTab(tabs.keys.lastOrNull() ?: SITE_ID) else renderStrip()
    }

    private fun goBack() {
        val w = current()
        when {
            w.canGoBack() -> w.goBack()
            shownPopup != null -> closeTab(shownPopup!!)
        }
    }

    @Deprecated("Activity.onBackPressed")
    override fun onBackPressed() {
        if (updateOverlay != null) { hideUpdateOverlay(); return } // 새 버전 안내: 뒤로 = 다음에 하기
        if (phone && !(booting || splashOpen)) {
            // 무엇을 닫을지는 패널이 앎: 'site' 마이픽을 뒤로, 'out' 앱을 내림, 그 밖에는 패널이 처리함
            panel.evaluateJavascript("window.__siloBack?window.__siloBack():'out'") { v ->
                if (v == "\"site\"" && (current().canGoBack() || shownPopup != null)) goBack()
                else if (v == "\"site\"" || v == "\"out\"" || v == "null") moveTaskToBack(true)
            }
            return
        }
        val w = current()
        if (!(booting || authOpen || splashOpen) && (w.canGoBack() || shownPopup != null)) goBack() else moveTaskToBack(true)
    }

    private fun tabInfo(id: Int): JSONObject? {
        val w = tabs[id] ?: return null
        return JSONObject().put("id", id).put("url", w.url ?: "").put("title", w.title ?: "")
            .put("status", if (w.progress < 100) "loading" else "complete")
            .put("active", (shownPopup ?: SITE_ID) == id).put("windowId", id)
    }

    private fun emitUpdated(id: Int, change: JSONObject) {
        val info = tabInfo(id) ?: return
        if (change.has("url")) info.put("url", change.getString("url"))
        emitAll("updated", id.toString(), change.toString(), info.toString())
    }

    /** Silo 계정이 바뀌면 앞사람의 마이픽 로그인(쿠키)을 지우고 사이트를 처음부터 (태블릿은 쿠키가 하나뿐) */
    private fun onProfileChanged() {
        for (id in tabs.keys.filter { it != SITE_ID }) closeTab(id)
        CookieManager.getInstance().removeAllCookies {
            CookieManager.getInstance().flush()
            tabs[SITE_ID]?.apply { clearHistory(); loadUrl(HOME) }
        }
    }

    // ---------------------------------------------------------------- 앱 페이지 (패널, 테스트 화면)
    private val script by lazy { resources.openRawResource(R.raw.silo_platform).bufferedReader().use { it.readText() } }
    private val loader by lazy { WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build() }

    /** 앱 코드(assets)를 여는 웹뷰. 창구(silo_platform.js + SiloNative 다리)를 받는다. tabId: 테스트 화면이면 그 탭 번호, 패널이면 null */
    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun buildAppView(tabId: Int?): WebView {
        val web = SiloWebView(this)
        appViews[web] = tabId
        web.setBackgroundColor(if (tabId == null) Color.BLACK else Color.WHITE)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.allowFileAccess = false
        web.settings.mediaPlaybackRequiresUserGesture = true
        web.addJavascriptInterface(Bridge(web), "SiloNative")
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web, script, setOf(APP_ORIGIN))
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.toString().startsWith(APP_ORIGIN)) return false
                try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (_: Exception) {}
                return true
            }
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                // 오래된 웹뷰라 문서 시작 스크립트가 안 되면 여기서라도 (조금 늦을 수 있음)
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) view.evaluateJavascript(script, null)
                appViews[view]?.let { emitUpdated(it, JSONObject().put("status", "loading").put("url", url ?: "")) }
            }
            override fun onPageFinished(view: WebView, url: String?) {
                appViews[view]?.let { emitUpdated(it, JSONObject().put("status", "complete")); renderStrip() }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.d(TAG, "app: ${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                return true
            }
            // 테스트 화면의 "테스트 쪽 가져오기"·"내 원본 이미지" 파일 고르기
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                filePick?.onReceiveValue(null)
                filePick = callback
                return try { startActivityForResult(params.createIntent(), REQ_FILE); true } catch (_: Exception) { filePick = null; false }
            }
        }
        return web
    }

    @Deprecated("Activity.onActivityResult")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == REQ_FILE) {
            filePick?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            filePick = null
            return
        }
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
    }

    /** 테스트 화면을 왼쪽 칸의 탭으로 (이미 열려 있으면 그 탭으로) */
    private fun openAppTab(url: String): Int {
        appViews.entries.firstOrNull { it.value != null }?.let { (web, open) ->
            if (phone && !keeping) web.loadUrl(url) // 핸드폰: 늘 예시 고르는 첫 화면부터 (교정이 도는 동안은 그대로)
            showTab(open!!)
            return open
        }
        val id = nextTabId++
        val web = buildAppView(id)
        tabs[id] = web
        siteArea.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web.loadUrl(url)
        showTab(id)
        if (panelHidden) { panelHidden = false; applyLayout() }
        return id
    }

    private fun emitAll(name: String, vararg jsonArgs: String) {
        val js = "window.__siloNative&&window.__siloNative.emit(${JSONObject.quote(name)}${jsonArgs.joinToString("") { ",$it" }})"
        main.post { for (w in appViews.keys.toList()) w.evaluateJavascript(js, null) }
    }

    private fun resolve(owner: WebView, id: String, json: String) {
        main.post { owner.evaluateJavascript("window.__siloNative&&window.__siloNative.resolve(${JSONObject.quote(id)},true,$json)", null) }
    }

    private fun reject(owner: WebView, id: String, message: String) {
        main.post { owner.evaluateJavascript("window.__siloNative&&window.__siloNative.resolve(${JSONObject.quote(id)},false,${JSONObject.quote(message)})", null) }
    }

    /** 앱 페이지 사이 메시지(runtime.sendMessage): 답을 기다리는 것 */
    private class Pending(val owner: WebView, val callId: String, var left: Int)
    private val pendingMsgs = HashMap<String, Pending>()
    private var msgSeq = 0

    /** 앱 페이지의 창구(silo_platform.js)가 부르는 다리. owner = 부른 웹뷰 (답은 그 웹뷰로) */
    private inner class Bridge(private val owner: WebView) {
        @JavascriptInterface
        fun call(id: String, method: String, argsJson: String) {
            main.post {
                try { handle(owner, id, method, JSONArray(argsJson)) } catch (e: Exception) { reject(owner, id, e.message ?: e.toString()) }
            }
        }
        @JavascriptInterface
        fun respond(reqId: String, json: String) {
            main.post {
                val p = pendingMsgs[reqId] ?: return@post
                p.left--
                if (json != "null" || p.left <= 0) { pendingMsgs.remove(reqId); resolve(p.owner, p.callId, json) }
            }
        }
        @JavascriptInterface
        fun firstLoad(): Boolean { val first = !firstLoadDone; firstLoadDone = true; return first }
        @JavascriptInterface
        fun dockShift(): String = this@MainActivity.dockShift
        @JavascriptInterface
        fun phone(): Boolean = this@MainActivity.phone
        @JavascriptInterface
        fun wideReady(seq: Int) { main.post { if (owner === panel) openWide(seq) } }
        @JavascriptInterface
        fun layoutMode(json: String) {
            main.post {
                if (owner !== panel) return@post
                val m = try { JSONObject(json) } catch (_: Exception) { return@post }
                booting = false
                authOpen = m.optBoolean("auth")
                splashOpen = m.optBoolean("splash")
                val wide = m.optBoolean("wide")
                if (!wide) wideSeq++
                // 넓게 덮고 있다가 좁힐 때는 화면을 멈춰 둔 채로 바꿈 (closeWide). 그 밖에는 바로 배치
                if (!wide && wideOpen) closeWide() else applyLayout()
                if (wide && !wideOpen) {
                    // 마이픽 화면을 찍어 두고 패널을 넓힘 → 패널이 그 사진을 왼쪽에 흐리게 깔고 가운데 창을 올림
                    // 사진을 패널에 먼저 보내 다 그려 둔 뒤(wideReady) 넓힘. 거꾸로 하면 넓어진 칸이 잠깐 비어 번쩍임
                    val seq = ++wideSeq
                    snapSite { shot ->
                        if (seq != wideSeq) return@snapSite
                        val arg = JSONObject().put("shot", shot ?: JSONObject.NULL).toString()
                        panel.evaluateJavascript("Promise.resolve(window.__siloWideShot && window.__siloWideShot($arg)).then(() => SiloNative.wideReady($seq))", null)
                        main.postDelayed({ openWide(seq) }, 600) // 답이 없으면 그냥 넓힘
                    }
                }
            }
        }
    }

    private fun handle(owner: WebView, id: String, method: String, a: JSONArray) {
        val ok = { json: String -> resolve(owner, id, json) }
        val fail = { msg: String -> reject(owner, id, msg) }
        when (method) {
            "storage.get" -> ok(store.get(a.getString(0), a.opt(1)).toString())
            "storage.set" -> {
                val area = a.getString(0)
                val items = a.getJSONObject(1)
                val before = store.localString("activeProfileId")
                val changes = store.set(area, items)
                ok("null")
                if (changes.length() > 0) emitAll("storage", changes.toString(), JSONObject.quote(area))
                if (area == "local" && items.has("activeProfileId")) {
                    val after = store.localString("activeProfileId")
                    if (before.isNotEmpty() && after != before) onProfileChanged()
                }
            }
            "storage.remove" -> {
                val area = a.getString(0)
                val changes = store.remove(area, a.opt(1))
                ok("null")
                if (changes.length() > 0) emitAll("storage", changes.toString(), JSONObject.quote(area))
            }
            "storage.clear" -> {
                val area = a.getString(0)
                val changes = store.clear(area)
                ok("null")
                if (changes.length() > 0) emitAll("storage", changes.toString(), JSONObject.quote(area))
            }
            "tabs.query" -> {
                val q = a.optJSONObject(0) ?: JSONObject()
                val out = JSONArray()
                for (tid in tabs.keys) {
                    val info = tabInfo(tid) ?: continue
                    if (q.has("active") && q.optBoolean("active") != info.optBoolean("active")) continue
                    out.put(info)
                }
                ok(out.toString())
            }
            "tabs.get" -> tabInfo(a.optInt(0))?.let { ok(it.toString()) } ?: fail("No tab with id: ${a.opt(0)}.")
            "tabs.getCurrent" -> ok(appViews[owner]?.let { tabInfo(it)?.toString() } ?: "null")
            "tabs.update" -> {
                val tid = a.optInt(0)
                if (a.optJSONObject(1)?.optBoolean("active") == true) showTab(tid)
                tabInfo(tid)?.let { ok(it.toString()) } ?: fail("No tab with id: $tid.")
            }
            "tabs.create" -> {
                val url = a.optJSONObject(0)?.optString("url") ?: ""
                if (!url.startsWith(APP_ORIGIN)) return fail("앱 안의 화면만 열 수 있어요.")
                ok(tabInfo(openAppTab(url))!!.toString())
            }
            "runtime.send" -> {
                val targets = appViews.keys.filter { it !== owner }
                if (targets.isEmpty()) return ok("null")
                val reqId = "m${++msgSeq}"
                pendingMsgs[reqId] = Pending(owner, id, targets.size)
                val js = "window.__siloNative&&window.__siloNative.emit('message',${a.opt(0) ?: "null"},{\"id\":\"silo\"},${JSONObject.quote(reqId)})"
                for (w in targets) w.evaluateJavascript(js, null)
                main.postDelayed({ pendingMsgs.remove(reqId)?.let { resolve(it.owner, it.callId, "null") } }, 120_000)
            }
            // 이 기기에 저장한 로그인 (Vault.kt). 패널만 쓸 수 있음
            "vault.get" -> if (owner !== panel) fail("권한 없음") else ok(vault.get()?.let { JSONObject.quote(it) } ?: "null")
            "vault.set" -> if (owner !== panel) fail("권한 없음") else try { vault.set(a.optString(0)); ok("null") } catch (e: Exception) { fail("안전 저장소에 쓰지 못했어요: ${e.message}") }
            "mypick.check" -> ok("true")
            "run.keep" -> if (owner !== panel) fail("권한 없음") else { keepRunning(a.optBoolean(0), a.optString(1, ""), a.optBoolean(2)); ok("null") }
            "run.note" -> if (owner !== panel) fail("권한 없음") else { if (keeping) RunService.updateNote(this, a.optString(0, "")); ok("null") }
            "wake.get" -> ok(JSONObject().put("on", WakeAlarm.isOn(this))
                .put("times", org.json.JSONArray(WakeAlarm.times(this).map { JSONObject().put("hour", it.first).put("minute", it.second) }))
                .put("overlay", Settings.canDrawOverlays(this)).put("fullScreen", canFullScreen()).toString())
            "wake.set" -> if (owner !== panel) fail("권한 없음") else {
                val o = a.optJSONObject(0) ?: JSONObject()
                val on = o.optBoolean("on")
                val ts = o.optJSONArray("times")
                WakeAlarm.set(this, on, (0 until (ts?.length() ?: 0)).mapNotNull { i ->
                    ts?.optJSONObject(i)?.let { it.optInt("hour", 19).coerceIn(0, 23) to it.optInt("minute", 0).coerceIn(0, 59) }
                })
                // 뒤에 있을 때 화면을 열려면 "다른 앱 위에 표시" 허락이 필요 (한 번)
                if (on && !Settings.canDrawOverlays(this)) {
                    try { startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))) } catch (_: Exception) {}
                } else if (on && !canFullScreen()) {
                    // 화면 열기가 막혔을 때 대신 잠금 화면에서 여는 전체 화면 알림 (안드로이드 14부터 따로 허락)
                    try { startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:$packageName"))) } catch (_: Exception) {}
                }
                if (on) askNotifyOnce()
                ok("null")
            }
            "wake.launched" -> { val w = wakePending; wakePending = false; ok(if (w) "true" else "false") }
            // 핸드폰 (app/lib/phone.js)
            "site.place" -> if (owner !== panel) fail("권한 없음") else { placeSite(a.optJSONObject(0)); ok("null") }
            "site.back" -> if (owner !== panel) fail("권한 없음") else { goBack(); ok("null") }
            "site.reload" -> if (owner !== panel) fail("권한 없음") else { reloadCurrent(); ok("null") }
            "site.script" -> if (owner !== panel) fail("권한 없음") else {
                val src = a.optString(0, "")
                if (src != siteScript) { siteScript = src; for (w in tabs.values) if (!appViews.containsKey(w)) addSiteScript(w) }
                if (readyVersion.isNotEmpty()) emitAll("update", JSONObject.quote(readyVersion))
                ok("null")
            }
            "update.install" -> if (owner !== panel) fail("권한 없음") else { installUpdate(); ok("null") }
            "site.eval" -> evalInSite(a.optInt(0), a.getString(1), a.optLong(2), a.optLong(3), ok, fail)
            else -> fail("모르는 기능: $method")
        }
    }

    // ---------------------------------------------------------------- 편집 화면에서 스크립트 실행
    /**
     * 사이트 탭에서 스크립트를 delayMs 뒤에 한 번 실행하고, 그 값을 그대로 답한다: {"v": 값}.
     * 웹뷰는 쪽이 넘어가는 순간(쪽마다 페이지 틀 RenderFrameHost 를 새로 만듦: RenderDocument)에 보낸 실행의
     * 답(콜백)을 말없이 버린다. 그래서 waitMs 안에 답이 없으면 {"lost": true}로 답하고, 늦게 온 답은 버린다.
     * app/lib/page.js 함수 실행(결과를 페이지에 적어 두고 0.1초마다 읽기, 다시 묻기, 쪽 넘어감 판단)은
     * 창구(res/raw/silo_platform.js)가 이걸로 한다. 예전에는 여기서 0.1초마다 물었는데, 답을 한 번 잃어버리면
     * 다음 물음이 끊겨 자동 모드가 "편집기에 넣는 중"에서 영영 멈췄다.
     */
    private fun evalInSite(tabId: Int, script: String, delayMs: Long, waitMs: Long, ok: (String) -> Unit, fail: (String) -> Unit) {
        main.postDelayed({
            val web = tabs[tabId] ?: return@postDelayed fail("No tab with id: $tabId.")
            var answered = false
            val answer = { json: String -> if (!answered) { answered = true; ok(json) } }
            web.evaluateJavascript(script) { raw -> answer("{\"v\":${raw ?: "null"}}") }
            main.postDelayed({ answer("{\"lost\":true}") }, waitMs.coerceIn(200L, 60_000L))
        }, delayMs.coerceIn(0L, 60_000L))
    }

    // ---------------------------------------------------------------- 앱을 내려도 교정 계속 (RunService.kt, SiloWebView.kt)
    private var keeping = false
    private var resumed = false
    private var askedNotify = false

    /**
     * 패널이 교정을 시작하면 on=true, 끝나거나 멈추면 on=false (doneText: 끝난 이유, 앱을 내려 둔 상태면 알림으로.
 * alarm: 자동 모드가 끝났음 → 화면을 보고 있어도 소리·진동 알림).
     * 켜는 동안: 알림줄 "Silo 교정 중" 서비스, 웹뷰가 가려져도 보이는 것처럼, 웹뷰 렌더러를 가려져도 중요하게.
     */
    private fun keepRunning(on: Boolean, doneText: String, alarm: Boolean = false) {
        if (on == keeping) return
        keeping = on
        SiloWebView.keepVisible = on
        if (phone) layerTabs()
        if (!on) root.post { fitDevice() }
        val views = tabs.values + appViews.keys
        for (w in views) {
            // 웹뷰의 화면 그리기 프로세스(렌더러)가 가려졌을 때 우선순위를 낮추지 않게 (안 그러면 시스템이 얼리거나 끔)
            w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, !on)
            (w as? SiloWebView)?.resync()
        }
        val svc = Intent(this, RunService::class.java)
        if (on) {
            RunService.note = ""
            askNotifyOnce()
            try { startForegroundService(svc) } catch (e: Exception) { Log.w("Silo", "교정 중 서비스 시작 못 함", e) }
        } else {
            stopService(svc)
            // 앱을 내려 둔 사이 끝났거나, 자동 모드가 끝났으면(화면을 보고 있어도) 소리·진동으로 알림
            if (doneText.isNotBlank() && (!resumed || alarm)) RunService.doneNotice(this, doneText, foreground = resumed)
        }
    }

    /** 안드로이드 13부터 알림을 띄우려면 한 번 허락받아야 함 (거절해도 교정은 계속 돎, 알림만 안 보임) */
    private fun askNotifyOnce() {
        if (askedNotify || Build.VERSION.SDK_INT < 33) return
        askedNotify = true
        if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 77)
        }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        // 돌아왔으면 "교정 끝" 알림은 치움 (화면에 결과가 보이므로)
        getSystemService(android.app.NotificationManager::class.java).cancel(RunService.NOTICE_DONE)
    }

    // ---------------------------------------------------------------- 수명
    override fun onPause() {
        super.onPause()
        resumed = false
        store.flush()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        if (keeping) { SiloWebView.keepVisible = false; stopService(Intent(this, RunService::class.java)) }
        for (w in tabs.values) w.destroy()
        panel.destroy()
        super.onDestroy()
    }

    @Suppress("unused")
    private fun openExternal(url: String) = try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
}
