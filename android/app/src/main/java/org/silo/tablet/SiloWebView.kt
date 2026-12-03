package org.silo.tablet

import android.content.Context
import android.view.View
import android.webkit.WebView

/**
 * 앱의 모든 웹뷰(마이픽 사이트, 편집 화면, 패널).
 *
 * 앱이 화면에서 내려가면 웹뷰는 "안 보이는 페이지"가 되고, 크롬은 안 보이는 페이지의 타이머를
 * 1초, 몇 분 뒤엔 1분에 한 번으로 늦춘다. 그러면 0.1초마다 확인하는 교정이 사실상 멈춘다.
 * 교정이 도는 동안(keepVisible)만 창이 가려져도 "보이는 중"으로 알려 이 늦춤을 막는다.
 * 교정이 끝나면 실제 상태로 되돌린다 (resync).
 */
class SiloWebView(ctx: Context) : WebView(ctx) {
    private var realVisibility = View.VISIBLE

    // 교정 중에 새로 열린 창(편집 화면 등)도 처음부터 가려져도 중요하게
    init { if (keepVisible) setRendererPriorityPolicy(RENDERER_PRIORITY_IMPORTANT, false) }

    override fun onWindowVisibilityChanged(visibility: Int) {
        realVisibility = visibility
        super.onWindowVisibilityChanged(if (keepVisible) View.VISIBLE else visibility)
    }

    fun resync() = super.onWindowVisibilityChanged(if (keepVisible) View.VISIBLE else realVisibility)

    companion object {
        @Volatile var keepVisible = false
    }
}
