package kr.chilpari.board.settings

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsStoreTest {
    private val secret = MemBlob()
    private val plain = MemBlob()

    private fun store(cipher: SecretCipher = memoryCipher()) = SettingsStore(cipher, secret, plain)

    private fun SettingsStore.poller(): PollerSettings =
        (readForPoller() as PollerSettingsResult.Ok).settings

    @Test fun emptyStoreIsNotConfigured() {
        val s = store()
        assertEquals(PollerSettingsResult.NotConfigured, s.readForPoller())
        assertNull(s.readForScreen())
        assertNull(s.maskedCode())
    }

    @Test fun saveAndReadForPoller() {
        val s = store()
        assertEquals(SaveResult.Saved, s.save(TEST_CODE, 3, 2))
        val p = s.poller()
        assertEquals(TEST_URL, p.serverUrl)
        assertEquals(TEST_TOKEN, p.token)
        assertEquals(3L, p.grade)
        assertEquals(2L, p.klass)
        assertEquals(0L, p.shownSeq)
    }

    @Test fun screenViewHasClassOnly() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        assertEquals(ScreenSettings(3, 2, 0), s.readForScreen())
        val fields = ScreenSettings::class.java.declaredFields.map { it.name }.toSet()
        assertEquals(setOf("grade", "klass", "shownSeq", "schoolName"), fields) // 학교 이름은 표시용(QR 연결 때 고른 것). 토큰·주소 필드는 없다
        assertFalse(ScreenSettings(3, 2, 0).toString().contains(TEST_TOKEN))
    }

    @Test fun pollerSettingsToStringHidesTokenAndUrl() {
        val text = store().also { it.save(TEST_CODE, 1, 1) }.poller().toString()
        assertFalse(text.contains(TEST_TOKEN))
        assertFalse(text.contains("script.example"))
        assertFalse(text.contains(TEST_TOKEN.take(4) + TEST_TOKEN.drop(4).take(4)))
    }

    @Test fun noPlaintextTokenOrUrlInAnyStoredBytes() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 9)
        for (blob in listOf(secret.data!!, plain.data!!)) {
            assertFalse(blob.containsBytes(TEST_TOKEN.toByteArray()))
            assertFalse(blob.containsBytes(TEST_URL.toByteArray()))
            assertFalse(blob.containsBytes(TEST_TOKEN.take(8).toByteArray()))
        }
    }

    @Test fun blankCodeKeepsStoredTokenAndChangesClass() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        val before = secret.data!!.toList()
        assertEquals(SaveResult.Saved, s.save("  ", 3, 5))
        assertEquals(SaveResult.Saved, s.save(null, 4, 5))
        val p = s.poller()
        assertEquals(TEST_TOKEN, p.token)
        assertEquals(4L, p.grade)
        assertEquals(5L, p.klass)
        assertEquals(before, secret.data!!.toList())
    }

    @Test fun blankCodeWithNothingStoredIsNoCode() {
        val s = store()
        assertEquals(SaveResult.NoCode, s.save("", 3, 2))
        assertNull(plain.data)
    }

    @Test fun newCodeOverwritesOldToken() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        assertEquals(SaveResult.Saved, s.save(OTHER_CODE, 3, 2))
        assertEquals(OTHER_TOKEN, s.poller().token)
    }

    @Test fun badCodeLeavesEverythingUnchanged() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        val a = secret.data!!.toList()
        val b = plain.data!!.toList()
        assertEquals(SaveResult.BadCode, s.save("http://x.test#$TEST_TOKEN", 1, 1))
        assertEquals(SaveResult.BadCode, s.save("$TEST_URL#abc", 1, 1))
        assertEquals(a, secret.data!!.toList())
        assertEquals(b, plain.data!!.toList())
    }

    @Test fun badClassIsRejected() {
        val s = store()
        assertEquals(SaveResult.BadClass, s.save(TEST_CODE, 0, 2))
        assertEquals(SaveResult.BadClass, s.save(TEST_CODE, 3, -1))
        assertNull(secret.data)
    }

    @Test fun maskedCodeNeverShowsFullToken() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        val m = s.maskedCode()!!
        assertFalse(m.contains(TEST_TOKEN))
        assertFalse(m.contains(TEST_TOKEN.take(12)))
        assertTrue(m.contains(TEST_TOKEN.take(4)))
        assertTrue(m.contains("•"))
        // 가린 표시는 웹 보드와 같은 규칙(ConnectionCode.mask)이다.
        assertEquals(kr.chilpari.board.logic.ConnectionCode.mask(TEST_CODE), m)
    }

    @Test fun keystoreUnavailableFailsLoudlyAndStoresNothing() {
        val s = store(BrokenCipher())
        assertEquals(SaveResult.StorageUnavailable, s.save(TEST_CODE, 3, 2))
        assertNull(secret.data)
        assertNull(plain.data)
        assertEquals(PollerSettingsResult.NotConfigured, s.readForPoller())
    }

    @Test fun keystoreUnavailableDoesNotWritePlaintextAnywhere() {
        val s = store(BrokenCipher())
        s.save(TEST_CODE, 3, 2)
        s.save(OTHER_CODE, 3, 2)
        assertEquals(0, secret.writes)
        assertEquals(0, plain.writes)
    }

    @Test fun keystoreLostAfterSaveIsUnreadableNotCrash() {
        store().save(TEST_CODE, 3, 2)
        val s = store(memoryCipher(99))
        assertEquals(PollerSettingsResult.Unreadable, s.readForPoller())
        assertNull(s.maskedCode())
    }

    @Test fun corruptedSecretIsUnreadable() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        secret.data = secret.data!!.also { it[it.size - 3] = (it[it.size - 3].toInt() xor 5).toByte() }
        assertEquals(PollerSettingsResult.Unreadable, s.readForPoller())
    }

    @Test fun secretThatDecryptsToGarbageIsUnreadable() {
        val c = memoryCipher()
        secret.data = c.encrypt("not json".toByteArray())
        plain.data = """{"grade":3,"class":2}""".toByteArray()
        assertEquals(PollerSettingsResult.Unreadable, SettingsStore(c, secret, plain).readForPoller())
        secret.data = c.encrypt("""{"u":"http://x.test","t":"$TEST_TOKEN"}""".toByteArray())
        assertEquals(PollerSettingsResult.Unreadable, SettingsStore(c, secret, plain).readForPoller())
    }

    @Test fun storageWriteFailureIsReported() {
        val s = store()
        secret.failWrites = true
        assertEquals(SaveResult.StorageUnavailable, s.save(TEST_CODE, 3, 2))
        secret.failWrites = false
        plain.failWrites = true
        assertEquals(SaveResult.StorageUnavailable, s.save(TEST_CODE, 3, 2))
    }

    @Test fun corruptPlainSettingsAreTreatedAsMissing() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        plain.data = "{{{".toByteArray()
        assertNull(s.readForScreen())
        assertEquals(PollerSettingsResult.NotConfigured, s.readForPoller())
    }

    @Test fun shownSeqIsPerClass() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        assertTrue(s.saveShownSeq(3, 2, 12))
        assertTrue(s.saveShownSeq(1, 1, 5))
        assertEquals(12L, s.readForScreen()!!.shownSeq)
        assertEquals(12L, s.poller().shownSeq)
        s.save(null, 1, 1)
        assertEquals(5L, s.readForScreen()!!.shownSeq)
        s.save(null, 3, 2)
        assertEquals(12L, s.readForScreen()!!.shownSeq)
    }

    @Test fun shownSeqDistinguishesSameGradeAndSameClassNumber() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 12)
        s.saveShownSeq(3, 1, 5)
        s.saveShownSeq(1, 2, 8)
        assertEquals(12L, s.readForScreen()!!.shownSeq)
        s.save(null, 3, 1)
        assertEquals(5L, s.readForScreen()!!.shownSeq)
        s.save(null, 1, 2)
        assertEquals(8L, s.readForScreen()!!.shownSeq)
    }

    @Test fun shownSeqOverwritesAndRejectsBadInput() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 12)
        s.saveShownSeq(3, 2, 4)
        assertEquals(4L, s.readForScreen()!!.shownSeq)
        assertFalse(s.saveShownSeq(3, 2, -1))
        assertFalse(s.saveShownSeq(0, 2, 1))
        assertEquals(4L, s.readForScreen()!!.shownSeq)
    }

    @Test fun shownSeqSurvivesClassChangeOfCode() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 12)
        s.save(OTHER_CODE, 3, 2)
        assertEquals(12L, s.readForScreen()!!.shownSeq)
    }

    @Test fun serverBehindDiscardsRememberedSeq() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 12)
        s.saveShownSeq(1, 1, 7)
        assertTrue(s.discardShownSeqIfServerBehind(3, 2, 3))
        assertEquals(0L, s.readForScreen()!!.shownSeq)
        // 다른 반의 기억은 그대로
        s.save(null, 1, 1)
        assertEquals(7L, s.readForScreen()!!.shownSeq)
    }

    @Test fun serverNotBehindKeepsRememberedSeq() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 12)
        val writesBefore = plain.writes
        assertFalse(s.discardShownSeqIfServerBehind(3, 2, 12))
        assertFalse(s.discardShownSeqIfServerBehind(3, 2, 40))
        assertEquals(12L, s.readForScreen()!!.shownSeq)
        assertEquals(writesBefore, plain.writes)
    }

    @Test fun serverBehindWithNothingRememberedIsFalse() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        assertFalse(s.discardShownSeqIfServerBehind(3, 2, 0))
    }

    @Test fun discardStillReportsTrueWhenWriteFails() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 12)
        plain.failWrites = true
        assertTrue(s.discardShownSeqIfServerBehind(3, 2, 1))
    }

    @Test fun clearRemovesEverything() {
        val s = store()
        s.save(TEST_CODE, 3, 2)
        s.saveShownSeq(3, 2, 9)
        assertTrue(s.clear())
        assertEquals(PollerSettingsResult.NotConfigured, s.readForPoller())
        assertNull(s.readForScreen())
        assertNull(s.maskedCode())
        assertNull(secret.data)
        assertNull(plain.data)
        // 지운 뒤에는 코드 없이 반만 저장할 수 없다
        assertEquals(SaveResult.NoCode, s.save(null, 3, 2))
        assertNotNull(store().also { it.save(TEST_CODE, 3, 2) }.readForScreen())
        assertEquals(0L, store().readForScreen()!!.shownSeq)
    }
}
