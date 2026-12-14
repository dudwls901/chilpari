package kr.chilpari.board.settings

import java.io.IOException

/** 바이트 한 덩어리를 읽고 쓰는 자리. 안드로이드에서는 앱 전용 파일, 시험에서는 메모리. */
interface BlobStore {
    /** 없으면 null. */
    @Throws(IOException::class)
    fun read(): ByteArray?

    /** 통째로 바꾼다(쓰다 끊겨도 옛 내용이 남거나 새 내용이 되어야 하고 반쯤 쓴 상태가 없어야 한다). */
    @Throws(IOException::class)
    fun write(data: ByteArray)

    @Throws(IOException::class)
    fun delete()
}
