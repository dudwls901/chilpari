package kr.chilpari.board.service

import kr.chilpari.board.poller.PollerStorage
import kr.chilpari.board.poller.SettingsPollerStorage
import kr.chilpari.board.settings.MemBlob
import kr.chilpari.board.settings.SettingsStore
import kr.chilpari.board.settings.TEST_CODE
import kr.chilpari.board.settings.memoryCipher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsPollerStorageTest {
    private val store = SettingsStore(memoryCipher(), MemBlob(), MemBlob()).also { it.save(TEST_CODE, 2, 5) }

    private fun storage(grade: Long = 2, klass: Long = 5): PollerStorage = SettingsPollerStorage(store, grade, klass)

    @Test
    fun loadsWhatWasSaved() {
        assertEquals(0L, storage().loadShownSeq())
        storage().saveShownSeq(17)
        assertEquals(17L, storage().loadShownSeq())
        assertEquals(17L, store.readForScreen()!!.shownSeq)
    }

    @Test
    fun otherClassSeqIsNotUsed() {
        storage().saveShownSeq(17)
        assertEquals(0L, storage(grade = 3, klass = 1).loadShownSeq())
    }

    @Test
    fun savesPerClass() {
        storage().saveShownSeq(9)
        storage(3, 1).saveShownSeq(4)
        assertEquals(9L, storage().loadShownSeq())
        store.save(null, 3, 1)
        assertEquals(4L, storage(3, 1).loadShownSeq())
    }

    @Test
    fun noSettingsMeansZero() {
        val empty = SettingsStore(memoryCipher(), MemBlob(), MemBlob())
        assertEquals(0L, SettingsPollerStorage(empty, 2, 5).loadShownSeq())
    }

    @Test
    fun discardsWhenServerIsBehind() {
        storage().saveShownSeq(10)
        assertFalse(storage().discardShownSeqIfServerBehind(10))
        assertEquals(10L, storage().loadShownSeq())
        assertTrue(storage().discardShownSeqIfServerBehind(3))
        assertEquals(0L, storage().loadShownSeq())
    }
}
