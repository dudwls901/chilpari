package kr.chilpari.board.signal

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SignalCodecTest {
    private val prefix = CallIdPrefix.of(Pseudo.FULL_ID)!!
    private val pkg = PackageName.of("com.example.other")!!

    private val allEvents: List<SignalEvent> = listOf(
        SignalEvent.ServiceStart,
        SignalEvent.ServiceStop,
        SignalEvent.BootReceived,
        SignalEvent.PollOk(120),
        SignalEvent.PollFail(ErrorCode.NETWORK, 3000),
        SignalEvent.CallReceived(prefix),
        SignalEvent.ReportSent(ReportStage.RECEIVED, ReportResult.OK),
        SignalEvent.ReportSent(ReportStage.DISPLAYED, ReportResult.DROPPED),
        SignalEvent.DisplayAttached,
        SignalEvent.DisplayClosed,
        SignalEvent.TtsStart(prefix, 85),
        SignalEvent.TtsDone(prefix),
        SignalEvent.TtsError(prefix),
        SignalEvent.ScreenOn,
        SignalEvent.ScreenOff,
        SignalEvent.NetAvailable,
        SignalEvent.NetLost,
        SignalEvent.ForegroundPkgChanged(pkg),
        SignalEvent.InputSourceChanged(InputLevel.L1, InputKind.HDMI),
        SignalEvent.ClockSkew(-2500),
        SignalEvent.ConditionSet.of(3)!!,
        SignalEvent.ConditionCleared,
    )

    @Test
    fun everyEventKindRoundTripsAndNoKindIsMissingFromTheTable() {
        assertEquals("표에 없는 사건 종류가 있다", SignalKind.entries.toSet(), allEvents.map { it.kind }.toSet())
        for (e in allEvents) {
            val line = SignalCodec.encode(1_700_000_000_000L, e)
            assertTrue(line, line.length <= SignalCodec.MAX_LINE_CHARS)
            assertEquals(SignalRecord(1_700_000_000_000L, e), SignalCodec.decode(line))
        }
    }

    @Test
    fun wireFormatIsStable() {
        assertEquals("""{"t":5,"e":"poll_ok","ms":120}""", SignalCodec.encode(5, SignalEvent.PollOk(120)))
        assertEquals("""{"t":5,"e":"call_received","call":"a1b2c3d4"}""", SignalCodec.encode(5, SignalEvent.CallReceived(prefix)))
        assertEquals("""{"t":5,"e":"report_sent","stage":"DISPLAYED","res":"retry"}""", SignalCodec.encode(5, SignalEvent.ReportSent(ReportStage.DISPLAYED, ReportResult.RETRY)))
        assertEquals("""{"t":5,"e":"poll_fail","err":"bad_token","ms":9}""", SignalCodec.encode(5, SignalEvent.PollFail(ErrorCode.BAD_TOKEN, 9)))
        assertEquals("""{"t":5,"e":"screen_off"}""", SignalCodec.encode(5, SignalEvent.ScreenOff))
    }

    @Test
    fun numbersAreClamped() {
        assertEquals("""{"t":0,"e":"poll_ok","ms":0}""", SignalCodec.encode(-5, SignalEvent.PollOk(-1)))
        assertEquals("""{"t":1,"e":"poll_ok","ms":86400000}""", SignalCodec.encode(1, SignalEvent.PollOk(Long.MAX_VALUE)))
        assertEquals("""{"t":1,"e":"clock_skew","skew":-86400000}""", SignalCodec.encode(1, SignalEvent.ClockSkew(Long.MIN_VALUE)))
    }

    @Test
    fun decodeRejectsEverythingOutsideTheAllowList() {
        val bad = listOf(
            "", "{}", "not json", "[]",
            """{"t":1,"e":"poll_ok"}""", // 필드 모자람
            """{"t":1,"e":"poll_ok","ms":5,"name":"x"}""", // 키 하나 더
            """{"t":1,"e":"poll_ok","ms":5,"ms":6}""", // 중복 키
            """{"t":1,"e":"service_start","who":"별하율"}""",
            """{"t":1,"e":"service_start","who":"${Pseudo.NAME}"}""",
            """{"t":1,"e":"service_start","who":"abc"}""", // ASCII여도 키가 허용 밖
            """{"t":1,"e":"unknown_kind"}""",
            """{"t":1,"e":"call_received","call":"a1b2c3d"}""", // 7자
            """{"t":1,"e":"call_received","call":"a1b2c3d4e"}""", // 9자
            """{"t":1,"e":"call_received","call":"A1B2C3D4"}""", // 대문자
            """{"t":1,"e":"call_received","call":"ghijklmn"}""", // 16진수 아님
            """{"t":1,"e":"call_received","call":"${Pseudo.FULL_ID}"}""", // 전체 ID
            """{"t":1,"e":"poll_fail","err":"free text","ms":1}""",
            """{"t":1,"e":"poll_fail","err":"minsu","ms":1}""", // 열거형 밖
            """{"t":1,"e":"report_sent","stage":"SEEN","res":"ok"}""",
            """{"t":1,"e":"foreground_pkg_changed","pkg":"https://x.example/a"}""",
            """{"t":1,"e":"foreground_pkg_changed","pkg":"singleword"}""",
            """{"t":1,"e":"condition_set","cond":6}""",
            """{"t":1,"e":"condition_set","cond":0}""",
            """{"t":1,"e":"condition_set","cond":4294967297}""", // 정수로 줄이면 1이 되는 값
            """{"t":-1,"e":"service_start"}""",
            """{"t":"1","e":"service_start"}""",
            """{"t":1,"e":"poll_ok","ms":"5"}""",
            """{"t":1,"e":"poll_ok","ms":86400001}""",
            """{"t":1,"e":"service_start"}extra""",
            """{"t":1,"e":"service_start"""",
            "{\"t\":1,\"e\":\"service_start\"}\n{\"t\":2,\"e\":\"service_stop\"}",
            """{"t":1,"e":"poll_ok","ms":5,"x":{"a":1}}""",
            """{"t":1,"e":"service_start","k":"a,b"}""",
            """{"t":1,"e":"service_start","k":"a\"b"}""",
            "{\"t\":1,\"e\":\"service_start\"," + "\"k\":\"" + "a".repeat(300) + "\"}",
        )
        for (line in bad) assertNull("받아들이면 안 됨: $line", SignalCodec.decode(line))
    }

    @Test
    fun valueTypesOnlyBuildFromValidShapes() {
        assertNotNull(CallIdPrefix.of(Pseudo.FULL_ID))
        assertEquals("a1b2c3d4", CallIdPrefix.of(Pseudo.FULL_ID)!!.value)
        for (s in listOf("", "a1b2c3d4", Pseudo.FULL_ID.uppercase(), Pseudo.FULL_ID + "0", Pseudo.NAME, "g".repeat(32), Pseudo.NAME2.repeat(10))) {
            assertNull("호출 ID로 받으면 안 됨: $s", CallIdPrefix.of(s))
        }
        assertNull(CallIdPrefix.fromPrefix("a1b2c3d4e5"))
        assertNull(CallIdPrefix.fromPrefix(Pseudo.NAME))
        for (s in listOf("", "single", "com..x", "com.x y", Pseudo.URL, Pseudo.NAME, "com.별하율.app", "com.x/y", "com.x:8080", "a.b" + "c".repeat(100))) {
            assertNull("패키지 이름으로 받으면 안 됨: $s", PackageName.of(s))
        }
        assertNotNull(PackageName.of("com.android.chrome"))
        assertNull(SignalEvent.ConditionSet.of(0))
        assertNull(SignalEvent.ConditionSet.of(6))
        assertEquals(ErrorCode.OTHER, ErrorCode.fromServer("김철수 token=${Pseudo.TOKEN}"))
        assertEquals(ErrorCode.OTHER, ErrorCode.fromServer(null))
        assertEquals(ErrorCode.BUSY, ErrorCode.fromServer("busy"))
    }

    @Test
    fun noEventClassTakesAFreeFormString() {
        val classes = SignalEvent::class.java.classes.filter { SignalEvent::class.java.isAssignableFrom(it) && it != SignalEvent::class.java }
        assertTrue("사건 클래스를 찾지 못함", classes.size >= allEvents.size - 1)
        for (c in classes) {
            for (ctor in c.declaredConstructors) {
                for (p in ctor.parameterTypes) {
                    assertFalse("${c.simpleName}이 자유 문자열 인자를 받는다: ${p.name}", p == String::class.java || p == CharSequence::class.java || p == Any::class.java)
                }
            }
            for (f in c.declaredFields) {
                assertFalse("${c.simpleName}이 문자열 필드를 쥔다: ${f.name}", f.type == String::class.java || f.type == CharSequence::class.java)
            }
        }
        // 입구는 SignalEvent 하나만 받는다
        assertEquals(listOf(SignalEvent::class.java), SignalSink::class.java.declaredMethods.single().parameterTypes.toList())
    }
}
