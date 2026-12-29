package kr.chilpari.board.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Android 버전 분기는 한 클래스에 있고, 이 표가 그 전부다(spec-poc2 3-7). */
class PlatformPolicyTest {
    private data class Row(
        val sdk: Int,
        val notificationWhenDenied: NotificationPermissionAction,
        val type: ForegroundType,
        val wifi: WifiLockKind,
        val canShowWhenDenied: Boolean,
    )

    private val rows = listOf(
        Row(30, NotificationPermissionAction.NOT_NEEDED, ForegroundType.NONE, WifiLockKind.HIGH_PERF, true),
        Row(31, NotificationPermissionAction.NOT_NEEDED, ForegroundType.NONE, WifiLockKind.HIGH_PERF, true),
        Row(32, NotificationPermissionAction.NOT_NEEDED, ForegroundType.NONE, WifiLockKind.HIGH_PERF, true),
        Row(33, NotificationPermissionAction.REQUEST, ForegroundType.NONE, WifiLockKind.LOW_LATENCY, false),
        Row(34, NotificationPermissionAction.REQUEST, ForegroundType.SPECIAL_USE, WifiLockKind.LOW_LATENCY, false),
        Row(35, NotificationPermissionAction.REQUEST, ForegroundType.SPECIAL_USE, WifiLockKind.LOW_LATENCY, false),
    )

    @Test
    fun branchTableByApiLevel() {
        for (r in rows) {
            val p = PlatformPolicy(r.sdk)
            assertEquals("sdk ${r.sdk} 권한 거부", r.notificationWhenDenied, p.notificationPermissionAction(false))
            assertEquals("sdk ${r.sdk} 서비스 유형", r.type, p.foregroundType())
            assertEquals("sdk ${r.sdk} 와이파이락", r.wifi, p.wifiLockKind())
            assertEquals("sdk ${r.sdk} 알림 표시 가능", r.canShowWhenDenied, p.notificationCanBeShown(false))
        }
    }

    @Test
    fun grantedNotificationNeverRequestsAgain() {
        assertEquals(NotificationPermissionAction.NOT_NEEDED, PlatformPolicy(30).notificationPermissionAction(true))
        assertEquals(NotificationPermissionAction.ALREADY_GRANTED, PlatformPolicy(33).notificationPermissionAction(true))
        assertEquals(NotificationPermissionAction.ALREADY_GRANTED, PlatformPolicy(35).notificationPermissionAction(true))
        for (r in rows) assertTrue(PlatformPolicy(r.sdk).notificationCanBeShown(true))
    }

    @Test
    fun requestOnlyWhenRuntimePermissionExistsAndIsMissing() {
        assertFalse(rows.filter { it.sdk < 33 }.any { PlatformPolicy(it.sdk).notificationPermissionAction(false) == NotificationPermissionAction.REQUEST })
        assertTrue(rows.filter { it.sdk >= 33 }.all { PlatformPolicy(it.sdk).notificationPermissionAction(false) == NotificationPermissionAction.REQUEST })
    }

    @Test
    fun exactAlarmPermissionIsCheckedFromAndroid12() {
        assertFalse(PlatformPolicy(30).exactAlarmNeedsCheck())
        assertTrue(PlatformPolicy(31).exactAlarmNeedsCheck())
        assertTrue(PlatformPolicy(33).exactAlarmNeedsCheck())
    }

    @Test
    fun versionBranchingExistsInOnePlaceOnly() {
        // 서비스·화면 코드에 SDK_INT 비교를 흩어 두지 않는다(접착 코드는 PlatformPolicy를 거친다).
        val root = java.io.File("src/main/kotlin")
        assertTrue(root.isDirectory)
        val hits = root.walkTopDown().filter { it.isFile && it.extension == "kt" }
            .filter { f -> f.readText().lines().any { Regex("""SDK_INT\s*(>=|<=|==|<|>)""").containsMatchIn(it) } }
            .map { it.name }.toList()
        assertEquals(hits.toString(), emptyList<String>(), hits)
    }
}
