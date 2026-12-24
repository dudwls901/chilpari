package kr.chilpari.board.pairing

import android.content.Context
import android.content.pm.ApplicationInfo
import java.io.File
import kr.chilpari.board.BuildConfig
import kr.chilpari.board.net.JsonHttp

/**
 * [PairingNetwork]의 실제 구현. 학교 서버는 `doPost`(action `pairClasses`·`pairStart`·`pairClaim`),
 * 공개 학교 목록은 `GET <목록주소>?q=`(spec-board-pairing 5장, 8-2). S는 `pairClaim` 본문으로만 간다(주소·로그에 없음).
 */
class HttpPairingNetwork(
    private val directoryUrl: String,
    allowLocalCleartext: Boolean,
) : PairingNetwork {
    private val http = JsonHttp(allowLocalCleartext)
    private val urlAllowed = { u: String -> http.endpoint(u) != null }

    override fun search(query: String): SearchResult {
        if (directoryUrl.isBlank()) return SearchResult.Unavailable
        val url = http.endpoint(PairingWire.searchUrl(directoryUrl, query)) ?: return SearchResult.Unavailable
        return PairingWire.parseSearch(http.get(url), urlAllowed)
    }

    override fun classes(serverUrl: String): List<Pair<Int, Int>>? =
        PairingWire.parseClasses(http.post(http.endpoint(serverUrl), PairingWire.classesBody()))

    override fun start(serverUrl: String, h: String, grade: Int, klass: Int): StartResult =
        PairingWire.parseStart(http.post(http.endpoint(serverUrl), PairingWire.startBody(h, grade, klass)), serverUrl, urlAllowed)

    override fun claim(serverUrl: String, r: String, s: String): ClaimResult =
        PairingWire.parseClaim(http.post(http.endpoint(serverUrl), PairingWire.claimBody(r, s)))
}

/**
 * 공개 학교 목록 주소(8-2a). 빌드 때 `BuildConfig.DIRECTORY_URL`(server/Directory.js 또는 Gradle 속성)에 들어간다.
 * debug 빌드만 시험 자동화가 adb로 넣은 가짜 목록 주소 파일([DEBUG_FILE])을 먼저 본다(release는 읽지 않는다).
 */
object DirectoryUrl {
    const val DEBUG_FILE = "debug-directory-url.txt"

    fun resolve(context: Context): String {
        val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (debuggable) {
            val f = File(context.noBackupFilesDir, DEBUG_FILE)
            val v = try {
                if (f.isFile) f.readText().trim() else ""
            } catch (e: Exception) {
                ""
            }
            if (v.isNotEmpty()) return v
        }
        return BuildConfig.DIRECTORY_URL
    }
}
