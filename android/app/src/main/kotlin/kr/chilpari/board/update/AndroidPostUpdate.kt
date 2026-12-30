package kr.chilpari.board.update

import android.content.Context
import android.content.Intent
import android.util.Log
import java.io.File
import kr.chilpari.board.BuildConfig
import kr.chilpari.board.MainActivity
import kr.chilpari.board.settings.PollerSettingsResult
import kr.chilpari.board.settings.SettingsStores

/**
 * 업데이트 뒤 확인 문구의 Android 쪽(얇은 글루). 규칙은 [PostUpdateRules]에 있다.
 * 기록은 기기 안 noBackup 파일 하나(versionCode·버전 이름·시각만, 학교 정보·토큰 없음).
 */
object AndroidPostUpdate {
    private const val FILE = "app_version.json"
    private const val TAG = "ChilpariUpdate"
    private val lock = Any()

    private fun file(context: Context) = File(context.noBackupFilesDir, FILE)

    private fun read(context: Context): AppVersionRecord = try {
        AppVersionRecord.decode(file(context).takeIf { it.isFile }?.readText())
    } catch (e: Exception) {
        AppVersionRecord()
    }

    private fun write(context: Context, r: AppVersionRecord) {
        try {
            file(context).writeText(r.encode())
        } catch (e: Exception) {
            Log.i(TAG, "record write failed kind=${e.javaClass.simpleName}")
        }
    }

    /** 패키지 관리자의 '마지막 업데이트 시각'(처음 설치 뒤 바뀐 적이 있을 때만). */
    private fun packageUpdatedAt(context: Context): Long? = try {
        val pi = context.packageManager.getPackageInfo(context.packageName, 0)
        pi.lastUpdateTime.takeIf { it > pi.firstInstallTime }
    } catch (e: Exception) {
        null
    }

    /** 앱이 켜질 때마다(수신기·서비스·화면) 부른다. 업데이트를 보면 확인 문구를 남기고 그 문구를 돌려준다. */
    fun sync(context: Context): UpdateAnnouncement? {
        val app = context.applicationContext
        synchronized(lock) {
            val now = System.currentTimeMillis()
            val before = read(app)
            val after = PostUpdateRules.sync(before, BuildConfig.VERSION_CODE, BuildConfig.VERSION_NAME, now, packageUpdatedAt(app))
            if (after != before) write(app, after)
            if (after.pendingName != null && after.pendingName != before.pendingName) Log.i(TAG, "updated to=${after.pendingName}")
            return PostUpdateRules.pending(after, now)
        }
    }

    /** 칠판 화면이 보일 문구(없으면 null). */
    fun pending(context: Context): UpdateAnnouncement? = synchronized(lock) {
        PostUpdateRules.pending(read(context.applicationContext), System.currentTimeMillis())
    }

    /** 문구를 보였다. 다시 보이지 않는다. */
    fun markShown(context: Context) {
        val app = context.applicationContext
        synchronized(lock) { write(app, PostUpdateRules.cleared(read(app))) }
    }

    /** 이 앱의 [새 버전 설치](PackageInstaller 세션)로 설치됐는가. 설치를 시작한 앱이 이 앱 자신이면 참. */
    fun installedBySelf(context: Context): Boolean = try {
        val src = context.packageManager.getInstallSourceInfo(context.packageName)
        src.initiatingPackageName == context.packageName || src.installingPackageName == context.packageName
    } catch (e: Exception) {
        false
    }

    /**
     * `MY_PACKAGE_REPLACED`(새 판의 코드가 받는다). 기록을 맞추고, 이 앱이 스스로 설치한 업데이트면 칠판 화면을 다시 띄운다.
     * 백그라운드에서 화면을 여는 것을 시스템이 막으면(다른 앱 위에 표시 권한이 없을 때 등) 조용히 끝나고, 문구는 다음에 칠판 화면이 열릴 때 보인다.
     */
    fun onPackageReplaced(context: Context) {
        val app = context.applicationContext
        val announcement = sync(app)
        val self = installedBySelf(app)
        val configured = SettingsStores.create(app).readForPoller() is PollerSettingsResult.Ok
        val relaunch = PostUpdateRules.shouldRelaunch(self, configured, announcement)
        Log.i(TAG, "package replaced self=$self configured=$configured announce=${announcement != null} relaunch=$relaunch")
        if (!relaunch) return
        try {
            app.startActivity(Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
        } catch (e: Exception) {
            Log.i(TAG, "relaunch failed kind=${e.javaClass.simpleName}")
        }
    }
}

/**
 * 호출 화면이 떠 있는가(프로세스 안 하나). 화면이 `setCallVisible`로 알린 값을 호스트가 옮겨 둔다.
 * 업데이트 확인 문구와 알림음이 호출 중에 나오지 않게 칠판 화면이 읽는다.
 */
object CallScreen {
    @Volatile
    var visible: Boolean = false
}
