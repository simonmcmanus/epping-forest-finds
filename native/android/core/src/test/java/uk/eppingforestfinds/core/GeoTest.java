package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class GeoTest {
    @Test
    public void measuresDistanceAsTheAppDoes() {
        // One degree of latitude on a 6,371 km sphere.
        assertEquals(111_194.9, Geo.metres(51, 0, 52, 0), 0.1);
        assertEquals(0, Geo.metres(51.66, 0.04, 51.66, 0.04), 0);
    }

    @Test
    public void pointsTheWayClockwiseFromNorth() {
        assertEquals(0, Geo.bearing(51, 0, 52, 0), 0.001);
        assertEquals(90, Geo.bearing(0, 0, 0, 1), 0.001);
        assertEquals(180, Geo.bearing(52, 0, 51, 0), 0.001);
        assertEquals(270, Geo.bearing(0, 1, 0, 0), 0.001);
    }
}
