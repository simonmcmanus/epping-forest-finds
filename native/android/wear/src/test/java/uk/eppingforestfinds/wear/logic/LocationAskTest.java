package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class LocationAskTest {
    @Test
    public void allowLocationIsOfferedOnlyWhereTheWatchCanStillAsk() {
        assertTrue(LocationAsk.canAsk(false, false));
        assertTrue(LocationAsk.canAsk(true, true));
        // Refused for good: the system would answer at once, with no dialog.
        assertFalse(LocationAsk.canAsk(true, false));
    }
}
