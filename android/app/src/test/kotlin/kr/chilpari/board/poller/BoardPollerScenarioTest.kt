package kr.chilpari.board.poller

import kr.chilpari.board.net.ApiResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

/** 시나리오 한 행. 모든 행이 끝나면 [Rig.checkInvariants]가 'DISPLAYED 보고 ⇒ 직전에 화면 확인' 등을 검사한다. */
class Row(val name: String, val body: Rig.() -> Unit) {
    var make: () -> Rig = { Rig() }

    fun rig(make: () -> Rig): Row = also { it.make = make }

    override fun toString(): String = name
}

@RunWith(Parameterized::class)
class BoardPollerScenarioTest(private val row: Row) {
    @Test
    fun scenario() {
        val rig = row.make()
        row.body(rig)
        rig.checkInvariants()
    }

    companion object {
        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun rows(): List<Array<Any>> = ROWS.map { arrayOf<Any>(it) }

        private fun Rig.stages(id: String) = attempts(id = id).map { it.stage to it.ok }

        private val ROWS = listOf(
            Row("정상 흐름: 받기 -> RECEIVED 한 번 -> 화면 건네기 -> 확인된 DISPLAYED 한 번") {
                val c = server.addCall()
                run(1_000)
                val ids = takeCalls()
                assertEquals(listOf(c.id), ids)
                assertEquals(1, successes("RECEIVED", c.id))
                assertTrue(attempts("DISPLAYED").isEmpty()) // 화면이 그리기 전에는 없다
                show(c.id)
                run(1_000)
                assertEquals(listOf("RECEIVED" to true, "DISPLAYED" to true), stages(c.id))
                assertEquals("UNKNOWN", attempts("DISPLAYED").single().displayState)
            },
            Row("같은 호출이 두 폴링에 겹쳐 와도 RECEIVED 한 번, 화면에도 한 번") {
                server.ignoreCursor = true
                val c = server.addCall()
                run(10_000) // 폴링 4번 이상, 매번 같은 호출이 온다
                assertTrue(server.pollStarts.size >= 3)
                assertEquals(listOf(c.id), takeCalls())
                assertEquals(1, attempts("RECEIVED", c.id).size)
            },
            Row("만료 호출은 보고도 화면 건네기도 없다(서버 시계 기준)") {
                server.serveExpired = true
                val c = server.addCall(expiresInMs = -1_000)
                run(10_000)
                assertTrue(takeCalls().isEmpty())
                assertTrue(attempts(id = c.id).isEmpty())
                assertEquals(ConfirmResult.NOT_DELIVERED, claim(c.id))
                assertEquals(ConfirmResult.NOT_DELIVERED, confirm(c.id))
            },
            Row("서버가 기기보다 1분 앞서 있으면 기기 시계로는 살아 있어도 서버 기준 만료 호출은 받지 않는다") {
                server.serveExpired = true
                server.addCall(expiresInMs = -10_000) // 서버 기준 만료. 기기 시계로는 50초 남아 보인다
                server.addCall(expiresInMs = 120_000) // 서버 기준 살아 있음
                run(1_000)
                assertEquals(1, takeCalls().size)
                assertEquals(1, attempts("RECEIVED").size)
            }.rig { Rig(skewMs = 60_000) },
            Row("확인 없는 DISPLAYED 시도 거부: 주장만, 확인만, 건네지 않은 호출") {
                val c = server.addCall()
                run(1_000)
                assertEquals(ConfirmResult.NOT_DELIVERED, claim(c.id)) // 아직 화면이 가져가지 않았다
                takeCalls()
                assertEquals(ConfirmResult.NOT_CLAIMED, confirm(c.id)) // 화면이 그렸다고 하지 않았는데 호스트만 확인
                assertEquals(ConfirmResult.ACCEPTED, claim(c.id))
                run(10_000) // 호스트의 확인이 오지 않으면(권한 없음·창 안 붙음) 아무것도 나가지 않는다
                assertTrue(attempts("DISPLAYED").isEmpty())
                assertEquals(ConfirmResult.NOT_DELIVERED, confirm("0".repeat(32)))
            },
            Row("확인된 DISPLAYED는 한 번만: 주장·확인을 되풀이해도 다시 만들지 않는다") {
                val c = server.addCall()
                run(1_000)
                takeCalls()
                show(c.id)
                run(1_000)
                assertEquals(ConfirmResult.ALREADY_REPORTED, confirm(c.id))
                claim(c.id)
                assertEquals(ConfirmResult.ALREADY_REPORTED, confirm(c.id))
                run(20_000)
                assertEquals(1, attempts("DISPLAYED", c.id).size)
                assertEquals(1, listener.work)
            },
            Row("화면이 띄운 순번을 저장해도(saveShownSeq) 호스트 확인이 없으면 DISPLAYED는 없다") {
                val c = server.addCall()
                run(1_000)
                takeCalls()
                claim(c.id)
                poller.saveShownSeq(1)
                run(20_000)
                assertTrue(attempts("DISPLAYED").isEmpty())
                assertEquals(1, attempts("RECEIVED", c.id).size)
            },
            Row("자동 닫힘·터치 닫힘 뒤에는 어떤 보고도 더 나가지 않는다") {
                val c = server.addCall()
                run(1_000)
                takeCalls()
                show(c.id)
                run(1_000)
                val before = server.reportAttempts.size
                run(60_000) // 20초 자동 닫힘과 그 뒤. 화면은 서버에 아무것도 알리지 않는다
                assertEquals(before, server.reportAttempts.size)
                assertEquals(2, before)
            },
            Row("RECEIVED 재시도: 네트워크 실패 두 번 -> 2초, 4초 뒤 세 번째 성공, 그 뒤로는 다시 안 보냄") {
                val c = server.addCall()
                server.reportScript = { _, _, n -> if (n < 3) ApiResult.network() else null }
                run(30_000)
                val a = attempts("RECEIVED", c.id)
                assertEquals(listOf(false, false, true), a.map { it.ok })
                assertEquals(listOf(2_000L, 4_000L), listOf(a[1].at - a[0].at, a[2].at - a[1].at))
            },
            Row("보고 포기: 네트워크가 계속 안 되면 3번에서 멈추고 다시 만들지 않는다") {
                val c = server.addCall()
                server.reportScript = { _, _, _ -> ApiResult.network() }
                run(60_000)
                assertEquals(3, attempts("RECEIVED", c.id).size)
                assertEquals(0, status0()) // 대기 중인 보고가 남지 않았다
            },
            Row("서버가 거부한 보고(expired)는 다시 보내지 않는다") {
                val c = server.addCall()
                server.reportScript = { _, _, _ -> FakeServer.error("expired") }
                run(30_000)
                assertEquals(1, attempts("RECEIVED", c.id).size)
            },
            Row("busy는 다시 보내고 성공하면 끝") {
                val c = server.addCall()
                server.reportScript = { _, _, n -> if (n == 1) FakeServer.error("busy") else null }
                run(30_000)
                assertEquals(listOf(false, true), attempts("RECEIVED", c.id).map { it.ok })
            },
            Row("RECEIVED가 재시도 중이면 DISPLAYED는 그 뒤에 나간다(순서 유지)") {
                val c = server.addCall()
                server.reportScript = { _, stage, n -> if (stage == "RECEIVED" && n == 1) ApiResult.network() else null }
                run(1_000)
                takeCalls()
                show(c.id)
                run(30_000)
                assertEquals(listOf("RECEIVED" to false, "RECEIVED" to true, "DISPLAYED" to true), stages(c.id))
            },
            Row("RECEIVED를 포기해도 확인된 DISPLAYED는 한 번 시도한다") {
                val c = server.addCall()
                server.reportScript = { _, stage, _ -> if (stage == "RECEIVED") FakeServer.error("not_found") else null }
                run(1_000)
                takeCalls()
                show(c.id)
                run(30_000)
                assertEquals(1, attempts("RECEIVED", c.id).size)
                assertEquals(1, attempts("DISPLAYED", c.id).size)
            },
            Row("재시작 이어받기: 저장된 순번(5) 이후부터 받고 이미 띄운 호출은 다시 건네지 않는다") {
                server.ignoreCursor = true // 서버가 옛 호출까지 다시 보내도
                repeat(7) { server.addCall() }
                run(4_000)
                assertEquals(5L, server.pollCursors.first())
                val ids = takeCalls()
                assertEquals(2, ids.size)
                assertEquals(setOf(6L, 7L), handedCalls.map { it.getLong("seq") }.toSet())
                assertEquals(2, attempts("RECEIVED").size)
            }.rig { Rig(shownSeq = 5) },
            Row("화면이 다시 로드되면 아직 띄우지 않은 호출을 다시 건네고, 띄운 것은 건네지 않는다") {
                val a = server.addCall()
                val b = server.addCall()
                run(1_000)
                assertEquals(listOf(a.id, b.id), takeCalls())
                poller.onPageReady(0) // 화면이 새로 떴다
                assertEquals(listOf(a.id, b.id), takeCalls())
                show(a.id)
                poller.saveShownSeq(1)
                assertEquals(listOf(1L), storage.saves)
                poller.onPageReady(1)
                assertEquals(listOf(b.id), takeCalls())
                run(30_000)
                assertTrue(takeCalls().isEmpty()) // 서버가 같은 호출을 다시 줘도 화면에 두 번 건네지 않는다
                assertEquals(1, attempts("RECEIVED", a.id).size) // 다시 건네도 다시 보고하지 않는다
                assertEquals(1, attempts("RECEIVED", b.id).size)
            },
            Row("화면이 다시 로드되기 전 '그렸다' 주장은 새 화면이 받기 전까지 무효") {
                val c = server.addCall()
                run(1_000)
                takeCalls()
                claim(c.id)
                poller.onPageReady(0)
                assertEquals(ConfirmResult.NOT_DELIVERED, confirm(c.id)) // 옛 화면의 주장으로 보고가 나가지 않는다
                run(10_000)
                assertTrue(attempts("DISPLAYED").isEmpty())
            },
            Row("시트 비움(저장된 순번이 서버보다 큼): 커서를 0으로 되돌리고 새 호출을 받는다") {
                repeat(3) { server.addCall() }
                run(1_000)
                val old = takeCalls()
                old.forEach { show(it) }
                poller.saveShownSeq(3)
                server.clearSheet()
                val fresh = server.addCall() // 순번 1부터 다시
                run(10_000)
                assertTrue(server.pollCursors.drop(1).contains(0L))
                assertEquals(listOf(fresh.id), takeCalls())
                assertEquals(1, attempts("RECEIVED", fresh.id).size)
                assertEquals(0L, storage.shown)
            },
            Row("시트 비움(메모리 커서가 서버보다 앞): 저장된 순번이 없어도 커서를 0으로") {
                repeat(3) { server.addCall() }
                run(1_000)
                takeCalls()
                server.clearSheet()
                val fresh = server.addCall()
                run(10_000)
                assertEquals(listOf(fresh.id), takeCalls())
            },
            Row("화면이 resetCursor를 부르면 커서와 순번이 0으로") {
                server.addCall()
                run(1_000)
                takeCalls()
                poller.saveShownSeq(1)
                poller.resetCursor()
                assertEquals(0L, poller.status().cursor)
                assertEquals(0L, poller.status().shownSeq)
                assertEquals(0L, storage.shown)
            },
            Row("bad_token: 폴링을 멈추고 재입력을 알리며 다시 시도하지 않는다. 새 연결 뒤 resume으로 다시 시작") {
                server.validToken = false
                run(120_000)
                assertEquals(1, server.pollStarts.size)
                assertEquals(1, listener.reconnects)
                assertEquals(PollerState.NEEDS_RECONNECT, poller.status().state)
                assertEquals(BoardPoller.STOPPED, poller.runDue())
                val ev = take().single()
                assertFalse(ev.ok)
                assertEquals("bad_token", ev.error)
                server.validToken = true
                poller.resume()
                server.addCall()
                run(2_000)
                assertEquals(1, takeCalls().size)
            },
            Row("보고가 bad_token이면 같은 보고를 다시 보내지 않고 멈춘다") {
                val c = server.addCall()
                server.reportScript = { _, _, _ -> FakeServer.error("bad_token") }
                run(60_000)
                assertEquals(1, attempts("RECEIVED", c.id).size)
                assertEquals(1, listener.reconnects)
                assertEquals(PollerState.NEEDS_RECONNECT, poller.status().state)
            },
            Row("응답 지연: 요청이 겹치지 않고 응답이 온 뒤에 다음을 보낸다") {
                server.pollLatencyMs = 5_000
                server.reportLatencyMs = 1_500
                server.addCall()
                run(40_000)
                assertTrue(server.pollStarts.size in 3..9)
                assertTrue(server.pollStarts.indices.all { it == 0 || server.pollStarts[it] >= server.pollEnds[it - 1] })
            },
            Row("간격: 빠른 응답이면 3초 간격, 연속 실패에만 3·6·12·24·24초로 늘고 성공하면 3초로 돌아온다") {
                repeat(5) { server.pollScript.add(ApiResult.network()) }
                run(75_000)
                val gaps = server.pollStarts.zipWithNext { a, b -> b - a }
                assertEquals(listOf(3_000L, 6_000L, 12_000L, 24_000L, 24_000L, 3_000L), gaps.take(6))
            },
            Row("단발 실패로는 간격을 늘리지 않는다") {
                server.pollScript.add(FakeServer.error("busy"))
                run(15_000)
                val gaps = server.pollStarts.zipWithNext { a, b -> b - a }
                assertTrue(gaps.all { it == 3_000L })
            },
            Row("실패 응답도 poll 사건으로 화면에 알린다(network)") {
                server.pollScript.add(ApiResult.network())
                run(1)
                val ev = take().single()
                assertFalse(ev.ok)
                assertEquals("network", ev.error)
            },
            Row("poll 상태는 최신만 남기고 호출이 든 사건은 떨어뜨리지 않는다") {
                run(20_000) // 화면이 안 가져가는 동안 호출 없는 poll 상태가 쌓인다
                assertEquals(1, poller.status().pendingEvents)
                val c1 = server.addCall()
                run(3_000)
                val c2 = server.addCall()
                run(10_000)
                run(10_000)
                assertEquals(listOf(c1.id, c2.id), takeCalls())
            },
            Row("겹쳐 불러도 폴링은 한 번에 하나(다른 스레드가 runDue를 부른 경우)") {
                var inner = -2L
                server.onPoll = { if (inner == -2L) inner = poller.runDue() }
                run(1_000)
                assertTrue(inner >= 0) // 안쪽 호출은 아무것도 하지 않고 대기값을 돌려줬다
                assertEquals(1, server.maxInFlight)
            },
            Row("다른 반의 호출은 서버가 거르고, 보고도 건네기도 없다") {
                server.addCall(klass = 9)
                run(5_000)
                assertTrue(takeCalls().isEmpty())
                assertTrue(server.reportAttempts.isEmpty())
            },
        )

        private fun Rig.status0() = poller.status().pendingReports
    }
}
