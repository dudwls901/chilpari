package kr.chilpari.board.logic

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * 데이터 이전 ② 다른 계정으로 옮기기(docs/design-handover.md 5-2): 칠판이 옛 서버가 알려 준 새 주소로 옮기기 전에,
 * 새 서버가 같은 칠판 토큰을 가졌는지 **토큰을 보내지 않고** 서로 확인한다(core/handover-move.js와 같은 규칙, 계약 픽스처 board-know.json).
 *
 * - 칠판: 무작위 n(16바이트, 16진수 32자) → p = HMAC-SHA256(열쇠 = 토큰 16진수 글자의 UTF-8, "chilpari-know|board|<새 주소>|<n>")
 * - 서버: 같은 토큰이 있으면 q = HMAC-SHA256(토큰, "chilpari-know|server|<새 주소>|<n>")
 * - 칠판은 q를 직접 계산해 맞을 때만 주소를 바꾼다. 가짜 서버는 토큰을 모르니 q를 만들 수 없다.
 */
object BoardKnow {
    const val ROLE_BOARD = "board"
    const val ROLE_SERVER = "server"
    private val NONCE = Regex("^[0-9a-f]{32}$")
    private val PROOF = Regex("^[0-9a-f]{64}$")

    /** 구글 웹앱 배포 주소(/exec)만. 기관 계정의 /a/macros/<도메인>/ 포함. core/directory-link.js의 isWebAppUrl과 같다. */
    private val GOOGLE_WEB_APP = Regex("^https://script\\.google\\.com/(?:a/macros/[A-Za-z0-9.-]{1,100}/|macros/)s/[A-Za-z0-9_-]{10,200}/exec$")

    /** debug 빌드의 가짜 보드 서버(에뮬레이터에서 호스트 Mac). release에서는 쓰지 않는다. */
    private val LOCAL_WEB_APP = Regex("^http://(?:10\\.0\\.2\\.2|127\\.0\\.0\\.1|localhost)(?::[0-9]{1,5})?/exec$")

    /** 옛 서버가 알려 준 새 주소를 따라가도 되는 모양인가. */
    fun isMovedUrl(url: String?, allowLocalCleartext: Boolean): Boolean {
        if (url == null || url.length > 400) return false
        if (GOOGLE_WEB_APP.matches(url)) return true
        return allowLocalCleartext && LOCAL_WEB_APP.matches(url)
    }

    fun isNonce(n: String?): Boolean = n != null && NONCE.matches(n)

    fun isProof(p: String?): Boolean = p != null && PROOF.matches(p)

    fun message(role: String, url: String, n: String): String {
        require((role == ROLE_BOARD || role == ROLE_SERVER) && url.isNotEmpty() && isNonce(n))
        return "chilpari-know|$role|$url|$n"
    }

    fun hmacHex(token: String, message: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(token.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal(message.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    /** 칠판이 보낼 p. */
    fun proof(token: String, url: String, n: String): String = hmacHex(token, message(ROLE_BOARD, url, n))

    /** 서버가 돌려준 q가 맞는가(같은 시간 비교). */
    fun verifyAnswer(token: String, url: String, n: String, q: String?): Boolean {
        if (!isProof(q)) return false
        val want = hmacHex(token, message(ROLE_SERVER, url, n))
        return MessageDigest.isEqual(want.toByteArray(Charsets.US_ASCII), q!!.toByteArray(Charsets.US_ASCII))
    }

    fun newNonce(random: SecureRandom = SecureRandom()): String {
        val bytes = ByteArray(16)
        random.nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }
}
