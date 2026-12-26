package kr.chilpari.board.update

import java.security.MessageDigest
import org.json.JSONException
import org.json.JSONObject

/**
 * 앱 새 버전 받기(2026-12-26 사용자 결정, docs/spec-poc2.md 3-10). 순수 규칙(Android 클래스 없음, JVM 표 시험).
 *
 * 최신판 정보는 공개 GitHub Release의 `latest` 아래 [INFO_FILE] 하나이고, APK는 같은 폴더의 파일이다.
 * 요청은 GET뿐이고 쿼리·추가 헤더·학교 정보·토큰을 싣지 않는다(절대 규칙 2).
 */
object ReleaseSource {
    /**
     * 공개 GitHub Release의 최신판 폴더. 공개 값이며 저장소에서 이 한 줄에만 쓴다(CLAUDE.md 절대 규칙 4의 예외).
     * 주소를 바꾸면 이 줄만 고친다.
     */
    const val BASE_URL = "https://github.com/dudwls901/chilpari/releases/latest/download/"

    /** 최신판 정보 파일 이름. */
    const val INFO_FILE = "chilpari-board.json"

    /** 정보 파일이 이보다 크면 받지 않는다. */
    const val MAX_INFO_BYTES = 16 * 1024

    /** APK가 이보다 크면 받지 않는다(지금 APK는 수 MB). */
    const val MAX_APK_BYTES = 150L * 1024 * 1024

    fun infoUrl(base: String = BASE_URL): String = base + INFO_FILE

    fun apkUrl(info: ReleaseInfo, base: String = BASE_URL): String = base + info.apk
}

/** 최신판 정보 `{"format":1,"versionCode":2,"versionName":"0.2.0","sha256":"<64자 소문자>","apk":"chilpari-board.apk"}`. */
data class ReleaseInfo(val versionCode: Int, val versionName: String, val sha256: String, val apk: String) {
    fun toJson(): String = JSONObject()
        .put("format", FORMAT)
        .put("versionCode", versionCode)
        .put("versionName", versionName)
        .put("sha256", sha256)
        .put("apk", apk)
        .toString()

    companion object {
        const val FORMAT = 1
        private val NAME = Regex("""^\d{1,4}\.\d{1,4}\.\d{1,4}$""")
        private val SHA = Regex("""^[0-9a-f]{64}$""")

        // 폴더 밖이나 다른 주소를 가리킬 수 없게 파일 이름 한 개만 받는다.
        private val APK = Regex("""^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.apk$""")

        /** 글을 읽어 [ReleaseInfo]로. 모양이 하나라도 틀리면 null(그 정보는 쓰지 않는다). */
        fun parse(text: String?): ReleaseInfo? {
            if (text.isNullOrBlank() || text.length > ReleaseSource.MAX_INFO_BYTES) return null
            return try {
                val o = JSONObject(text)
                if (intOrNull(o, "format") != FORMAT) return null
                val code = intOrNull(o, "versionCode") ?: return null
                val name = o.opt("versionName") as? String ?: return null
                val sha = o.opt("sha256") as? String ?: return null
                val apk = o.opt("apk") as? String ?: return null
                if (code <= 0 || !NAME.matches(name) || !SHA.matches(sha) || !APK.matches(apk) || apk.contains("..")) return null
                ReleaseInfo(code, name, sha, apk)
            } catch (e: JSONException) {
                null
            }
        }

        /** 정수만(1.5, "2", true는 아님). */
        private fun intOrNull(o: JSONObject, key: String): Int? = when (val v = o.opt(key)) {
            is Int -> v
            is Long -> v.takeIf { it in 1..Int.MAX_VALUE }?.toInt()
            else -> null
        }
    }
}

/** 확인 결과를 지금 앱과 견준 판단. */
sealed class CheckVerdict {
    /** 지금 앱이 최신이다(또는 더 새것이다). */
    data class UpToDate(val latestName: String) : CheckVerdict()

    /** 새 버전이 있다. [debugBuild]면 설치 단추 대신 정식판으로 바꿔 설치하라는 안내만 보인다(서명이 달라 덮어 설치가 안 된다). */
    data class Newer(val info: ReleaseInfo, val debugBuild: Boolean) : CheckVerdict()
}

object UpdateRules {
    /** 하루에 한 번 조용히 확인한다. */
    const val DAILY_MS = 24L * 60 * 60 * 1000

    fun verdict(currentCode: Int, info: ReleaseInfo, debugBuild: Boolean): CheckVerdict =
        if (info.versionCode > currentCode) CheckVerdict.Newer(info, debugBuild) else CheckVerdict.UpToDate(info.versionName)

    /** 조용한 확인을 할 때인가. 시계가 뒤로 갔으면(마지막 확인이 미래) 지금 한다. */
    fun isDue(nowMs: Long, lastCheckedMs: Long?, intervalMs: Long = DAILY_MS): Boolean {
        if (lastCheckedMs == null || lastCheckedMs <= 0) return true
        if (lastCheckedMs > nowMs) return true
        return nowMs - lastCheckedMs >= intervalMs
    }

    /** 받은 파일의 sha256(소문자 16진)이 정보와 같은가. 대소문자·앞뒤 공백은 정보 쪽에서 이미 막았다. */
    fun sha256Matches(actualHex: String, expectedHex: String): Boolean =
        actualHex.length == 64 && MessageDigest.isEqual(actualHex.toByteArray(), expectedHex.toByteArray())

    fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    /**
     * 받은 APK가 이 앱의 정보에 적힌 그 판인가(sha256이 맞은 뒤 한 번 더). [archivePackage]·[archiveCode]는 APK 안의 값(못 읽으면 null).
     */
    fun apkMatches(ourPackage: String, currentCode: Int, info: ReleaseInfo, archivePackage: String?, archiveCode: Long?): Boolean =
        archivePackage == ourPackage && archiveCode == info.versionCode.toLong() && archiveCode > currentCode

    /**
     * 리다이렉트로 옮겨 갈 수 있는 주소인가. https만(GitHub Release는 다른 https 호스트로 옮겨 준다).
     * 시험에서만 [allowLocalCleartext]로 127.0.0.1 http를 허용한다.
     */
    fun isAllowedHop(scheme: String?, host: String?, allowLocalCleartext: Boolean = false): Boolean {
        if (host.isNullOrEmpty()) return false
        val s = scheme?.lowercase()
        if (s == "https") return true
        return allowLocalCleartext && s == "http" && host == "127.0.0.1"
    }
}

/** 조용한 확인의 기록(기기 안 noBackup 파일). 마지막 확인 시각과 그때 본 최신판. */
data class UpdateMemo(val checkedAtMs: Long, val latest: ReleaseInfo?) {
    fun encode(): String = JSONObject()
        .put("checkedAt", checkedAtMs)
        .put("latest", latest?.let { JSONObject(it.toJson()) } ?: JSONObject.NULL)
        .toString()

    companion object {
        fun decode(text: String?): UpdateMemo? {
            if (text.isNullOrBlank()) return null
            return try {
                val o = JSONObject(text)
                val at = (o.opt("checkedAt") as? Number)?.toLong() ?: return null
                val latest = (o.opt("latest") as? JSONObject)?.let { ReleaseInfo.parse(it.toString()) }
                UpdateMemo(at, latest)
            } catch (e: JSONException) {
                null
            }
        }
    }
}
