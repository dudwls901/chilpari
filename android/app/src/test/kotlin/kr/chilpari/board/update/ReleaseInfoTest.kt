package kr.chilpari.board.update

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReleaseInfoTest {
    private val sha = "0123456789abcdef".repeat(4)
    private fun json(code: String = "2", name: String = "\"0.2.0\"", s: String = "\"$sha\"", apk: String = "\"chilpari-board.apk\"", format: String = "1") =
        """{"format":$format,"versionCode":$code,"versionName":$name,"sha256":$s,"apk":$apk}"""

    @Test
    fun parsesTheAgreedShape() {
        assertEquals(ReleaseInfo(2, "0.2.0", sha, "chilpari-board.apk"), ReleaseInfo.parse(json()))
        // 모르는 칸은 무시한다
        assertEquals(2, ReleaseInfo.parse(json().dropLast(1) + ""","notes":"x"}""")?.versionCode)
    }

    @Test
    fun rejectsEveryWrongShape() {
        data class Case(val why: String, val text: String?)
        for (c in listOf(
            Case("비어 있음", null),
            Case("빈 글", " "),
            Case("JSON 아님", "<html>"),
            Case("형식 2", json(format = "2")),
            Case("형식 없음", """{"versionCode":2,"versionName":"0.2.0","sha256":"$sha","apk":"a.apk"}"""),
            Case("versionCode 0", json(code = "0")),
            Case("versionCode 음수", json(code = "-3")),
            Case("versionCode 소수", json(code = "2.5")),
            Case("versionCode 글자", json(code = "\"2\"")),
            Case("versionCode 너무 큼", json(code = "99999999999")),
            Case("versionName 모양", json(name = "\"v0.2.0\"")),
            Case("versionName 두 마디", json(name = "\"0.2\"")),
            Case("sha 대문자", json(s = "\"${sha.uppercase()}\"")),
            Case("sha 짧음", json(s = "\"${sha.drop(1)}\"")),
            Case("sha 글자 아님", json(s = "123")),
            Case("apk 경로", json(apk = "\"../x.apk\"")),
            Case("apk 다른 주소", json(apk = "\"https://example.com/x.apk\"")),
            Case("apk 폴더", json(apk = "\"a/b.apk\"")),
            Case("apk 확장자", json(apk = "\"chilpari-board.zip\"")),
            Case("apk 쿼리", json(apk = "\"x.apk?token=1\"")),
            Case("너무 김", json() + " ".repeat(ReleaseSource.MAX_INFO_BYTES)),
        )) {
            assertNull(c.why, ReleaseInfo.parse(c.text))
        }
    }

    @Test
    fun roundTripsThroughJson() {
        val info = ReleaseInfo(7, "1.2.3", sha, "chilpari-board.apk")
        assertEquals(info, ReleaseInfo.parse(info.toJson()))
    }

    @Test
    fun urlsAreTheOnePublicFolder() {
        assertEquals("https://github.com/dudwls901/chilpari/releases/latest/download/chilpari-board.json", ReleaseSource.infoUrl())
        assertEquals(
            "https://github.com/dudwls901/chilpari/releases/latest/download/chilpari-board.apk",
            ReleaseSource.apkUrl(ReleaseInfo(2, "0.2.0", sha, "chilpari-board.apk")),
        )
        assertFalse(ReleaseSource.BASE_URL.contains("?"))
    }

    @Test
    fun releaseFolderIsWrittenInOnlyOneKotlinFile() {
        val root = File("src").takeIf { it.isDirectory } ?: File("app/src")
        val hits = root.walkTopDown().filter { it.isFile && it.extension == "kt" && it.readText().contains("releases/latest/download/\"") }.map { it.name }.toList()
        assertEquals(listOf("ReleaseInfo.kt"), hits)
    }

    @Test
    fun verdictTable() {
        val info = ReleaseInfo(5, "0.5.0", sha, "chilpari-board.apk")
        data class Case(val current: Int, val debug: Boolean, val expect: CheckVerdict)
        for (c in listOf(
            Case(4, false, CheckVerdict.Newer(info, false)),
            Case(1, true, CheckVerdict.Newer(info, true)),
            Case(5, false, CheckVerdict.UpToDate("0.5.0")),
            Case(6, false, CheckVerdict.UpToDate("0.5.0")), // 개발 중인 앱이 더 새것
        )) {
            assertEquals(c.toString(), c.expect, UpdateRules.verdict(c.current, info, c.debug))
        }
    }

    @Test
    fun isDueTable() {
        val day = UpdateRules.DAILY_MS
        data class Case(val now: Long, val last: Long?, val due: Boolean)
        for (c in listOf(
            Case(1_000_000, null, true),
            Case(1_000_000, 0, true),
            Case(day * 10, day * 10 - 1000, false),
            Case(day * 10, day * 9 + 1, false),
            Case(day * 10, day * 9, true),
            Case(day * 10, day * 11, true), // 시계가 뒤로 갔다
        )) {
            assertEquals(c.toString(), c.due, UpdateRules.isDue(c.now, c.last))
        }
    }

    @Test
    fun shaCompareTable() {
        assertTrue(UpdateRules.sha256Matches(sha, sha))
        assertFalse(UpdateRules.sha256Matches(sha.replaceRange(0, 1, "f"), sha))
        assertFalse(UpdateRules.sha256Matches("", sha))
        assertFalse(UpdateRules.sha256Matches(sha.uppercase(), sha))
        assertEquals("00ff10", UpdateRules.hex(byteArrayOf(0, -1, 16)))
    }

    @Test
    fun apkIdentityTable() {
        val info = ReleaseInfo(5, "0.5.0", sha, "chilpari-board.apk")
        data class Case(val pkg: String?, val code: Long?, val current: Int, val ok: Boolean)
        for (c in listOf(
            Case("kr.chilpari.board", 5, 4, true),
            Case("kr.chilpari.other", 5, 4, false),
            Case(null, null, 4, false), // APK를 읽지 못함
            Case("kr.chilpari.board", 6, 4, false), // 정보와 다른 판
            Case("kr.chilpari.board", 5, 5, false), // 이미 같은 판
        )) {
            assertEquals(c.toString(), c.ok, UpdateRules.apkMatches("kr.chilpari.board", c.current, info, c.pkg, c.code))
        }
    }

    @Test
    fun onlyHttpsHops() {
        data class Case(val scheme: String?, val host: String?, val local: Boolean, val ok: Boolean)
        for (c in listOf(
            Case("https", "github.com", false, true),
            Case("https", "objects.githubusercontent.com", false, true),
            Case("HTTPS", "github.com", false, true),
            Case("http", "github.com", false, false),
            Case("http", "127.0.0.1", false, false),
            Case("http", "127.0.0.1", true, true),
            Case("http", "10.0.0.1", true, false),
            Case("file", "", false, false),
            Case("https", null, false, false),
        )) {
            assertEquals(c.toString(), c.ok, UpdateRules.isAllowedHop(c.scheme, c.host, c.local))
        }
    }

    @Test
    fun memoRoundTripAndBadText() {
        val info = ReleaseInfo(3, "0.3.0", sha, "chilpari-board.apk")
        assertEquals(UpdateMemo(123L, info), UpdateMemo.decode(UpdateMemo(123L, info).encode()))
        assertEquals(UpdateMemo(5L, null), UpdateMemo.decode(UpdateMemo(5L, null).encode()))
        assertNull(UpdateMemo.decode(null))
        assertNull(UpdateMemo.decode("not json"))
        assertNull(UpdateMemo.decode("""{"latest":null}"""))
        // 기록 속 정보가 깨졌으면 최신판은 모른다로
        assertEquals(UpdateMemo(9L, null), UpdateMemo.decode("""{"checkedAt":9,"latest":{"format":1}}"""))
    }
}
