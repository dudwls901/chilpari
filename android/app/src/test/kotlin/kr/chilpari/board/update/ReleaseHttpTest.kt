package kr.chilpari.board.update

import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import kr.chilpari.board.net.FakeHttpServer
import kr.chilpari.board.net.FakeResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReleaseHttpTest {
    private val apkBody = "가짜 APK 내용".repeat(100)
    private val apkSha = UpdateRules.hex(MessageDigest.getInstance("SHA-256").digest(apkBody.toByteArray(Charsets.UTF_8)))
    private val info = ReleaseInfo(5, "0.5.0", apkSha, "chilpari-board.apk")

    private fun http(server: FakeHttpServer, maxApk: Long = ReleaseSource.MAX_APK_BYTES) =
        ReleaseHttp(base = server.baseUrl + "/latest/", allowLocalCleartext = true, connectTimeoutMs = 3000, readTimeoutMs = 3000, maxApkBytes = maxApk)

    private fun tempFile(): File = Files.createTempDirectory("chilpari-update").toFile().resolve("x.apk")

    @Test
    fun fetchesInfoThroughRedirectWithPlainGet() {
        FakeHttpServer { req ->
            when (req.path) {
                "/latest/chilpari-board.json" -> FakeResponse.redirect("/download/v0.5.0/chilpari-board.json")
                "/download/v0.5.0/chilpari-board.json" -> FakeResponse.json(info.toJson())
                else -> FakeResponse(404)
            }
        }.use { s ->
            assertEquals(FetchResult.Ok(info), http(s).fetchInfo())
            assertEquals(2, s.requests.size)
            for (r in s.requests) {
                assertEquals("GET", r.method)
                assertNull("쿼리를 붙이지 않는다", r.query)
                assertEquals("", r.body)
                // 학교 정보·토큰이 실릴 헤더가 없다(기본 헤더만)
                val names = r.headers.keys.map { it.lowercase() }.toSet()
                assertFalse(names.contains("authorization"))
                assertFalse(names.contains("cookie"))
                assertTrue(names.toString(), names.all { it in setOf("user-agent", "host", "accept", "connection", "accept-encoding", "cache-control", "pragma") })
            }
        }
    }

    @Test
    fun fetchResultTable() {
        data class Case(val resp: FakeResponse, val expect: FetchResult)
        for (c in listOf(
            Case(FakeResponse(404, "Not Found"), FetchResult.BadInfo),
            Case(FakeResponse(503), FetchResult.Network),
            Case(FakeResponse.json("{\"format\":1}"), FetchResult.BadInfo),
            Case(FakeResponse.json("x".repeat(ReleaseSource.MAX_INFO_BYTES + 10)), FetchResult.BadInfo),
            Case(FakeResponse(drop = true), FetchResult.Network),
        )) {
            FakeHttpServer { c.resp }.use { s -> assertEquals(c.resp.status.toString(), c.expect, http(s).fetchInfo()) }
        }
    }

    @Test
    fun refusesRedirectToCleartextElsewhere() {
        FakeHttpServer { FakeResponse.redirect("http://example.com/chilpari-board.json") }.use { s ->
            assertEquals(FetchResult.BadInfo, http(s).fetchInfo())
            assertEquals(1, s.requests.size)
        }
    }

    @Test
    fun downloadsAndChecksSha() {
        FakeHttpServer { req ->
            if (req.path == "/latest/chilpari-board.apk") FakeResponse.redirect("/asset") else FakeResponse(200, apkBody)
        }.use { s ->
            val f = tempFile()
            assertEquals(DownloadResult.OK, http(s).download(info, f))
            assertEquals(apkBody, f.readText(Charsets.UTF_8))
        }
    }

    @Test
    fun wrongShaDeletesTheFile() {
        FakeHttpServer { FakeResponse(200, apkBody + "변조") }.use { s ->
            val f = tempFile()
            assertEquals(DownloadResult.HASH_MISMATCH, http(s).download(info, f))
            assertFalse(f.exists())
        }
    }

    @Test
    fun downloadFailureTable() {
        data class Case(val resp: FakeResponse, val max: Long, val expect: DownloadResult)
        for (c in listOf(
            Case(FakeResponse(404), ReleaseSource.MAX_APK_BYTES, DownloadResult.NETWORK),
            Case(FakeResponse(500), ReleaseSource.MAX_APK_BYTES, DownloadResult.NETWORK),
            Case(FakeResponse(drop = true), ReleaseSource.MAX_APK_BYTES, DownloadResult.NETWORK),
            Case(FakeResponse(200, apkBody), 100, DownloadResult.TOO_LARGE),
        )) {
            FakeHttpServer { c.resp }.use { s ->
                val f = tempFile()
                assertEquals(c.toString(), c.expect, http(s, c.max).download(info, f))
                assertFalse(f.exists())
            }
        }
    }
}
