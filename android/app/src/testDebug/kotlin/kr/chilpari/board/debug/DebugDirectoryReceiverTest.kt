package kr.chilpari.board.debug

import org.junit.Assert.assertEquals
import org.junit.Test

class DebugDirectoryReceiverTest {
    @Test
    fun onlyLocalFakeDirectoryIsAccepted() {
        val cases = listOf(
            "http://10.0.2.2:8787/directory" to true,
            "http://127.0.0.1:9/directory" to true,
            "http://localhost/x" to true,
            "https://script.example.test/exec" to false,
            "http://evil.example.test/directory" to false,
            "http://10.0.2.2:8787/directory#x" to false,
            "http://10.0.2.2:8787" to false,
        )
        for ((url, want) in cases) assertEquals(url, want, DebugDirectoryReceiver.isLocal(url))
    }
}
