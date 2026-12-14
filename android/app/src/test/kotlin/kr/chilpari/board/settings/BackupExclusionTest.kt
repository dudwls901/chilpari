package kr.chilpari.board.settings

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 매니페스트와 백업 규칙 파일을 글자로 확인한다(백업 제외가 슬그머니 풀리지 않게). */
class BackupExclusionTest {
    private fun main(path: String): String {
        // Gradle 단위 시험의 작업 폴더는 app 모듈이다.
        val f = File("src/main/$path")
        assertTrue("${f.absolutePath} 없음", f.isFile)
        return f.readText()
    }

    private val domains = listOf("root", "file", "database", "sharedpref", "external")

    @Test fun manifestDisablesBackupAndPointsToRules() {
        val m = main("AndroidManifest.xml")
        assertTrue(m.contains("""android:allowBackup="false""""))
        assertTrue(m.contains("""android:dataExtractionRules="@xml/data_extraction_rules""""))
        assertTrue(m.contains("""android:fullBackupContent="@xml/backup_rules""""))
    }

    private fun assertExcludesAll(section: String) {
        for (d in domains) {
            assertTrue("$d 제외 없음", section.contains("""<exclude domain="$d" />"""))
        }
        assertTrue("include가 있으면 안 된다", !section.contains("<include"))
    }

    @Test fun dataExtractionRulesExcludeEverythingForCloudAndTransfer() {
        val x = main("res/xml/data_extraction_rules.xml")
        val cloud = x.substringAfter("<cloud-backup>").substringBefore("</cloud-backup>")
        val transfer = x.substringAfter("<device-transfer>").substringBefore("</device-transfer>")
        assertExcludesAll(cloud)
        assertExcludesAll(transfer)
        assertEquals(1, Regex("<cloud-backup>").findAll(x).count())
    }

    @Test fun fullBackupRulesExcludeEverything() {
        assertExcludesAll(main("res/xml/backup_rules.xml"))
    }
}
