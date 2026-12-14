package kr.chilpari.board.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BatteryOptimizationGuideTest {
    @Test
    fun alreadyExemptOpensNothing() {
        val tried = mutableListOf<BatteryTarget>()
        assertNull(BatteryOptimizationGuide.open(true) { tried.add(it); true })
        assertEquals(emptyList<BatteryTarget>(), tried)
    }

    @Test
    fun opensTheDirectRequestFirst() {
        val tried = mutableListOf<BatteryTarget>()
        assertEquals(BatteryTarget.REQUEST_EXEMPTION, BatteryOptimizationGuide.open(false) { tried.add(it); true })
        assertEquals(listOf(BatteryTarget.REQUEST_EXEMPTION), tried)
    }

    @Test
    fun fallsBackWhenAScreenDoesNotExistOnTheDevice() {
        val tried = mutableListOf<BatteryTarget>()
        val opened = BatteryOptimizationGuide.open(false) { tried.add(it); it == BatteryTarget.APP_DETAILS }
        assertEquals(BatteryTarget.APP_DETAILS, opened)
        assertEquals(listOf(BatteryTarget.REQUEST_EXEMPTION, BatteryTarget.OPTIMIZATION_LIST, BatteryTarget.APP_DETAILS), tried)
    }

    @Test
    fun nullWhenNothingOpens() {
        assertNull(BatteryOptimizationGuide.open(false) { false })
    }
}
