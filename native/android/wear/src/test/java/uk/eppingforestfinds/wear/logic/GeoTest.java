package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class GeoTest {
    @Test
    public void distancesReadAsTheAppWritesThem() {
        assertEquals("40m", Geo.format(40.2));
        assertEquals("999m", Geo.format(999.4));
        assertEquals("1km", Geo.format(1000));
        assertEquals("1.2km", Geo.format(1234));
        assertEquals("12km", Geo.format(12_345));
    }

    @Test
    public void theArrowTurnsTheShortWayRound() {
        assertEquals(370, Geo.unwrapped(10, 350), 1e-9);
        assertEquals(-10, Geo.unwrapped(350, 10), 1e-9);
        assertEquals(0, Geo.bearing(Samples.lat(0), Samples.LON, Samples.lat(100), Samples.LON), 1e-6);
    }

    @Test
    public void theArrowIsDescribedForAScreenReader() {
        assertEquals("Ahead", Words.direction(0));
        assertEquals("Ahead and right", Words.direction(45));
        assertEquals("Left", Words.direction(-90));
    }
}
