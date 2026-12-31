package kr.chilpari.board

import android.app.Activity
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import kr.chilpari.board.boot.ActivityRevive
import kr.chilpari.board.host.ActivitySlot
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SettingsStores
import kr.chilpari.board.pairing.PairingActivity
import kr.chilpari.board.ui.PermissionSetupActivity
import kr.chilpari.board.speech.AudioTrackTone
import kr.chilpari.board.speech.ToneSynth
import kr.chilpari.board.update.AndroidPostUpdate
import kr.chilpari.board.update.AndroidUpdater
import kr.chilpari.board.update.AnnounceAction
import kr.chilpari.board.update.CallScreen
import kr.chilpari.board.update.PostUpdateRules

/**
 * 앱 화면. 이 화면이 앞에 있는 동안은 오버레이 권한과 상관없이 서비스가 쥔 보드 화면(WebView)을 이 틀에 붙여
 * 대기 화면과 호출을 띄운다(spec-poc2 3-4). 뒤로 가면 권한이 있을 때 오버레이 창이 이어받는다.
 * 테마는 제목 막대 없는 전체 화면(`Theme.Chilpari.Board`).
 * 연결 설정이 없거나 읽을 수 없으면 칠판 QR 연결 화면(학교 고르기부터)을 연다. 연결 코드는 그 화면의 예비 길이다.
 */
class MainActivity : Activity() {
    private lateinit var frame: FrameLayout
    private lateinit var notice: TextView
    private lateinit var stuck: kr.chilpari.board.ui.PageStuckPanel
    private lateinit var offlineExam: kr.chilpari.board.ui.OfflineExamView
    private val main = Handler(Looper.getMainLooper())
    private var tone: AudioTrackTone? = null
    private val announceTick = Runnable { announceIfDue() }
    private val hideNotice = Runnable { notice.visibility = View.GONE }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 보드 화면(WebView)을 붙이는 틀과, 그 위에 잠깐 뜨는 업데이트 확인 문구. WebView는 틀 안에만 붙으므로 문구를 가리지 않는다.
        val root = FrameLayout(this)
        frame = FrameLayout(this)
        root.addView(frame, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // 보드 화면이 15초 안에 뜨지 않으면 빈 화면 대신 보이는 안내(PageWatch). WebView 위, 업데이트 문구 아래
        stuck = kr.chilpari.board.ui.PageStuckPanel(
            this,
            onRetry = {
                stuck.hide()
                kr.chilpari.board.host.PageHealthSlot.retry?.invoke()
            },
            onSettings = { startActivity(PairingActivity.setupIntent(this)) },
        )
        root.addView(stuck, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // 시험 날 인터넷을 꺼서 보드 화면이 뜨지 않으면, 저장해 둔 시험 화면을 안내 대신 보인다(시험 화면 2판, design-board-pages 7-5)
        offlineExam = kr.chilpari.board.ui.OfflineExamView(
            this,
            onRetry = {
                offlineExam.hide()
                kr.chilpari.board.host.PageHealthSlot.retry?.invoke()
            },
            onSettings = { startActivity(PairingActivity.setupIntent(this)) },
        )
        root.addView(offlineExam, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        notice = buildNotice()
        root.addView(notice, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = dp(40) })
        setContentView(root)
        // 업데이트 뒤 첫 실행이면 확인 문구를 남긴다(버전이 정말 올라갔을 때만, PostUpdateRules)
        AndroidPostUpdate.sync(this)
        // 처음 띄운 직후의 onResume에서는 틀이 아직 창에 붙기 전이다. 붙은 뒤에 서비스에 한 번 더 알린다(#122).
        frame.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = ActivitySlot.onWindowReady(frame)

            override fun onViewDetachedFromWindow(v: View) {}
        })
        // 앱 프로세스가 죽은 뒤 시스템이 서비스 재시작을 취소하고 화면만 띄운 경우, 서비스를 다시 시작한다(#123).
        ActivityRevive.run(this)
        // 연결이 없으면 칠판 QR 연결부터(연결이 끝나면 그 화면이 권한 화면을 거쳐 온다). 연결돼 있는데 빠진 권한이 있으면
        // 권한 화면을 한 번 보인다(알림·다른 앱 위에 표시·배터리, [나중에] 가능). 화면이 다시 만들어질 때(회전 등)는 다시 띄우지 않는다.
        if (savedInstanceState == null) {
            if (SettingsStores.create(applicationContext).readForPoller() !is PollerSettingsResult.Ok) {
                startActivity(PairingActivity.intent(this))
            } else {
                if (PermissionSetupActivity.needed(this)) startActivity(PermissionSetupActivity.intent(this))
                // 하루 한 번 새 앱 버전이 있는지 조용히 확인해 기록만 남긴다(창·알림 없음, 설치 안 함). 연결 설정 화면이 보인다.
                AndroidUpdater.checkQuietlyIfDue(this)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        ActivitySlot.onResumed(frame)
        kr.chilpari.board.host.PageHealthSlot.setListener { showPageHealth(it) }
    }

    /**
     * 보드 화면이 뜨지 않았으면(STUCK) 안내를 덮고, 뜨면 걷는다. 이 칠판의 시험 화면 스냅숏이 오늘 쓸 만하면 안내 대신
     * 오프라인 시험 화면을 보인다(인터넷을 끈 시험 시간). 학교 서버 화면은 뒤에서 계속 다시 읽고(LoadRetry), 뜨면 둘 다 걷는다.
     */
    private fun showPageHealth(state: kr.chilpari.board.host.PageHealth) {
        if (state != kr.chilpari.board.host.PageHealth.STUCK) {
            offlineExam.hide()
            return stuck.hide()
        }
        val s = try { SettingsStores.create(applicationContext).readForScreen() } catch (e: Exception) { null }
        val html = offlineExamHtml(s?.grade, s?.klass)
        if (html != null) {
            stuck.hide()
            offlineExam.show(html)
            return
        }
        offlineExam.hide()
        stuck.show(s?.grade, s?.klass, kr.chilpari.board.host.currentWebViewPackage(), kr.chilpari.board.host.currentWebViewVersion())
    }

    /** 오늘 보일 시험 화면 스냅숏이 있으면 APK 안 페이지에 끼운 HTML, 없으면 null. 실패는 모두 null(안내 화면으로). */
    private fun offlineExamHtml(grade: Long?, klass: Long?): String? = try {
        val c = java.util.Calendar.getInstance()
        val today = kr.chilpari.board.host.OfflineExamPage.ymd(c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH) + 1, c.get(java.util.Calendar.DAY_OF_MONTH))
        val snap = kr.chilpari.board.settings.ExamSnapshotStores.create(applicationContext).read()
        if (!kr.chilpari.board.bridge.ExamSnapshotRules.usable(snap, grade, klass, today)) {
            null
        } else {
            val template = assets.open(kr.chilpari.board.host.OfflineExamPage.ASSET).bufferedReader(Charsets.UTF_8).use { it.readText() }
            kr.chilpari.board.host.OfflineExamPage.html(template, snap!!)
        }
    } catch (e: Exception) {
        null
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            ActivitySlot.onWindowReady(frame)
            // 권한 화면 등이 위에 있지 않고 이 화면이 정말 보일 때 확인 문구를 본다
            main.removeCallbacks(announceTick)
            main.postDelayed(announceTick, ANNOUNCE_DELAY_MS)
        }
    }

    override fun onPause() {
        main.removeCallbacks(announceTick)
        ActivitySlot.onPaused(frame)
        kr.chilpari.board.host.PageHealthSlot.setListener(null)
        offlineExam.hide()
        super.onPause()
    }

    override fun onDestroy() {
        main.removeCallbacks(announceTick)
        main.removeCallbacks(hideNotice)
        tone?.stop()
        tone = null
        super.onDestroy()
    }

    /**
     * 업데이트 확인 문구(2026-12-30 현장: 업데이트가 끝나도 아무 표시가 없었다). 창·알림이 아니라 이 화면 위의 글 한 줄이고 몇 초 뒤 사라진다.
     * 호출 화면이 떠 있으면 문구도 소리도 내지 않고 닫힐 때까지 기다린다. 한 번 보이면 다시 보이지 않는다.
     */
    private fun announceIfDue() {
        if (isFinishing || isDestroyed || !hasWindowFocus()) return
        val pending = AndroidPostUpdate.pending(this)
        when (PostUpdateRules.action(pending, CallScreen.visible)) {
            AnnounceAction.NONE -> Unit
            AnnounceAction.WAIT -> main.postDelayed(announceTick, ANNOUNCE_RETRY_MS)
            AnnounceAction.SHOW_WITH_CHIME -> {
                val name = pending?.versionName ?: return
                AndroidPostUpdate.markShown(this)
                notice.text = getString(R.string.update_done_notice, name)
                notice.visibility = View.VISIBLE
                notice.announceForAccessibility(notice.text)
                main.removeCallbacks(hideNotice)
                main.postDelayed(hideNotice, PostUpdateRules.SHOW_MS)
                chime()
            }
        }
    }

    private fun chime() {
        try {
            val t = tone ?: AudioTrackTone(ToneSynth.updatePcm()).also { tone = it }
            t.play()
        } catch (e: Exception) {
            // 소리를 못 내도 문구는 보인다
        }
    }

    private fun buildNotice(): TextView = TextView(this).apply {
        visibility = View.GONE
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(getColor(R.color.cp_acc_ink))
        gravity = Gravity.CENTER
        setPadding(dp(32), dp(18), dp(32), dp(18))
        background = GradientDrawable().apply {
            cornerRadius = dp(40).toFloat()
            setColor(getColor(R.color.cp_ok))
        }
        elevation = dp(8).toFloat()
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private companion object {
        /** 화면이 자리 잡고 보드 화면이 붙을 틈. */
        const val ANNOUNCE_DELAY_MS = 800L

        /** 호출 화면이 닫혔는지 다시 보는 간격. */
        const val ANNOUNCE_RETRY_MS = 2_000L
    }
}
