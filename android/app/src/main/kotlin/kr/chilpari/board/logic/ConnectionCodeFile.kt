package kr.chilpari.board.logic

import java.io.IOException
import java.io.InputStream

/** 파일에서 연결 코드를 찾은 결과. 글 내용(코드 밖의 글)은 어디에도 담지 않는다. */
sealed interface CodeFileResult {
    /** 코드 한 개. */
    data class Found(val code: String) : CodeFileResult

    /** 코드가 없다(모양이 다른 글, 토큰 길이가 틀린 코드, http 주소 포함). */
    data object NotFound : CodeFileResult

    /** 서로 다른 코드가 둘 이상이라 어느 것인지 알 수 없다. 아무것도 입력하지 않는다. */
    data object Multiple : CodeFileResult

    /** 읽는 크기 상한을 넘는다. */
    data object TooLarge : CodeFileResult

    /** 읽지 못했다(권한·입출력 오류). 이유 글은 담지 않는다. */
    data object Unreadable : CodeFileResult
}

/**
 * 사용자가 고른 글 파일에서 연결 코드 한 개를 찾는 순수 로직(이슈 #81). 규칙은 [ConnectionCode.parse]와 같다.
 *
 * - 읽는 크기는 [MAX_BYTES]까지다. 넘으면 내용을 보지 않고 [CodeFileResult.TooLarge].
 * - 앞뒤 공백·줄바꿈·BOM(UTF-8, UTF-16), 코드 앞뒤에 섞인 다른 글, 따옴표·꺾쇠로 감싼 것은 허용한다.
 * - 코드 모양은 `https://…#` + 소문자 16진수 64자뿐이다. 토큰 앞뒤로 글자가 더 붙으면 코드로 보지 않는다.
 * - 서로 다른 코드가 둘 이상이면 [CodeFileResult.Multiple]. 같은 코드가 반복된 것은 하나로 센다.
 * - 로그를 남기지 않고, 파일 내용을 결과 밖으로 내보내지 않는다.
 */
object ConnectionCodeFile {
    const val MAX_BYTES = 8 * 1024
    private const val SCHEME = "https://"
    private const val TRAILING_PUNCTUATION = ".,;:!?)]}"
    private const val WRAPPERS = "\"'`<>"

    /** 스트림을 상한까지만 읽어 코드를 찾는다. 스트림은 닫지 않는다(부른 쪽이 닫는다). */
    fun read(stream: InputStream): CodeFileResult {
        val bytes = try {
            readLimited(stream)
        } catch (e: IOException) {
            return CodeFileResult.Unreadable
        } catch (e: SecurityException) {
            return CodeFileResult.Unreadable
        } ?: return CodeFileResult.TooLarge
        return find(decode(bytes))
    }

    /** 상한을 넘으면 null. */
    internal fun readLimited(stream: InputStream): ByteArray? {
        val buf = ByteArray(MAX_BYTES + 1)
        var n = 0
        while (n < buf.size) {
            val r = stream.read(buf, n, buf.size - n)
            if (r < 0) break
            n += r
        }
        return if (n > MAX_BYTES) null else buf.copyOf(n)
    }

    internal fun decode(bytes: ByteArray): String {
        val b0 = bytes.getOrNull(0)?.toInt()?.and(0xFF)
        val b1 = bytes.getOrNull(1)?.toInt()?.and(0xFF)
        return when {
            b0 == 0xFF && b1 == 0xFE -> String(bytes, 2, bytes.size - 2, Charsets.UTF_16LE)
            b0 == 0xFE && b1 == 0xFF -> String(bytes, 2, bytes.size - 2, Charsets.UTF_16BE)
            else -> String(bytes, Charsets.UTF_8) // UTF-8 BOM은 글자(U+FEFF)로 남아 공백처럼 나뉜다.
        }
    }

    fun find(text: String): CodeFileResult {
        val found = LinkedHashSet<String>()
        for (piece in splitPieces(text)) {
            val at = piece.lastIndexOf('#')
            if (at < 0) continue
            val start = piece.lastIndexOf(SCHEME, at)
            if (start < 0) continue
            val candidate = piece.substring(start).trimEnd { it in TRAILING_PUNCTUATION }
            if (ConnectionCode.parse(candidate) is ConnectionCodeResult.Ok) found += candidate
        }
        return when (found.size) {
            0 -> CodeFileResult.NotFound
            1 -> CodeFileResult.Found(found.first())
            else -> CodeFileResult.Multiple
        }
    }

    private fun isSeparator(c: Char): Boolean = c.isWhitespace() || c == '\uFEFF' || c in WRAPPERS

    private fun splitPieces(text: String): List<String> {
        val out = ArrayList<String>()
        val cur = StringBuilder()
        for (c in text) {
            if (isSeparator(c)) {
                if (cur.isNotEmpty()) out += cur.toString()
                cur.setLength(0)
            } else {
                cur.append(c)
            }
        }
        if (cur.isNotEmpty()) out += cur.toString()
        return out
    }
}
