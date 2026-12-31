package kr.chilpari.board.settings

import android.content.Context
import java.io.File

/**
 * 시험 화면 스냅숏(시험 화면 2판, docs/design-board-pages.md 7-5)을 앱 전용 파일에 암호화해 둔다.
 * 결시생 이름이 들어 있으므로 연결 코드와 같은 Keystore 키로 AES-GCM 암호화하고, 백업 규칙이 앱 파일 전체를 뺀다.
 * 읽다 실패하면(키 사라짐·변조) 없는 것으로 보고 파일을 지운다. 내용은 로그에 남기지 않는다. Android 클래스 없음(생성은 [ExamSnapshotStores]).
 */
class ExamSnapshotStore(private val cipher: SecretCipher, private val blob: BlobStore) {
    /** 통째로 바꾼다. 실패하면 조용히 넘어간다(다음 스냅숏에서 다시 쓴다). */
    fun save(text: String) {
        try {
            blob.write(cipher.encrypt(text.toByteArray(Charsets.UTF_8)))
        } catch (e: Exception) {
            clear()
        }
    }

    fun clear() {
        try { blob.delete() } catch (e: Exception) { /* 지우지 못해도 다음 저장이 덮는다 */ }
    }

    /** 없거나 풀 수 없으면 null. */
    fun read(): String? {
        val data = try { blob.read() } catch (e: Exception) { null } ?: return null
        return try {
            String(cipher.decrypt(data), Charsets.UTF_8)
        } catch (e: Exception) {
            clear()
            null
        }
    }
}

object ExamSnapshotStores {
    fun create(context: Context): ExamSnapshotStore =
        ExamSnapshotStore(AesGcmCipher(KeystoreKeyProvider()), FileBlobStore(File(File(context.filesDir, "settings"), "exam.bin")))
}
