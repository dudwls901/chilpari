package kr.chilpari.board.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 업데이트 뒤 확인 문구·`새 버전` 표시의 규칙(PostUpdate.kt). 거짓 안내가 없는지가 핵심이다. */
class PostUpdateTest {
    private val now = 1_800_000_000_000L
    private val min = 60_000L

    /** 표: 지난 기록·지금 판·패키지 업데이트 시각 → 문구를 남기는가. */
    @Test
    fun syncDetectsOnlyRealVersionIncrease() {
        data class Case(val name: String, val last: Int?, val current: Int, val pkgUpdatedAgo: Long?, val announce: Boolean)
        for (c in listOf(
            Case("판이 올라감", 4, 5, null, true),
            Case("판이 올라감(패키지 시각 있음)", 4, 5, 1 * min, true),
            Case("두 단계 올라감", 3, 5, null, true),
            Case("같은 판(재설치 포함)", 5, 5, 1 * min, false),
            Case("같은 판, 그냥 다시 켬", 5, 5, null, false),
            Case("되돌림(낮은 판)", 6, 5, 1 * min, false),
            Case("기록 전 판에서 방금 업데이트", null, 5, 1 * min, true),
            Case("기록 전 판에서 업데이트, 경계(10분)", null, 5, PostUpdateRules.REPLACED_FRESH_MS, true),
            Case("기록 전 판에서 오래전 업데이트", null, 5, PostUpdateRules.REPLACED_FRESH_MS + 1, false),
            Case("새로 설치(업데이트 시각 없음)", null, 5, null, false),
            Case("패키지 시각이 미래(시계 이상)", null, 5, -5 * min, false),
        )) {
            val pkg = c.pkgUpdatedAgo?.let { now - it }
            val r = PostUpdateRules.sync(AppVersionRecord(lastSeenCode = c.last), c.current, "0.2.3", now, pkg)
            assertEquals(c.name, c.current, r.lastSeenCode)
            assertEquals(c.name, c.announce, r.pendingName != null)
            assertEquals(c.name, if (c.announce) UpdateAnnouncement("0.2.3") else null, PostUpdateRules.pending(r, now))
        }
    }

    @Test
    fun syncIsIdempotentAndKeepsEarlierPending() {
        val first = PostUpdateRules.sync(AppVersionRecord(4), 5, "0.2.3", now, null)
        // 수신기·서비스·화면이 차례로 불러도 같다(두 번째부터는 같은 판이라 새 문구를 만들지 않고, 남은 문구는 그대로)
        val again = PostUpdateRules.sync(first, 5, "0.2.3", now + min, now - min)
        assertEquals(first, again)
        assertEquals(UpdateAnnouncement("0.2.3"), PostUpdateRules.pending(again, now + min))
    }

    @Test
    fun shownAnnouncementNeverReturns() {
        val r = PostUpdateRules.sync(AppVersionRecord(4), 5, "0.2.3", now, null)
        val shown = PostUpdateRules.cleared(r)
        assertNull(PostUpdateRules.pending(shown, now))
        assertNull(PostUpdateRules.pending(PostUpdateRules.sync(shown, 5, "0.2.3", now + min, now), now + min))
        assertEquals(5, shown.lastSeenCode)
    }

    /** 표: 남은 문구의 나이 → 보이는가. */
    @Test
    fun pendingExpires() {
        val r = AppVersionRecord(5, "0.2.3", now)
        for ((at, expect) in listOf(
            now to true,
            now + PostUpdateRules.PENDING_TTL_MS to true,
            now + PostUpdateRules.PENDING_TTL_MS + 1 to false,
            now - 1 to false, // 시계가 뒤로 갔다
        )) {
            assertEquals("at=$at", expect, PostUpdateRules.pending(r, at) != null)
        }
    }

    /** 표: 문구 유무·호출 화면 → 할 일. 호출 중에는 소리도 문구도 없다. */
    @Test
    fun actionTable() {
        val a = UpdateAnnouncement("0.2.3")
        assertEquals(AnnounceAction.SHOW_WITH_CHIME, PostUpdateRules.action(a, callVisible = false))
        assertEquals(AnnounceAction.WAIT, PostUpdateRules.action(a, callVisible = true))
        assertEquals(AnnounceAction.NONE, PostUpdateRules.action(null, callVisible = false))
        assertEquals(AnnounceAction.NONE, PostUpdateRules.action(null, callVisible = true))
    }

    /** 표: 이 앱이 설치했나·연결 설정·문구 → 칠판 화면을 다시 띄우는가. */
    @Test
    fun relaunchTable() {
        val a = UpdateAnnouncement("0.2.3")
        for (self in listOf(true, false)) for (configured in listOf(true, false)) for (ann in listOf(a, null)) {
            val expect = self && configured && ann != null
            assertEquals("self=$self configured=$configured ann=$ann", expect, PostUpdateRules.shouldRelaunch(self, configured, ann))
        }
    }

    @Test
    fun recordRoundTripAndBrokenInput() {
        val r = AppVersionRecord(5, "0.2.3", now)
        assertEquals(r, AppVersionRecord.decode(r.encode()))
        assertEquals(AppVersionRecord(5), AppVersionRecord.decode(AppVersionRecord(5).encode()))
        for (bad in listOf(null, "", "{", "[]", "not json")) assertEquals("$bad", AppVersionRecord(), AppVersionRecord.decode(bad))
        // 모양이 틀린 이름·짝이 없는 시각은 버린다(문구를 지어내지 않는다)
        assertEquals(AppVersionRecord(5), AppVersionRecord.decode("""{"lastSeenCode":5,"pendingName":"<b>","pendingAt":$now}"""))
        assertEquals(AppVersionRecord(5), AppVersionRecord.decode("""{"lastSeenCode":5,"pendingName":"0.2.3"}"""))
        assertEquals(AppVersionRecord(null), AppVersionRecord.decode("""{"lastSeenCode":-1}"""))
        // 기록에는 버전 값과 시각뿐이다
        assertEquals(setOf("lastSeenCode", "pendingName", "pendingAt"), org.json.JSONObject(r.encode()).keys().asSequence().toSet())
    }

    /** 표: 조용한 확인 기록 → 바닥 줄 `새 버전` 표시(설정 화면의 업데이트 카드 자리도 같다). */
    @Test
    fun badgeTable() {
        val sha = "ab".repeat(32)
        fun memo(code: Int?) = UpdateMemo(now, code?.let { ReleaseInfo(it, "0.2.$it", sha, "chilpari-board.apk") })
        assertFalse(UpdateBadge.show(4, null))
        assertFalse(UpdateBadge.show(4, memo(null)))
        assertFalse(UpdateBadge.show(4, memo(3)))
        assertFalse(UpdateBadge.show(4, memo(4)))
        assertTrue(UpdateBadge.show(4, memo(5)))
        // 업데이트한 뒤에는 같은 기록이어도 표시가 사라진다
        assertFalse(UpdateBadge.show(5, memo(5)))
    }
}
