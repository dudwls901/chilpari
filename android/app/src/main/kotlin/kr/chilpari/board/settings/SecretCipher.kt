package kr.chilpari.board.settings

/** 암호화를 쓸 수 없거나 복호화에 실패했다. 원인 문구는 담지 않는다(토큰이 새지 않게). */
class CryptoException : Exception()

/**
 * 비밀 한 덩어리를 암호화해 바이트로 돌려주는 자리. 실제 구현은 Keystore의 키를 쓰고([AesGcmCipher]),
 * JVM 시험에서는 메모리 키나 가짜로 바꿔 끼운다.
 */
interface SecretCipher {
    @Throws(CryptoException::class)
    fun encrypt(plain: ByteArray): ByteArray

    @Throws(CryptoException::class)
    fun decrypt(blob: ByteArray): ByteArray
}
