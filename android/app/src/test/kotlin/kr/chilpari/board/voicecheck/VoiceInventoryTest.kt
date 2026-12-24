package kr.chilpari.board.voicecheck

import kr.chilpari.board.speech.FakeScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

fun vd(
    name: String = "ko-kr-local",
    lang: String = "ko",
    country: String = "KR",
    net: Boolean = false,
    installed: Boolean = true,
    q: Grade = Grade.NORMAL,
    l: Grade = Grade.LOW,
) = VoiceDetail(name, lang, country, net, installed, q, l)

class VoiceInventoryTest {
    @Test
    fun gradesMapAndroidValues() {
        assertEquals(Grade.VERY_LOW, Grade.fromAndroid(100))
        assertEquals(Grade.LOW, Grade.fromAndroid(200))
        assertEquals(Grade.NORMAL, Grade.fromAndroid(300))
        assertEquals(Grade.HIGH, Grade.fromAndroid(400))
        assertEquals(Grade.VERY_HIGH, Grade.fromAndroid(500))
        assertEquals(Grade.UNKNOWN, Grade.fromAndroid(0))
        assertEquals(Grade.UNKNOWN, Grade.fromAndroid(250))
    }

    @Test
    fun rowsListKoreanVoicesPerEngineAndFlagUsable() {
        val inv = VoiceInventory(
            "pkg.a",
            listOf(
                EngineSnapshot("pkg.a", true, listOf(vd("ko-net", net = true), vd("ko-local"), vd("en-us", "en", "US"))),
                EngineSnapshot("pkg.b", true, listOf(vd("en-only", "en", "US"))),
                EngineSnapshot("pkg.c", false, emptyList()),
            ),
        )
        val rows = inv.rows()
        assertEquals(4, rows.size)
        val a = rows.filter { it.enginePackage == "pkg.a" }
        assertEquals(2, a.size) // 영어 음성은 줄이 없다
        assertTrue(a.all { it.isDefault && it.totalVoices == 3 })
        assertFalse(a.first { it.voice!!.name == "ko-net" }.usable)
        assertTrue(a.first { it.voice!!.name == "ko-local" }.usable)
        assertNull(rows.first { it.enginePackage == "pkg.b" }.voice)
        assertEquals(1, rows.first { it.enginePackage == "pkg.b" }.totalVoices)
        assertFalse(rows.first { it.enginePackage == "pkg.c" }.initOk)
    }

    @Test
    fun notInstalledKoreanVoiceIsListedButNotUsable() {
        val inv = VoiceInventory(null, listOf(EngineSnapshot("pkg.a", true, listOf(vd(installed = false)))))
        assertFalse(inv.rows().single().usable)
        assertNull(inv.usableVoice("pkg.a"))
    }

    @Test
    fun usableVoicePrefersKoKrAndNeverNetwork() {
        val inv = VoiceInventory(
            null,
            listOf(EngineSnapshot("p.a", true, listOf(vd("net", net = true), vd("ko-x", country = ""), vd("ko-kr")))),
        )
        assertEquals("ko-kr", inv.usableVoice("p.a")!!.name)
        assertNull(inv.usableVoice("p.zzz"))
    }

    private class FakeProbe(val pkgs: List<String>, val default: String? = null) : EnginesProbe {
        val asked = mutableListOf<String>()
        val callbacks = HashMap<String, (EngineSnapshot) -> Unit>()
        var throwOn: String? = null
        override fun defaultEngine() = default
        override fun enginePackages() = pkgs
        override fun probe(pkg: String, done: (EngineSnapshot) -> Unit) {
            asked.add(pkg)
            if (pkg == throwOn) throw IllegalStateException("probe")
            callbacks[pkg] = done
        }
    }

    @Test
    fun loaderGoesThroughEnginesOneByOne() {
        val probe = FakeProbe(listOf("p.a", "p.b", "p.a"), "p.a")
        val s = FakeScheduler()
        var out: VoiceInventory? = null
        InventoryLoader(probe, s, 1000).load { out = it }
        assertEquals(listOf("p.a"), probe.asked) // 하나가 끝나야 다음으로
        probe.callbacks.getValue("p.a")(EngineSnapshot("p.a", true, listOf(vd())))
        assertEquals(listOf("p.a", "p.b"), probe.asked) // 중복 패키지는 한 번
        assertNull(out)
        probe.callbacks.getValue("p.b")(EngineSnapshot("p.b", true, emptyList()))
        assertEquals(listOf("p.a", "p.b"), out!!.engines.map { it.pkg })
        assertEquals("p.a", out!!.defaultEngine)
        assertEquals(0, s.pendingCount)
    }

    @Test
    fun silentEngineTimesOutAndLoadingContinues() {
        val probe = FakeProbe(listOf("p.a", "p.b"))
        val s = FakeScheduler()
        var out: VoiceInventory? = null
        InventoryLoader(probe, s, 1000).load { out = it }
        s.advance(1000)
        assertEquals(listOf("p.a", "p.b"), probe.asked)
        // 늦게 온 답은 무시한다
        probe.callbacks.getValue("p.a")(EngineSnapshot("p.a", true, listOf(vd())))
        probe.callbacks.getValue("p.b")(EngineSnapshot("p.b", true, emptyList()))
        val e = out!!.engines
        assertEquals(2, e.size)
        assertFalse(e[0].initOk)
        assertTrue(e[0].voices.isEmpty())
        assertTrue(e[1].initOk)
    }

    @Test
    fun probeThatThrowsIsRecordedAsFailedEngine() {
        val probe = FakeProbe(listOf("p.a", "p.b")).also { it.throwOn = "p.a" }
        var out: VoiceInventory? = null
        InventoryLoader(probe, FakeScheduler(), 1000).load { out = it }
        probe.callbacks.getValue("p.b")(EngineSnapshot("p.b", true, emptyList()))
        assertFalse(out!!.engines[0].initOk)
        assertEquals(2, out!!.engines.size)
    }

    @Test
    fun sanitizeKeepsOnlyKnownShapes() {
        assertEquals("com.google.android.tts", Sanitize.pkg("com.google.android.tts"))
        assertEquals("invalid_package", Sanitize.pkg("숲현혁 학생"))
        assertEquals("invalid_package", Sanitize.pkg("a b.c"))
        assertEquals("ko-kr-x-ism-local", Sanitize.token("ko-kr-x-ism-local"))
        assertEquals("invalid", Sanitize.token("숲현혁"))
        assertEquals("invalid", Sanitize.token("a|b"))
        assertEquals("invalid", Sanitize.token(""))
    }
}
