package kr.chilpari.board.settings

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** 시험 화면 스냅숏 저장소: 암호화해 두고, 풀지 못하면 지운다. 가명 데이터만. */
class ExamSnapshotStoreTest {
    private val text = """{"v":1,"grade":2,"class":5,"att":{"absent":[{"number":3,"name":"별하늘","reason":"질병"}]}}"""

    @Test
    fun roundTripIsEncryptedOnDisk() {
        val blob = MemBlob()
        val store = ExamSnapshotStore(memoryCipher(), blob)
        assertNull(store.read())
        store.save(text)
        assertEquals(text, store.read())
        assertFalse("파일에 이름이 그대로 있지 않다", blob.data!!.containsBytes("별하늘".toByteArray(Charsets.UTF_8)))
        assertFalse(blob.data!!.containsBytes("absent".toByteArray(Charsets.UTF_8)))
        store.clear()
        assertNull(store.read())
        assertNull(blob.data)
    }

    @Test
    fun otherKeyOrDamageReadsAsNothingAndDeletes() {
        val blob = MemBlob()
        ExamSnapshotStore(memoryCipher(1), blob).save(text)
        assertNull(ExamSnapshotStore(memoryCipher(2), blob).read())
        assertNull("풀지 못한 파일은 지운다", blob.data)
    }

    @Test
    fun brokenCipherOrFailedWriteLeavesNothing() {
        val blob = MemBlob()
        ExamSnapshotStore(BrokenCipher(), blob).save(text)
        assertNull(blob.data)
        val failing = MemBlob().apply { failWrites = true }
        ExamSnapshotStore(memoryCipher(), failing).save(text)
        assertNull(failing.data)
    }
}
