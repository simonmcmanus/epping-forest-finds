package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** The same rules as ForestTrend in ForestGlance.swift. */
public class TrendTest {
    @Test
    public void saysWarmerOrColderPastTenMetresWhileMoving() {
        Trend trend = new Trend();
        assertNull(trend.feed("a", 100, 1));
        assertNull(trend.feed("a", 95, 1));
        assertEquals(Trend.Word.WARMER, trend.feed("a", 89, 1));
        assertEquals(Trend.Word.WARMER, trend.feed("a", 92, 1));
        assertEquals(Trend.Word.COLDER, trend.feed("a", 100, 1));
        assertNull(trend.feed("a", 130, 0.4));
        assertNull(trend.feed("b", 10, 1));
    }
}
