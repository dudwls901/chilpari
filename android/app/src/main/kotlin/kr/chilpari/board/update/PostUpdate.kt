package kr.chilpari.board.update

import org.json.JSONException
import org.json.JSONObject

/**
 * 앱 업데이트 뒤 확인 문구와 `새 버전` 표시의 순수 규칙(Android 클래스 없음, JVM 표 시험 `PostUpdateTest`).
 * 2026-12-30 A13 칠판(앱 0.2.2): [새 버전 설치]가 끝나도 끝났다는 표시가 없었고, 업데이트 카드가 설정 화면 맨 아래라 몰랐다.
 *
 * 거짓 안내 금지: `새 버전 X로 업데이트했습니다`는 지금 앱의 versionCode가 지난번 실행 때보다 **올라간** 것을 이 기기에서 본 때만 낸다.
 * 다만 이 기록을 처음 남기는 판(0.2.3)으로 넘어온 첫 실행에는 지난번 값이 없다. 그때는 패키지 관리자가 적어 둔 '마지막 업데이트 시각'이
 * 처음 설치 시각보다 뒤이고 방금([REPLACED_FRESH_MS] 안)일 때만 업데이트로 본다(새로 설치한 앱은 두 시각이 같다).
 * 방송(`MY_PACKAGE_REPLACED`)이 오는 순서에 기대지 않으려고 이 시각을 쓴다(감시 알람·화면이 수신기보다 먼저 켜질 수 있다).
 */
data class AppVersionRecord(
    /** 지난번 실행 때 본 versionCode. 기록을 남기기 전 판에서 넘어왔으면 null. */
    val lastSeenCode: Int? = null,
    /** 아직 칠판에 보이지 못한 확인 문구의 버전 이름(예: 0.2.3)과 그 업데이트를 안 시각. */
    val pendingName: String? = null,
    val pendingAtMs: Long? = null,
) {
    fun encode(): String = JSONObject().apply {
        lastSeenCode?.let { put("lastSeenCode", it) }
        if (pendingName != null && pendingAtMs != null) {
            put("pendingName", pendingName)
            put("pendingAt", pendingAtMs)
        }
    }.toString()

    companion object {
        private val NAME = Regex("""^\d{1,4}\.\d{1,4}\.\d{1,4}$""")

        /** 모양이 틀린 항목은 버린다(파일이 깨져도 문구를 지어내지 않는다). 글이 아예 틀리면 빈 기록. */
        fun decode(text: String?): AppVersionRecord {
            if (text.isNullOrBlank()) return AppVersionRecord()
            return try {
                val o = JSONObject(text)
                val code = (o.opt("lastSeenCode") as? Number)?.toInt()?.takeIf { it > 0 }
                val name = (o.opt("pendingName") as? String)?.takeIf { NAME.matches(it) }
                val at = (o.opt("pendingAt") as? Number)?.toLong()?.takeIf { it > 0 }
                AppVersionRecord(code, name.takeIf { at != null }, at.takeIf { name != null })
            } catch (e: JSONException) {
                AppVersionRecord()
            }
        }
    }
}

/** 칠판에 보일 확인 문구 하나. */
data class UpdateAnnouncement(val versionName: String)

/** 확인 문구를 지금 어떻게 보일지. */
enum class AnnounceAction {
    /** 문구와 짧은 알림음. */
    SHOW_WITH_CHIME,

    /** 호출 화면이 떠 있다. 소리를 내지 않고 호출이 닫힐 때까지 기다린다(호출 화면을 가리지 않는다). */
    WAIT,

    /** 보일 것이 없다. */
    NONE,
}

object PostUpdateRules {
    /** 기록이 없을 때, 패키지가 업데이트된 뒤 이 시간 안의 첫 실행만 '방금 업데이트'로 본다. */
    const val REPLACED_FRESH_MS = 10L * 60 * 1000

    /** 업데이트한 뒤 이 시간 안에 칠판 화면이 열리지 않으면 문구를 버린다(하루 지난 '업데이트했습니다'는 쓸모가 없다). */
    const val PENDING_TTL_MS = 24L * 60 * 60 * 1000

    /** 확인 문구를 보이는 시간. */
    const val SHOW_MS = 6_000L

    /**
     * 앱이 켜질 때마다(수신기·서비스·화면) 부른다. 지금 versionCode를 기록하고, 올라갔으면 문구를 남긴다. 여러 번 불러도 같다.
     * - 지난 값이 있고 지금이 더 크면 업데이트. 같으면(같은 판 재설치 포함) 아니다. 작으면(되돌림) '새 버전'이 아니므로 아니다.
     * - 지난 값이 없으면(기록 전 판에서 넘어온 첫 실행이거나 새로 설치) [packageUpdatedAtMs]가 방금일 때만 업데이트.
     *   [packageUpdatedAtMs]는 `lastUpdateTime`이 `firstInstallTime`보다 뒤일 때의 `lastUpdateTime`, 아니면 null.
     */
    fun sync(r: AppVersionRecord, currentCode: Int, currentName: String, nowMs: Long, packageUpdatedAtMs: Long?): AppVersionRecord {
        val last = r.lastSeenCode
        val replacedFresh = packageUpdatedAtMs?.let { nowMs >= it && nowMs - it <= REPLACED_FRESH_MS } == true
        val updated = if (last != null) currentCode > last else replacedFresh
        val base = r.copy(lastSeenCode = currentCode)
        return if (updated) base.copy(pendingName = currentName, pendingAtMs = nowMs) else base
    }

    /** 보일 문구. 없거나 [PENDING_TTL_MS]가 지났거나 시계가 뒤로 갔으면 null. */
    fun pending(r: AppVersionRecord, nowMs: Long): UpdateAnnouncement? {
        val name = r.pendingName ?: return null
        val at = r.pendingAtMs ?: return null
        if (nowMs < at || nowMs - at > PENDING_TTL_MS) return null
        return UpdateAnnouncement(name)
    }

    /** 보였거나 버릴 때. */
    fun cleared(r: AppVersionRecord): AppVersionRecord = r.copy(pendingName = null, pendingAtMs = null)

    /** 칠판 화면이 앞에 있을 때 문구를 어떻게 할지. 호출 화면이 떠 있으면 소리도 문구도 미룬다. */
    fun action(announcement: UpdateAnnouncement?, callVisible: Boolean): AnnounceAction = when {
        announcement == null -> AnnounceAction.NONE
        callVisible -> AnnounceAction.WAIT
        else -> AnnounceAction.SHOW_WITH_CHIME
    }

    /**
     * `MY_PACKAGE_REPLACED` 뒤 칠판 화면(MainActivity)을 다시 앞에 띄울지. 이 앱의 [새 버전 설치]로 바뀐 것([installedBySelf])이고
     * 연결 설정이 있고 보일 문구가 있을 때만. 사람이 설치 화면에서 [설치]를 누른 직후라 그 사람이 칠판 앞에 있다.
     * 파일 관리자·adb로 설치한 것은 띄우지 않는다(설치 화면의 [열기]가 맡는다).
     */
    fun shouldRelaunch(installedBySelf: Boolean, configured: Boolean, announcement: UpdateAnnouncement?): Boolean =
        installedBySelf && configured && announcement != null
}

/**
 * 칠판 바닥 줄 `연결 설정` 단추의 `새 버전` 표시와 연결 설정 화면의 업데이트 카드 자리.
 * 하루 한 번 조용한 확인([AndroidUpdater.checkQuietlyIfDue])이 남긴 기록에 지금보다 높은 판이 있을 때만 참이다.
 */
object UpdateBadge {
    fun show(currentCode: Int, memo: UpdateMemo?): Boolean {
        val latest = memo?.latest ?: return false
        return latest.versionCode > currentCode
    }
}
