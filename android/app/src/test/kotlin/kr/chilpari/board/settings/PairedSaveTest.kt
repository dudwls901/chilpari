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

    // ---- 데이터 이전 ②: 학교 코드 저장과 새 주소로 바꾸기 (design-handover 5-1, 5-3) ----
    @Test fun schoolCodeIsKeptOnlyWhenSevenDigitsAndDroppedByConnectionCode() {
        val s = store()
        assertEquals(SaveResult.Saved, s.savePaired(TEST_URL, TEST_TOKEN, 1, 3, "샘플중학교", "1234567"))
        assertEquals("1234567", s.schoolCode())
        assertEquals(SaveResult.Saved, s.savePaired(TEST_URL, TEST_TOKEN, 1, 3, "샘플중학교", "12a"))
        assertNull(s.schoolCode())
        s.savePaired(TEST_URL, TEST_TOKEN, 1, 3, "샘플중학교", "1234567")
        assertEquals(SaveResult.Saved, s.save(TEST_CODE, 1, 3))
        assertNull(s.schoolCode())
    }

    @Test fun movedServerKeepsTokenClassAndSeq() {
        val s = store()
        s.savePaired(TEST_URL, TEST_TOKEN, 2, 4, "샘플중학교", "1234567")
        s.saveShownSeq(2, 4, 57)
        val newUrl = "https://script.google.com/macros/s/" + "N".repeat(40) + "/exec"
        assertFalse("토큰이 다르면 바꾸지 않는다", s.saveMovedServer(newUrl, "f".repeat(64)))
        assertFalse("주소 모양이 틀리면 바꾸지 않는다", s.saveMovedServer("http://evil.example.test/exec", TEST_TOKEN))
        assertEquals(TEST_URL, (s.readForPoller() as PollerSettingsResult.Ok).settings.serverUrl)
        assertEquals(true, s.saveMovedServer(newUrl, TEST_TOKEN))
        val p = (s.readForPoller() as PollerSettingsResult.Ok).settings
        assertEquals(newUrl, p.serverUrl)
        assertEquals(TEST_TOKEN, p.token)
        assertEquals(2L, p.grade)
        assertEquals(4L, p.klass)
        assertEquals(57L, p.shownSeq)
        assertEquals("1234567", s.schoolCode())
        assertEquals("샘플중학교", s.readPairingTarget()!!.schoolName)
        assertFalse("저장된 연결이 없으면 바꾸지 않는다", SettingsStore(memoryCipher(), MemBlob(), MemBlob()).saveMovedServer(newUrl, TEST_TOKEN))
    }
}
