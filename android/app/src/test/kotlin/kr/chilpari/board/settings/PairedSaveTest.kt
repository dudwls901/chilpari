package kr.chilpari.board.settings

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** 칠판 QR 연결로 받은 값 저장(spec-board-pairing 4장, 6장 `학교 이름 한 줄 추가`). */
class PairedSaveTest {
    private val secret = MemBlob()
    private val plain = MemBlob()

    private fun store(cipher: SecretCipher = memoryCipher()) = SettingsStore(cipher, secret, plain)

    @Test fun savePairedIsReadByPollerAndForRepair() {
        val s = store()
        assertEquals(SaveResult.Saved, s.savePaired(TEST_URL, TEST_TOKEN, 1, 3, "샘플중학교"))
        val p = (s.readForPoller() as PollerSettingsResult.Ok).settings
        assertEquals(TEST_URL, p.serverUrl)
        assertEquals(TEST_TOKEN, p.token)
        assertEquals(1L, p.grade)
        assertEquals(3L, p.klass)
        assertEquals(PairingTarget(TEST_URL, "샘플중학교", 1, 3), s.readPairingTarget())
        // 토큰은 평문 파일에 없다
        assertFalse(plain.read()!!.containsBytes(TEST_TOKEN.toByteArray()))
        assertFalse(secret.read()!!.containsBytes(TEST_TOKEN.toByteArray()))
    }

    @Test fun badValuesAreRejectedWithoutWriting() {
        val s = store()
        assertEquals(SaveResult.BadCode, s.savePaired(TEST_URL, "short", 1, 3, "샘플중학교"))
        assertEquals(SaveResult.BadCode, s.savePaired("http://evil.example.test/exec", TEST_TOKEN, 1, 3, "샘플중학교"))
        assertEquals(SaveResult.BadClass, s.savePaired(TEST_URL, TEST_TOKEN, 0, 3, "샘플중학교"))
        assertNull(secret.read())
        assertEquals(SaveResult.StorageUnavailable, store(BrokenCipher()).savePaired(TEST_URL, TEST_TOKEN, 1, 3, "샘플중학교"))
        assertNull(secret.read())
    }

    @Test fun connectionCodeSaveDropsSchoolName() {
        val s = store()
        s.savePaired(TEST_URL, TEST_TOKEN, 1, 3, "샘플중학교")
        s.save(null, 2, 1) // 반만 바꾸면 학교 이름은 남는다
        assertEquals("샘플중학교", s.readPairingTarget()!!.schoolName)
        s.save(TEST_CODE, 2, 1) // 연결 코드로 다시 연결하면 지운다
        assertEquals(PairingTarget(TEST_URL, "", 2, 1), s.readPairingTarget())
        assertEquals("", s.readForScreen()!!.schoolName)
    }

    @Test fun screenSettingsCarrySchoolNameButNoSecret() {
        val s = store()
        s.savePaired(TEST_URL, TEST_TOKEN, 1, 3, "샘플중학교")
        val screen = s.readForScreen()!!
        assertEquals("샘플중학교", screen.schoolName)
        assertFalse(screen.toString().contains(TEST_TOKEN))
        assertFalse(screen.toString().contains(TEST_URL))
    }

    @Test fun noTargetWithoutStoredConnection() {
        assertNull(store().readPairingTarget())
        assertNull(store(BrokenCipher()).readPairingTarget())
    }
}
