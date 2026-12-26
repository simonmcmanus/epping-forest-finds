package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static uk.eppingforestfinds.wear.logic.Samples.NOW;
import static uk.eppingforestfinds.wear.logic.Samples.at;

import org.junit.Test;

public class DestinationGuideTest {
    @Test
    public void thePhonesDestinationIsReadAndNoneOnceCleared() {
        Destination read = Destination.parse("{\"name\":\"The Owl\",\"latitude\":51.65,\"longitude\":0.05,\"icon\":\"beer\",\"at\":1000}");
        assertEquals("The Owl", read.name);
        assertEquals(1000, read.at);
        assertNull(Destination.parse(""));
        assertNull(Destination.parse("{"));
        assertNull(Destination.parse("{\"name\":\"x\"}"));
    }

    @Test
    public void itLastsThreeHours() {
        Destination place = Samples.destination(0, 1000);
        assertTrue(place.isCurrent(1000 + Destination.LIFETIME_MS - 1));
        assertTrue(!place.isCurrent(1000 + Destination.LIFETIME_MS));
    }

    @Test
    public void arrivingTapsOncePerPick() {
        DestinationGuide guide = new DestinationGuide();
        Destination first = Samples.destination(0, 1);
        assertTrue(guide.look(first, at(2), NOW).tap);
        assertEquals(DestinationGuide.Kind.ARRIVED, guide.look(first, at(14), NOW).kind);
        assertTrue(!guide.look(first, at(2), NOW).tap);
        assertTrue(guide.look(Samples.destination(0, 2), at(2), NOW).tap);
    }
}
