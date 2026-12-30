package kr.chilpari.board.settings

import java.io.IOException
import kr.chilpari.board.logic.ConnectionCode
import kr.chilpari.board.logic.ConnectionCodeResult
import org.json.JSONException
import org.json.JSONObject

/**
 * 연결 설정 저장소(spec-poc2 3-8).
 *
 * - 연결 코드(주소 + 토큰)는 [SecretCipher]로 암호화한 [secretFile]에만 둔다. 평문 대체 저장은 없다.
 * - 학년·반과 반별 '띄운 마지막 순번'은 비밀이 아니라 [plainFile]에 JSON으로 둔다.
 * - 읽기 API는 둘이다: 폴러용 [readForPoller](토큰 포함)와 화면용 [readForScreen](토큰 필드 없음).
 * - 저장된 코드는 돌려주지 않고 [maskedCode]의 가린 표시만 있다.
 * - 이 클래스는 로그를 남기지 않는다.
 *
 * 여러 스레드에서 부를 수 있게 모든 공개 함수는 한 잠금 안에서 돈다.
 */
class SettingsStore(
    private val cipher: SecretCipher,
    private val secretFile: BlobStore,
    private val plainFile: BlobStore,
    /** debug 빌드만 true: 가짜 보드 서버의 로컬 http 코드를 받는다(`ConnectionCode`). release는 늘 false. */
    private val allowLocalCleartext: Boolean = false,
) {
    private val lock = Any()

    /**
     * 연결 설정을 저장한다. [code]가 비었으면(null·공백) 저장된 코드를 그대로 두고 학년·반만 바꾼다.
     * 검사와 암호화를 모두 끝낸 뒤에만 쓰므로, 검사·암호화에서 실패하면 저장된 것은 바뀌지 않는다.
     */
    fun save(code: String?, grade: Long, klass: Long): SaveResult = synchronized(lock) {
        if (grade < 1 || klass < 1) return SaveResult.BadClass
        val newSecret: ByteArray? = if (code.isNullOrBlank()) {
            null
        } else {
            when (val parsed = ConnectionCode.parse(code, allowLocalCleartext)) {
                is ConnectionCodeResult.Error -> return SaveResult.BadCode
                is ConnectionCodeResult.Ok -> try {
                    cipher.encrypt(encodeSecret(parsed.serverUrl, parsed.token))
                } catch (e: CryptoException) {
                    return SaveResult.StorageUnavailable
                }
            }
        }
        try {
            if (newSecret != null) {
                secretFile.write(newSecret)
            } else if (secretFile.read() == null) {
                return SaveResult.NoCode
            }
            val plain = loadPlain()
            plain.put(KEY_GRADE, grade)
            plain.put(KEY_CLASS, klass)
            if (newSecret != null) {
                plain.remove(KEY_SCHOOL) // 연결 코드로 바꾸면 QR로 고른 학교 이름·코드는 더 맞지 않는다
                plain.remove(KEY_SCHOOL_CODE)
            }
            plainFile.write(plain.toString().toByteArray(Charsets.UTF_8))
            SaveResult.Saved
        } catch (e: IOException) {
            SaveResult.StorageUnavailable
        }
    }

    /**
     * 칠판 QR 연결(spec-board-pairing 4장)로 받은 서버 주소·토큰·학년·반과 표시용 학교 이름을 저장한다.
     * 주소·토큰은 연결 코드와 같은 모양 검사를 거쳐 같은 암호화 파일에 둔다(평문 대체 저장 없음).
     * [schoolCode]는 공개 학교 목록의 NEIS 학교 코드(7자리, 공개 값). 데이터 이전 뒤 다시 찾기(design-handover 5-3)에 쓴다. 모양이 틀리면 두지 않는다.
     */
    fun savePaired(serverUrl: String, token: String, grade: Long, klass: Long, schoolName: String, schoolCode: String = ""): SaveResult = synchronized(lock) {
        if (grade < 1 || klass < 1) return SaveResult.BadClass
        val parsed = ConnectionCode.parse("$serverUrl#$token", allowLocalCleartext) as? ConnectionCodeResult.Ok ?: return SaveResult.BadCode
        val secret = try {
            cipher.encrypt(encodeSecret(parsed.serverUrl, parsed.token))
        } catch (e: CryptoException) {
            return SaveResult.StorageUnavailable
        }
        try {
            secretFile.write(secret)
            val plain = loadPlain()
            plain.put(KEY_GRADE, grade)
            plain.put(KEY_CLASS, klass)
            plain.put(KEY_SCHOOL, schoolName.take(SCHOOL_NAME_MAX))
            if (SCHOOL_CODE.matches(schoolCode)) plain.put(KEY_SCHOOL_CODE, schoolCode) else plain.remove(KEY_SCHOOL_CODE)
            plainFile.write(plain.toString().toByteArray(Charsets.UTF_8))
            SaveResult.Saved
        } catch (e: IOException) {
            SaveResult.StorageUnavailable
        }
    }

    /**
     * 데이터 이전 ②(design-handover 5-1): 옛 서버가 알려 준 새 주소를 boardKnow로 확인한 뒤 주소만 바꾼다.
     * 토큰·학년·반·순번·학교 이름·코드는 그대로다(새 서버가 같은 토큰과 순번 바닥을 가져왔다).
     * 새 주소는 연결 코드와 같은 모양 검사를 거친다. 저장된 연결이 없거나 풀 수 없거나 토큰이 [expectedToken]과 다르면 false.
     */
    fun saveMovedServer(newUrl: String, expectedToken: String): Boolean = synchronized(lock) {
        val blob = try {
            secretFile.read()
        } catch (e: IOException) {
            null
        } ?: return false
        val secret = try {
            decodeSecret(cipher.decrypt(blob))
        } catch (e: CryptoException) {
            null
        } ?: return false
        if (secret.second != expectedToken) return false
        val parsed = ConnectionCode.parse("$newUrl#${secret.second}", allowLocalCleartext) as? ConnectionCodeResult.Ok ?: return false
        val next = try {
            cipher.encrypt(encodeSecret(parsed.serverUrl, parsed.token))
        } catch (e: CryptoException) {
            return false
        }
        try {
            secretFile.write(next)
            true
        } catch (e: IOException) {
            false
        }
    }

    /** 저장된 NEIS 학교 코드(공개 값). 없으면 null. */
    fun schoolCode(): String? = synchronized(lock) {
        loadPlain().optString(KEY_SCHOOL_CODE, "").takeIf { SCHOOL_CODE.matches(it) }
    }

    /**
     * bad_token 뒤 다시 연결(2-4)에 쓸 저장된 학교 서버 주소·학교 이름·학년·반. 토큰은 주지 않는다.
     * 주소를 풀 수 없거나 학년·반이 없으면 null(학교 고르기부터).
     */
    fun readPairingTarget(): PairingTarget? = synchronized(lock) {
        val blob = try {
            secretFile.read()
        } catch (e: IOException) {
            null
        } ?: return null
        val secret = try {
            decodeSecret(cipher.decrypt(blob))
        } catch (e: CryptoException) {
            null
        } ?: return null
        val plain = loadPlain()
        val grade = plain.optLong(KEY_GRADE, 0)
        val klass = plain.optLong(KEY_CLASS, 0)
        if (grade < 1 || klass < 1) return null
        PairingTarget(secret.first, plain.optString(KEY_SCHOOL, ""), grade, klass)
    }

    /** 폴러(서비스) 전용. 토큰이 들어 있다. */
    fun readForPoller(): PollerSettingsResult = synchronized(lock) {
        val blob = try {
            secretFile.read()
        } catch (e: IOException) {
            return PollerSettingsResult.Unreadable
        } ?: return PollerSettingsResult.NotConfigured
        val secret = try {
            decodeSecret(cipher.decrypt(blob))
        } catch (e: CryptoException) {
            return PollerSettingsResult.Unreadable
        } ?: return PollerSettingsResult.Unreadable
        val plain = loadPlain()
        val grade = plain.optLong(KEY_GRADE, 0)
        val klass = plain.optLong(KEY_CLASS, 0)
        if (grade < 1 || klass < 1) return PollerSettingsResult.NotConfigured
        PollerSettingsResult.Ok(
            PollerSettings(secret.first, secret.second, grade, klass, shownSeqOf(plain, grade, klass)),
        )
    }

    /** 화면(WebView)용. 학년·반·순번과 표시용 학교 이름만 준다. 설정이 없으면 null. */
    fun readForScreen(): ScreenSettings? = synchronized(lock) {
        val plain = loadPlain()
        val grade = plain.optLong(KEY_GRADE, 0)
        val klass = plain.optLong(KEY_CLASS, 0)
        if (grade < 1 || klass < 1) return null
        ScreenSettings(grade, klass, shownSeqOf(plain, grade, klass), plain.optString(KEY_SCHOOL, ""))
    }

    /** 입력란에 보여 줄 가린 표시. 저장된 코드가 없거나 풀 수 없으면 null. 코드 자체는 돌려주지 않는다. */
    fun maskedCode(): String? = synchronized(lock) {
        val blob = try {
            secretFile.read()
        } catch (e: IOException) {
            null
        } ?: return null
        val secret = try {
            decodeSecret(cipher.decrypt(blob))
        } catch (e: CryptoException) {
            null
        } ?: return null
        ConnectionCode.mask(secret.first + "#" + secret.second)
    }

    /** 반별로 띄운 마지막 순번을 기억한다. 음수·잘못된 반은 버린다. 저장하지 못하면 false(순번은 이어 받기용이라 호출을 막지 않는다). */
    fun saveShownSeq(grade: Long, klass: Long, seq: Long): Boolean = synchronized(lock) {
        if (grade < 1 || klass < 1 || seq < 0) return false
        val plain = loadPlain()
        seqMap(plain).put(classKey(grade, klass), seq)
        writePlain(plain)
    }

    /**
     * 서버가 알려 준 반의 `lastSeq`가 기억한 순번보다 작으면(호출 시트가 비워짐) 기억한 순번을 버리고 true.
     * 폴러가 응답마다 부른다. 같거나 크면 그대로 두고 false. 지우지 못해도 true를 돌려 폴러가 커서를 0으로 맞추게 한다.
     */
    fun discardShownSeqIfServerBehind(grade: Long, klass: Long, serverLastSeq: Long): Boolean = synchronized(lock) {
        val plain = loadPlain()
        val map = seqMap(plain)
        val key = classKey(grade, klass)
        if (serverLastSeq >= map.optLong(key, 0)) return false
        map.remove(key)
        writePlain(plain)
        true
    }

    /** 코드와 설정을 모두 지운다(초기화). */
    fun clear(): Boolean = synchronized(lock) {
        try {
            secretFile.delete()
            plainFile.delete()
            true
        } catch (e: IOException) {
            false
        }
    }

    // 비밀 안의 모양: {"u": 주소, "t": 토큰}
    private fun encodeSecret(url: String, token: String): ByteArray =
        JSONObject().put("u", url).put("t", token).toString().toByteArray(Charsets.UTF_8)

    private fun decodeSecret(bytes: ByteArray): Pair<String, String>? = try {
        val o = JSONObject(String(bytes, Charsets.UTF_8))
        val parsed = ConnectionCode.parse(o.optString("u") + "#" + o.optString("t"), allowLocalCleartext)
        if (parsed is ConnectionCodeResult.Ok) parsed.serverUrl to parsed.token else null
    } catch (e: JSONException) {
        null
    }

    private fun loadPlain(): JSONObject = try {
        val bytes = plainFile.read()
        if (bytes == null) JSONObject() else JSONObject(String(bytes, Charsets.UTF_8))
    } catch (e: IOException) {
        JSONObject()
    } catch (e: JSONException) {
        JSONObject()
    }

    private fun writePlain(plain: JSONObject): Boolean = try {
        plainFile.write(plain.toString().toByteArray(Charsets.UTF_8))
        true
    } catch (e: IOException) {
        false
    }

    private fun seqMap(plain: JSONObject): JSONObject =
        plain.optJSONObject(KEY_SEQ) ?: JSONObject().also { plain.put(KEY_SEQ, it) }

    private fun shownSeqOf(plain: JSONObject, grade: Long, klass: Long): Long =
        (plain.optJSONObject(KEY_SEQ)?.optLong(classKey(grade, klass), 0) ?: 0L).coerceAtLeast(0L)

    private fun classKey(grade: Long, klass: Long) = "$grade-$klass"

    private companion object {
        const val KEY_GRADE = "grade"
        const val KEY_CLASS = "class"
        const val KEY_SEQ = "seq"
        const val KEY_SCHOOL = "school"
        const val KEY_SCHOOL_CODE = "schoolCode"
        const val SCHOOL_NAME_MAX = 40
        val SCHOOL_CODE = Regex("^[0-9]{7}$")
    }
}
