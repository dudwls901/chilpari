package kr.chilpari.board.settings

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class AesGcmCipherTest {
    private val plain = TEST_CODE.toByteArray()

    private fun assertCrypto(block: () -> Unit) {
        try {
            block()
            fail("CryptoException이 나와야 한다")
        } catch (e: CryptoException) {
            // 기대한 결과
        }
    }

    @Test fun roundTrip() {
        val c = memoryCipher()
        assertArrayEquals(plain, c.decrypt(c.encrypt(plain)))
    }

    @Test fun ciphertextHasNoPlaintextAndHasHeader() {
        val blob = memoryCipher().encrypt(plain)
        assertFalse(blob.containsBytes(TEST_TOKEN.toByteArray()))
        assertFalse(blob.containsBytes("https".toByteArray()))
        assertTrue(blob.size == 1 + AesGcmCipher.IV_BYTES + plain.size + AesGcmCipher.TAG_BYTES)
    }

    @Test fun eachEncryptionUsesNewIv() {
        val c = memoryCipher()
        val a = c.encrypt(plain)
        val b = c.encrypt(plain)
        assertNotEquals(a.toList(), b.toList())
        assertNotEquals(a.copyOfRange(1, 13).toList(), b.copyOfRange(1, 13).toList())
    }

    @Test fun tamperedBodyIsRejected() {
        val c = memoryCipher()
        val blob = c.encrypt(plain)
        blob[blob.size - 1] = (blob[blob.size - 1].toInt() xor 1).toByte()
        assertCrypto { c.decrypt(blob) }
    }

    @Test fun tamperedIvIsRejected() {
        val c = memoryCipher()
        val blob = c.encrypt(plain)
        blob[2] = (blob[2].toInt() xor 1).toByte()
        assertCrypto { c.decrypt(blob) }
    }

    @Test fun wrongKeyIsRejected() {
        val blob = memoryCipher(1).encrypt(plain)
        assertCrypto { memoryCipher(2).decrypt(blob) }
    }

    @Test fun unknownVersionAndTruncatedAreRejected() {
        val c = memoryCipher()
        val blob = c.encrypt(plain)
        val wrongVersion = blob.copyOf().also { it[0] = 2 }
        assertCrypto { c.decrypt(wrongVersion) }
        assertCrypto { c.decrypt(blob.copyOf(20)) }
        assertCrypto { c.decrypt(ByteArray(0)) }
    }

    @Test fun keyFailureBecomesCryptoException() {
        val c = AesGcmCipher { throw CryptoException() }
        assertCrypto { c.encrypt(plain) }
        assertCrypto { c.decrypt(memoryCipher().encrypt(plain)) }
    }

    @Test fun unexpectedRuntimeErrorBecomesCryptoException() {
        val c = AesGcmCipher { throw IllegalStateException("key=" + TEST_TOKEN) }
        try {
            c.encrypt(plain)
            fail()
        } catch (e: CryptoException) {
            assertFalse((e.message ?: "").contains(TEST_TOKEN))
            assertTrue(e.cause == null)
        }
    }
}
