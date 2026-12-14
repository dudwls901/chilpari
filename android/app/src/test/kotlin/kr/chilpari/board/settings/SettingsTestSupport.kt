package kr.chilpari.board.settings

import java.io.IOException
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec

// 가짜 토큰·주소만 쓴다(실제 값 아님).
val TEST_TOKEN = "ab".repeat(16) + "01".repeat(16)
const val TEST_URL = "https://script.example.test/macros/s/FAKE/exec"
val TEST_CODE = "$TEST_URL#$TEST_TOKEN"
val OTHER_TOKEN = "cd".repeat(16) + "23".repeat(16)
val OTHER_CODE = "$TEST_URL#$OTHER_TOKEN"

class MemBlob : BlobStore {
    var data: ByteArray? = null
    var failWrites = false
    var writes = 0

    override fun read(): ByteArray? = data?.copyOf()

    override fun write(data: ByteArray) {
        if (failWrites) throw IOException()
        writes++
        this.data = data.copyOf()
    }

    override fun delete() {
        data = null
    }
}

/** 실제 AES-GCM을 메모리 키로 돌린다. */
fun memoryCipher(seed: Int = 7): AesGcmCipher {
    val key: SecretKey = SecretKeySpec(ByteArray(32) { (it * 3 + seed).toByte() }, "AES")
    return AesGcmCipher { key }
}

/** Keystore를 쓸 수 없는 기기 흉내. */
class BrokenCipher : SecretCipher {
    override fun encrypt(plain: ByteArray): ByteArray = throw CryptoException()

    override fun decrypt(blob: ByteArray): ByteArray = throw CryptoException()
}

fun ByteArray.containsBytes(needle: ByteArray): Boolean {
    if (needle.isEmpty() || needle.size > size) return false
    for (i in 0..size - needle.size) {
        var ok = true
        for (j in needle.indices) if (this[i + j] != needle[j]) { ok = false; break }
        if (ok) return true
    }
    return false
}
