package kr.chilpari.board.voicecheck

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.provider.Settings
import android.speech.tts.TextToSpeech

/**
 * 음성 점검의 안드로이드 쪽 얇은 껍데기. 규칙은 [InventoryLoader]·[VoiceCheckRunner]에 있고 JVM에서 시험한다.
 * 이 파일은 시스템 값을 옮기기만 하며 기기에서만 확인된다(`needs-device-test`). 문장은 이 파일에 오지 않는다.
 */
class AndroidEnginesProbe(private val context: Context) : EnginesProbe {
    private val app = context.applicationContext

    override fun defaultEngine(): String? =
        Settings.Secure.getString(app.contentResolver, "tts_default_synth")

    override fun enginePackages(): List<String> {
        // 엔진 목록은 서비스 연결 없이 읽힌다. 읽자마자 놓는다.
        val tts = TextToSpeech(app, null)
        return try {
            tts.engines.map { it.name }
        } finally {
            tts.shutdown()
        }
    }

    /** 메인 스레드에서 부른다(초기화 콜백이 메인 루퍼로 온다). */
    override fun probe(pkg: String, done: (EngineSnapshot) -> Unit) {
        val holder = arrayOfNulls<TextToSpeech>(1)
        holder[0] = TextToSpeech(
            app,
            { status ->
                val tts = holder[0]
                val voices = if (status == TextToSpeech.SUCCESS && tts != null) {
                    try {
                        tts.voices.orEmpty().map { v ->
                            VoiceDetail(
                                name = v.name,
                                language = v.locale.language,
                                country = v.locale.country,
                                networkRequired = v.isNetworkConnectionRequired,
                                installed = !v.features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED),
                                quality = Grade.fromAndroid(v.quality),
                                latency = Grade.fromAndroid(v.latency),
                            )
                        }
                    } catch (e: Exception) {
                        emptyList()
                    }
                } else {
                    emptyList()
                }
                tts?.shutdown()
                done(EngineSnapshot(pkg, status == TextToSpeech.SUCCESS, voices))
            },
            pkg,
        )
    }
}

/** 기본 네트워크에 인터넷 능력이 있으면 켜진 것으로 본다(없으면 꺼진 것). */
class AndroidConnectivityProbe(context: Context) : ConnectivityProbe {
    private val cm = context.applicationContext.getSystemService(ConnectivityManager::class.java)

    override fun isOnline(): Boolean {
        val manager = cm ?: return true
        val caps = manager.getNetworkCapabilities(manager.activeNetwork ?: return false) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
