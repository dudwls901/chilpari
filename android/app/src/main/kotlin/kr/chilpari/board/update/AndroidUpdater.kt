package kr.chilpari.board.update

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.provider.Settings
import java.io.File
import java.util.concurrent.Executors
import kr.chilpari.board.BuildConfig

/**
 * 앱 새 버전 설치의 Android 쪽(얇은 글루). 규칙은 [UpdateMachine]·[UpdateRules]·[ReleaseHttp]에 있다.
 *
 * 설치는 PackageInstaller 세션으로 한다(FileProvider + ACTION_VIEW가 아니라): 파일을 다른 앱에 내보이지 않고(제공자·URI 권한 없음),
 * 취소·서명 충돌·저장 공간 부족 같은 결과를 상태 값으로 돌려받아 쉬운 말로 보일 수 있으며, `ACTION_INSTALL_PACKAGE`는 API 29부터
 * 쓰지 말라고 된 길이기 때문이다. 시스템 설치 확인 화면은 그대로 뜬다(사람이 [설치]를 눌러야 한다).
 */
object AndroidUpdater {
    private const val DIR = "update"
    private const val APK_NAME = "chilpari-board.apk"
    private const val MEMO_FILE = "update_check.json"

    val currentCode: Int get() = BuildConfig.VERSION_CODE

    /**
     * 시험판이라 덮어 설치할 수 없는가. 업데이트 시험(debug 빌드에 가짜 최신판 폴더를 넣어 만든 것, tools/android/update-e2e.sh)은
     * 두 APK가 같은 debug 서명이라 설치할 수 있으므로 시험판으로 보지 않는다. release는 늘 거짓.
     */
    val debugBuild: Boolean get() = BuildConfig.DEBUG && BuildConfig.RELEASE_BASE_OVERRIDE.isEmpty()

    /** 최신판을 받을 곳. 보통 공개 GitHub Release([ReleaseSource.BASE_URL]). debug 업데이트 시험만 이 Mac의 루프백. */
    fun http(): ReleaseHttp {
        val override = BuildConfig.RELEASE_BASE_OVERRIDE
        return if (override.isEmpty()) ReleaseHttp() else ReleaseHttp(base = override, allowLocalCleartext = BuildConfig.DEBUG)
    }

    fun canInstall(context: Context): Boolean = try {
        context.packageManager.canRequestPackageInstalls()
    } catch (e: Exception) {
        false
    }

    /** 이 앱의 '출처를 알 수 없는 앱 설치' 설정 화면. 이 기기에 없으면 false. */
    fun openPermissionScreen(activity: Activity): Boolean = try {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
        true
    } catch (e: ActivityNotFoundException) {
        false
    } catch (e: SecurityException) {
        false
    }

    /** 받은 APK를 두는 곳(앱 캐시, 다른 앱에 보이지 않는다). */
    fun apkFile(context: Context): File = File(File(context.cacheDir, DIR), APK_NAME)

    /** sha256이 맞은 파일이 이 앱의 그 판인지 APK 안의 패키지 이름·versionCode로 한 번 더 본다. */
    fun archiveMatches(context: Context, file: File, info: ReleaseInfo): Boolean {
        val pi = try {
            context.packageManager.getPackageArchiveInfo(file.path, 0)
        } catch (e: Exception) {
            null
        }
        return UpdateRules.apkMatches(context.packageName, currentCode, info, pi?.packageName, pi?.longVersionCode)
    }

    /** 받고 확인까지(백그라운드 스레드에서 부른다). */
    fun downloadAndVerify(context: Context, info: ReleaseInfo, http: ReleaseHttp = http()): DownloadResult {
        val file = apkFile(context)
        file.delete()
        val r = http.download(info, file)
        if (r != DownloadResult.OK) return r
        if (!archiveMatches(context, file, info)) {
            file.delete()
            return DownloadResult.WRONG_APK
        }
        return DownloadResult.OK
    }

    /**
     * 설치 세션을 열어 APK를 넘기고 commit한다(백그라운드 스레드). 결과는 [InstallResultReceiver]로 온다.
     * 사람 확인이 필요하면 시스템이 확인 화면 Intent를 보내고, 받은 쪽이 띄운다. 넘긴 뒤 캐시 파일은 지운다.
     */
    fun commitInstall(context: Context, file: File): Boolean {
        val installer = context.packageManager.packageInstaller
        var sessionId = -1
        return try {
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(context.packageName)
                setSize(file.length())
                // 사람 확인을 건너뛰는 권한(UPDATE_PACKAGES_WITHOUT_USER_ACTION)을 두지 않으므로 늘 시스템 설치 확인 화면을 거친다
            }
            sessionId = installer.createSession(params)
            installer.openSession(sessionId).use { session ->
                session.openWrite(APK_NAME, 0, file.length()).use { out ->
                    file.inputStream().use { it.copyTo(out, 64 * 1024) }
                    session.fsync(out)
                }
                val intent = Intent(context, InstallResultReceiver::class.java).setPackage(context.packageName)
                // 설치기가 결과 값을 채워 넣어야 하므로 MUTABLE(대상이 이 앱의 명시적 수신기라 다른 앱이 바꿔 쓸 곳이 없다).
                val pending = PendingIntent.getBroadcast(context, sessionId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                session.commit(pending.intentSender)
            }
            file.delete()
            true
        } catch (e: Exception) {
            if (sessionId >= 0) try {
                installer.abandonSession(sessionId)
            } catch (ignored: Exception) {
            }
            file.delete()
            false
        }
    }

    // ---- 조용한 하루 한 번 확인 ----

    private fun memoFile(context: Context) = File(context.noBackupFilesDir, MEMO_FILE)

    fun readMemo(context: Context): UpdateMemo? = try {
        memoFile(context).takeIf { it.isFile }?.readText()?.let { UpdateMemo.decode(it) }
    } catch (e: Exception) {
        null
    }

    fun writeMemo(context: Context, memo: UpdateMemo) {
        try {
            memoFile(context).writeText(memo.encode())
        } catch (e: Exception) {
            // 못 적으면 다음에 다시 확인한다
        }
    }

    private val quiet = Executors.newSingleThreadExecutor { r -> Thread(r, "chilpari-update-check").apply { isDaemon = true; priority = Thread.MIN_PRIORITY } }

    /**
     * 앱을 켤 때 하루에 한 번 조용히 확인해 기록만 남긴다(설정 화면이 읽어 `새 버전 있음`을 보인다).
     * 창·알림을 띄우지 않고 설치하지 않는다. 실패하면 기록하지 않아 다음에 켤 때 다시 본다.
     */
    fun checkQuietlyIfDue(context: Context) {
        val app = context.applicationContext
        quiet.execute {
            try {
                val memo = readMemo(app)
                if (!UpdateRules.isDue(System.currentTimeMillis(), memo?.checkedAtMs)) return@execute
                val r = http().fetchInfo()
                if (r is FetchResult.Ok) writeMemo(app, UpdateMemo(System.currentTimeMillis(), r.info))
            } catch (e: Exception) {
                // 조용한 확인은 실패해도 아무것도 하지 않는다
            }
        }
    }
}

/** 설치 결과를 화면에 전한다. 화면이 없으면 확인 화면만 직접 띄운다. */
object InstallEvents {
    interface Listener {
        /** 시스템 설치 확인 화면을 띄울 차례. */
        fun onConfirm(confirm: Intent)

        fun onOutcome(outcome: InstallOutcome)
    }

    @Volatile
    var listener: Listener? = null
}

/**
 * PackageInstaller 세션의 결과를 받는다(매니페스트 exported=false, intent-filter 없음: 이 앱이 만든 PendingIntent로만 온다).
 */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val l = InstallEvents.listener
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // 모든 판에서 되는 옛 방식으로 읽는다(버전 분기를 PlatformPolicy 밖에 두지 않게)
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
            if (l != null) {
                l.onConfirm(confirm)
            } else {
                try {
                    context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (e: Exception) {
                    // 화면이 없고 띄울 수도 없으면 다음에 [새 버전 설치]를 다시 누른다
                }
            }
            return
        }
        val outcome = InstallStatus.outcome(status) ?: return
        l?.onOutcome(outcome)
    }
}
