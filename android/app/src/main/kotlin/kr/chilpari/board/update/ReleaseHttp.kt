package kr.chilpari.board.update

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.MalformedURLException
import java.net.URL
import java.security.MessageDigest

/**
 * 공개 GitHub Release에서 최신판 정보와 APK를 받는다(외부 라이브러리 없음, Android 클래스 없음: JVM 시험 `ReleaseHttpTest`).
 * - GET만 한다. 쿼리·쿠키·추가 헤더를 붙이지 않고(요청에 학교 정보·토큰이 없다), 캐시를 쓰지 않는다.
 * - 리다이렉트(GitHub → 내려받기 호스트)는 직접 따라가며 https만 허용한다([UpdateRules.isAllowedHop]).
 * - APK는 받으면서 sha256을 계산해 정보와 견준다. 다르면 파일을 지우고 [DownloadResult.HASH_MISMATCH].
 */
class ReleaseHttp(
    private val base: String = ReleaseSource.BASE_URL,
    private val allowLocalCleartext: Boolean = false,
    private val connectTimeoutMs: Int = 15_000,
    private val readTimeoutMs: Int = 30_000,
    private val maxApkBytes: Long = ReleaseSource.MAX_APK_BYTES,
) {
    fun fetchInfo(): FetchResult = try {
        open(ReleaseSource.infoUrl(base)) { code, conn ->
            when {
                code == HttpURLConnection.HTTP_OK -> {
                    val text = readLimited(conn.inputStream, ReleaseSource.MAX_INFO_BYTES) ?: return@open FetchResult.BadInfo
                    ReleaseInfo.parse(text)?.let { FetchResult.Ok(it) } ?: FetchResult.BadInfo
                }
                code >= 500 -> FetchResult.Network
                else -> FetchResult.BadInfo // 404: 아직 올린 판이 없다
            }
        } ?: FetchResult.BadInfo
    } catch (e: IOException) {
        FetchResult.Network
    } catch (e: RuntimeException) {
        FetchResult.BadInfo
    }

    /** [info]의 APK를 [dest]에 받는다. OK가 아니면 [dest]를 지운다. */
    fun download(info: ReleaseInfo, dest: File): DownloadResult {
        val result = try {
            open(ReleaseSource.apkUrl(info, base)) { code, conn ->
                if (code != HttpURLConnection.HTTP_OK) return@open DownloadResult.NETWORK
                val declared = conn.contentLengthLong
                if (declared > maxApkBytes) return@open DownloadResult.TOO_LARGE
                save(conn.inputStream, dest, info.sha256)
            } ?: DownloadResult.NETWORK
        } catch (e: IOException) {
            DownloadResult.NETWORK
        } catch (e: RuntimeException) {
            DownloadResult.NETWORK
        }
        if (result != DownloadResult.OK) dest.delete()
        return result
    }

    private fun save(input: InputStream, dest: File, expectedSha: String): DownloadResult {
        val digest = MessageDigest.getInstance("SHA-256")
        dest.parentFile?.mkdirs()
        var total = 0L
        val out = try {
            FileOutputStream(dest)
        } catch (e: IOException) {
            return DownloadResult.STORAGE
        }
        out.use { o ->
            input.use { i ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = i.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > maxApkBytes) return DownloadResult.TOO_LARGE
                    digest.update(buf, 0, n)
                    try {
                        o.write(buf, 0, n)
                    } catch (e: IOException) {
                        return DownloadResult.STORAGE
                    }
                }
            }
            try {
                o.fd.sync()
            } catch (e: IOException) {
                return DownloadResult.STORAGE
            }
        }
        return if (UpdateRules.sha256Matches(UpdateRules.hex(digest.digest()), expectedSha)) DownloadResult.OK else DownloadResult.HASH_MISMATCH
    }

    /** GET을 하고 리다이렉트를 따라간 마지막 응답을 [use]에 넘긴다. 허용되지 않는 주소로 가면 null. */
    private fun <T> open(start: String, use: (Int, HttpURLConnection) -> T): T? {
        var url = try {
            URL(start)
        } catch (e: MalformedURLException) {
            return null
        }
        if (!UpdateRules.isAllowedHop(url.protocol, url.host, allowLocalCleartext)) return null
        for (hop in 0..MAX_REDIRECTS) {
            val conn = url.openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.useCaches = false
                conn.connectTimeout = connectTimeoutMs
                conn.readTimeout = readTimeoutMs
                conn.requestMethod = "GET"
                val code = conn.responseCode
                if (code in REDIRECT_CODES) {
                    val location = conn.getHeaderField("Location") ?: return null
                    val next = try {
                        URL(url, location)
                    } catch (e: MalformedURLException) {
                        return null
                    }
                    if (!UpdateRules.isAllowedHop(next.protocol, next.host, allowLocalCleartext)) return null
                    url = next
                    continue
                }
                return use(code, conn)
            } finally {
                conn.disconnect()
            }
        }
        return null
    }

    private fun readLimited(input: InputStream, max: Int): String? = input.use { i ->
        val out = ByteArrayOutputStream()
        val buf = ByteArray(4096)
        while (true) {
            val n = i.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            if (out.size() > max) return null
        }
        out.toString(Charsets.UTF_8.name())
    }

    private companion object {
        const val MAX_REDIRECTS = 5
        val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)
    }
}
