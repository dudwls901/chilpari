package kr.chilpari.board.speech

import kotlin.math.PI
import kotlin.math.sin

/**
 * 알림음을 기기 안에서 합성한다(웹 보드의 짧은 두 음과 같은 880Hz 다음 1175Hz). 외부 음원·네트워크 없음.
 * 16비트 모노 PCM. 처음·끝·음이 바뀌는 곳에 짧은 페이드를 둬서 딱 소리가 나지 않게 한다.
 */
object ToneSynth {
    const val SAMPLE_RATE = 22050
    const val DURATION_MS = 500
    private const val AMPLITUDE = 0.3
    private const val FADE_MS = 8

    fun pcm(sampleRate: Int = SAMPLE_RATE): ShortArray {
        val total = sampleRate * DURATION_MS / 1000
        val half = total / 2
        val fade = sampleRate * FADE_MS / 1000
        val out = ShortArray(total)
        var phase = 0.0
        for (i in 0 until total) {
            val freq = if (i < half) 880.0 else 1175.0
            phase += 2.0 * PI * freq / sampleRate
            val segEdge = if (i < half) minOf(i, half - 1 - i) else minOf(i - half, total - 1 - i)
            val env = if (segEdge < fade) segEdge.toDouble() / fade else 1.0
            out[i] = (sin(phase) * AMPLITUDE * env * Short.MAX_VALUE).toInt().toShort()
        }
        return out
    }
}
