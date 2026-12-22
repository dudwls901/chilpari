package kr.chilpari.board.pairing

import java.security.MessageDigest
import java.security.SecureRandom

/**
 * 칠판 QR 연결의 비밀값 S와 그 해시 h(spec-board-pairing 4장).
 * - S: 무작위 32바이트를 소문자 16진수 64자로 쓴 글자. 앱 메모리에만 있고 저장·로그·QR·화면 어디에도 쓰지 않는다.
 * - h: S의 **원본 32바이트**의 SHA-256을 소문자 16진수 64자로(설계 5-2a, 16진수 글자를 해시하지 않는다).
 *   서버의 `pairClaim(r, s)`는 받은 s를 바이트로 풀어 같은 계산을 해 h와 비교한다.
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

    /** h = hex(SHA-256(S의 원본 바이트)). [secretHex]는 [newSecret]이 만든 16진수 글자(짝수 길이). */
    fun hashOf(secretHex: String): String =
        hex(MessageDigest.getInstance("SHA-256").digest(unhex(secretHex)))

    private fun unhex(s: String): ByteArray {
        require(s.length % 2 == 0) { "hex" }
        return ByteArray(s.length / 2) { i -> ((Character.digit(s[2 * i], 16) shl 4) or Character.digit(s[2 * i + 1], 16)).toByte() }
    }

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
