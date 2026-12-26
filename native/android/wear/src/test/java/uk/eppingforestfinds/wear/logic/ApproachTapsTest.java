package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static uk.eppingforestfinds.wear.logic.Samples.LON;
import static uk.eppingforestfinds.wear.logic.Samples.NOW;

import org.junit.Test;

public class ApproachTapsTest {
    private final ApproachTaps taps = new ApproachTaps();

    private ApproachTaps.Tap tap(double metres, long second, double speed) {
        long now = NOW + second * 1000;
        return taps.tap("w#0", metres, new Fix(Samples.lat(metres), LON, 8, now, speed), now);
    }

    @Test
    public void slowTicksThenQuickerOnesAndOneColder() {
        assertNull(tap(150, 0, 1));
        assertEquals(ApproachTaps.Tap.CLOSER, tap(90, 1, 1));
        assertNull(tap(85, 3, 1));
        assertEquals(ApproachTaps.Tap.CLOSER, tap(80, 6, 1));
        assertEquals(ApproachTaps.Tap.CLOSER, tap(30, 9, 1));
        assertEquals(ApproachTaps.Tap.CLOSER, tap(25, 11, 1));
        assertEquals(ApproachTaps.Tap.COLDER, tap(36, 12, 1));
        assertNull(tap(40, 20, 1));
        assertEquals(ApproachTaps.Tap.CLOSER, tap(36, 21, 1));
    }

    @Test
    public void nothingWhileStandingStill() {
        assertNull(tap(50, 0, 0));
    }

    @Test
    public void nothingWhereTheCheckInTakesOver() {
        assertNull(tap(8, 0, 1));
    }
}
