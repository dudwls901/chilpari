package kr.chilpari.board.host

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.view.View
import android.view.ViewGroup
import kr.chilpari.board.R
import kr.chilpari.board.net.BoardLog
import kr.chilpari.board.pairing.PairingActivity

/**
 * 앱 화면(MainActivity)이 앞에 있을 때 WebView를 붙일 틀을 서비스에 건네는 자리(얇은 글루, 같은 프로세스, 메인 스레드 전용).
 * 서비스는 [setListener]로 '앞/뒤가 바뀌었다'를 받아 [HostController.refresh]를 부른다.
 */
object ActivitySlot {
    private var container: ViewGroup? = null
    private var listener: (() -> Unit)? = null
    private val readiness = ActivityReadiness()

    /** 지금 앞에서 보이는 틀. 앞이 아니면 null. */
    fun container(): ViewGroup? = container

    fun onResumed(c: ViewGroup) {
        container = c
        readiness.onResume()
        listener?.invoke()
    }

    fun onPaused(c: ViewGroup) {
        if (container === c) container = null
        readiness.onPause()
        listener?.invoke()
    }

    /**
     * 틀이 창에 붙고 보이게 된 뒤에 부른다(#122). 앱을 처음 띄운 직후의 `onResume`에서는 틀이 아직 창에 붙기 전이라
     * [ActivityWebViewPort.inFront]가 거짓이고, 그때 한 번 돈 `reconcile`은 다시 돌지 않는다. 붙은 뒤에 한 번 더 알린다.
     * 틀의 상태(보임·창 가시성)가 자리 잡도록 한 번 미룬다. 미루는 사이 앱이 뒤로 갔으면 알리지 않는다.
     */
    fun onWindowReady(c: ViewGroup) {
        c.post {
            if (container === c && readiness.onWindowReady()) listener?.invoke()
        }
    }

    /** 서비스가 시작될 때 건다. 이미 앞에 있는 화면이 있으면 곧바로 알린다. 서비스가 끝나면 null로 푼다. */
    fun setListener(l: (() -> Unit)?) {
        listener = l
        if (l != null && container != null) l()
    }
}

/**
 * 앱 화면이 앞에 있는 동안 '창이 준비됨' 알림을 서비스에 한 번 더 줄지 정한다(Android 클래스 없음, JVM 시험).
 * 앞에 있을 때(resume 뒤, pause 전)만 알린다. 앞이 아니면 알려도 호스트가 할 일이 없다.
 */
class ActivityReadiness {
    private var resumed = false

    fun onResume() { resumed = true }

    fun onPause() { resumed = false }

    /** 창이 준비됐다. 서비스에 알려야 하면 true. */
    fun onWindowReady(): Boolean = resumed
}

/**
 * [ActivityPort]의 Android 구현. 앞에서 보인다는 것은 틀이 창에 붙어 있고(`isAttachedToWindow`), 보이며(`isShown`),
 * 창이 가려지지 않았다는 뜻이다(`windowVisibility`). 호스트가 쥔 WebView를 그 틀에 붙였다 뗀다.
 */
class ActivityWebViewPort(private val host: OverlayWebViewHost) : ActivityPort {
    override fun inFront(): Boolean {
        val c = ActivitySlot.container() ?: return false
        return c.isAttachedToWindow && c.isShown && c.windowVisibility == View.VISIBLE
    }

    override fun attach(): Boolean {
        val c = ActivitySlot.container() ?: return false
        return host.attachInto(c)
    }

    override fun detach() = host.detachFromContainer()

    override fun requestVisualState(onDrawn: () -> Unit) = host.requestVisualStateInContainer(onDrawn)
}

/**
 * [SettingsOpener]의 Android 구현. 알림에는 연결 설정 화면을 여는 PendingIntent만 있고 호출 내용·이름은 없다.
 * 어느 화면을 열지는 [PairingActivity.setupIntent]가 정한다(bad_token이면 QR 다시 연결, 연결 없음이면 QR 처음 연결, 아니면 연결 설정).
 * 알림은 설정 화면이 열릴 때 [cancelNotification]으로 지운다.
 */
class AndroidSettingsOpener(private val context: Context, private val log: BoardLog) : SettingsOpener {
    override fun startDirect() {
        try {
            context.startActivity(PairingActivity.setupIntent(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            log.log("open settings direct failed kind=${e.javaClass.simpleName}")
        }
    }

    override fun postNotification() {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        try {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.host_open_settings_channel), NotificationManager.IMPORTANCE_HIGH),
            )
            val tap = PendingIntent.getActivity(
                context,
                0,
                PairingActivity.setupIntent(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val n = android.app.Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(context.getString(R.string.host_open_settings_title))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build()
            nm.notify(NOTIFICATION_ID, n)
        } catch (e: Exception) {
            log.log("open settings notify failed kind=${e.javaClass.simpleName}")
        }
    }

    override fun notificationsAllowed(): Boolean {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return false
        return nm.areNotificationsEnabled() // Android 13 이상의 알림 권한 거부도 여기서 거짓이 된다
    }

    companion object {
        private const val CHANNEL = "open_settings"
        private const val NOTIFICATION_ID = 7803

        /** 설정 화면이 열렸다. 남은 '연결 설정 열기' 알림을 지운다. */
        fun cancelNotification(context: Context) {
            context.getSystemService(NotificationManager::class.java)?.cancel(NOTIFICATION_ID)
        }
    }
}
