package kr.chilpari.board.service

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 매니페스트를 글자로 확인한다(서비스 유형·노출·권한이 슬그머니 바뀌지 않게). */
class ManifestTest {
    private fun read(path: String): String {
        val f = File("src/$path")
        assertTrue("${f.absolutePath} 없음", f.isFile)
        return f.readText()
    }

    private val main get() = read("main/AndroidManifest.xml")

    private fun serviceBlock(manifest: String, name: String): String {
        val start = manifest.indexOf("""android:name="$name"""")
        assertTrue("$name 선언 없음", start >= 0)
        val open = manifest.lastIndexOf("<service", start)
        val end = manifest.indexOf("</service>", start).let { if (it < 0) manifest.indexOf("/>", start) else it }
        return manifest.substring(open, end)
    }

    @Test
    fun boardServiceIsSpecialUseAndNotExported() {
        val s = serviceBlock(main, ".BoardService")
        assertTrue(s.contains("""android:exported="false""""))
        assertTrue(s.contains("""android:foregroundServiceType="specialUse""""))
        assertTrue(s.contains("android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"))
        assertFalse(s.contains("dataSync"))
        assertFalse("서비스에 intent-filter를 두지 않는다", s.contains("intent-filter"))
    }

    @Test
    fun noDataSyncAnywhereInMain() {
        assertFalse(main.contains("dataSync"))
        assertFalse(main.contains("DATA_SYNC"))
    }

    @Test
    fun declaresOnlyTheRequiredPermissions() {
        val perms = Regex("""<uses-permission android:name="([^"]+)"""").findAll(main).map { it.groupValues[1] }.toSet()
        assertEquals(
            setOf(
                "android.permission.INTERNET",
                "android.permission.FOREGROUND_SERVICE",
                "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
                "android.permission.POST_NOTIFICATIONS",
                "android.permission.WAKE_LOCK",
                "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
                "android.permission.RECEIVE_BOOT_COMPLETED",
                "android.permission.ACCESS_NETWORK_STATE", // 신호 기록기(#71)
                "android.permission.PACKAGE_USAGE_STATS", // 신호 기록기(#71): 없으면 앞 앱 사건만 빠진다
            ),
            perms,
        )
    }

    @Test
    fun onlyTheDebugManifestExposesTheServiceToAdb() {
        val debug = read("debug/AndroidManifest.xml")
        val s = serviceBlock(debug, "kr.chilpari.board.BoardService")
        assertTrue(s.contains("""android:exported="true""""))
        assertTrue(serviceBlock(main, ".BoardService").contains("""android:exported="false""""))
    }

    @Test
    fun launcherActivityIsTheOnlyExportedComponentInMain() {
        val exported = Regex("""android:exported="true"""").findAll(main).count()
        assertEquals(1, exported)
    }

    private fun receiverBlock(manifest: String, name: String): String {
        val start = manifest.indexOf("""android:name="$name"""")
        assertTrue("$name 선언 없음", start >= 0)
        val open = manifest.lastIndexOf("<receiver", start)
        return manifest.substring(open, manifest.indexOf("</receiver>", start))
    }

    @Test
    fun bootReceiverIsPrivateAndOnlyHearsBootAndReplace() {
        val r = receiverBlock(main, ".boot.BootReceiver")
        assertTrue(r.contains("""android:exported="false""""))
        assertFalse("직접 부팅(잠금 저장소)에서는 깨우지 않는다", r.contains("directBootAware"))
        assertFalse(r.contains("LOCKED_BOOT_COMPLETED"))
        val actions = Regex("""<action android:name="([^"]+)"""").findAll(r).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("android.intent.action.BOOT_COMPLETED", "android.intent.action.MY_PACKAGE_REPLACED"), actions)
        assertEquals(1, Regex("<receiver").findAll(main).count())
    }
}
