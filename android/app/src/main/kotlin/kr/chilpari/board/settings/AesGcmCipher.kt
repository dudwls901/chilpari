package kr.chilpari.board.settings

import java.security.GeneralSecurityException
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** 키를 건네는 자리. 안드로이드에서는 Keystore의 키(꺼낼 수 없는 키), 시험에서는 메모리 키. */
fun interface KeyProvider {
    /** 키를 쓸 수 없으면 [CryptoException]. */
    @Throws(CryptoException::class)
    fun key(): SecretKey
}

/**
 * AES-256-GCM. 저장 형식은 버전 1바이트 + IV 12바이트 + (암호문+태그).
 * IV는 암호화할 때마다 엔진이 새로 만든다(Keystore 키는 호출자가 IV를 정하지 못하게 막혀 있어 엔진이 정한 IV를 읽어 쓴다).
 * 실패는 모두 [CryptoException]으로만 알리고 원인 문구는 버린다.
 */
class AesGcmCipher(private val keys: KeyProvider) : SecretCipher {
    override fun encrypt(plain: ByteArray): ByteArray {
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, keys.key())
            val iv = cipher.iv
            if (iv == null || iv.size != IV_BYTES) throw CryptoException()
            val body = cipher.doFinal(plain)
            return byteArrayOf(VERSION) + iv + body
        } catch (e: CryptoException) {
            throw e
        } catch (e: GeneralSecurityException) {
            throw CryptoException()
        } catch (e: RuntimeException) {
            throw CryptoException()
        }
    }

    override fun decrypt(blob: ByteArray): ByteArray {
        if (blob.size < 1 + IV_BYTES + TAG_BYTES || blob[0] != VERSION) throw CryptoException()
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, keys.key(), GCMParameterSpec(TAG_BYTES * 8, blob, 1, IV_BYTES))
            return cipher.doFinal(blob, 1 + IV_BYTES, blob.size - 1 - IV_BYTES)
        } catch (e: CryptoException) {
            throw e
        } catch (e: GeneralSecurityException) {
            throw CryptoException()
        } catch (e: RuntimeException) {
            throw CryptoException()
        }
    }

    companion object {
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val VERSION: Byte = 1
        const val IV_BYTES = 12
        const val TAG_BYTES = 16
    }
}
