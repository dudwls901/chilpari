package kr.chilpari.board.pairing

import java.security.MessageDigest
import java.security.SecureRandom

/**
 * 칠판 QR 연결의 비밀값 S와 그 해시 h(spec-board-pairing 4장).
 * - S: 무작위 32바이트를 소문자 16진수 64자로 쓴 글자. 앱 메모리에만 있고 저장·로그·QR·화면 어디에도 쓰지 않는다.
 * - h: S 글자(UTF-8)의 SHA-256을 소문자 16진수 64자로. 학교 서버가 토큰 해시(`core/token.js`)를 만드는 방식과 같다.
 *   서버의 `pairClaim(r, s)`는 받은 s 글자로 같은 계산을 해 h와 비교한다.
 */
object PairingSecret {
    const val SECRET_BYTES = 32
    const val HEX_LENGTH = 64

    /** 새 S. [random]은 시험에서만 바꾼다(앱은 늘 SecureRandom). */
    fun newSecret(random: SecureRandom = SecureRandom()): String {
        val bytes = ByteArray(SECRET_BYTES)
        random.nextBytes(bytes)
        return hex(bytes)
    }

    /** h = SHA-256(S 글자의 UTF-8 바이트), 소문자 16진수 64자. */
    fun hashOf(secret: String): String =
        hex(MessageDigest.getInstance("SHA-256").digest(secret.toByteArray(Charsets.UTF_8)))

    fun isHex64(s: String?): Boolean = s != null && s.length == HEX_LENGTH && s.all { it in '0'..'9' || it in 'a'..'f' }

    private fun hex(bytes: ByteArray): String {
        val out = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            val v = b.toInt() and 0xff
            out.append(HEX[v ushr 4]).append(HEX[v and 0x0f])
        }
        return out.toString()
    }

    private val HEX = "0123456789abcdef".toCharArray()
}
