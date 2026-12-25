package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.List;
import org.junit.Test;

public class CheckInsTest {
    private static final long AT = 1_798_000_000_000L;

    @Test
    public void aCheckInIsKeptUntilItIsAcknowledged() {
        String stored = CheckIns.add(null, new CheckIns.Entry("oak-trail", 1, AT));
        List<CheckIns.Entry> held = CheckIns.parse(stored);
        assertEquals(1, held.size());
        assertEquals("oak-trail", held.get(0).walkId);
        assertEquals(1, held.get(0).stopIndex);
        assertEquals(Long.valueOf(AT), held.get(0).checkedAt);
        assertEquals(0, CheckIns.parse(CheckIns.remove(stored, "oak-trail", 1, AT)).size());
    }

    @Test
    public void acknowledgingAnOlderOneKeepsALaterCheckInAtTheSameStop() {
        String stored = CheckIns.add(null, new CheckIns.Entry("oak-trail", 1, AT + 1));
        assertEquals(1, CheckIns.parse(CheckIns.remove(stored, "oak-trail", 1, AT)).size());
    }

    @Test
    public void theSameCheckInTwiceIsOne() {
        String stored = CheckIns.add(null, new CheckIns.Entry("oak-trail", 1, AT));
        assertEquals(1, CheckIns.parse(CheckIns.add(stored, new CheckIns.Entry("oak-trail", 1, AT))).size());
    }

    @Test
    public void aCheckInWithNoTimeIsStillOne() {
        String stored = CheckIns.add(null, new CheckIns.Entry("a \"quoted\" \\ walk\n", 0, null));
        CheckIns.Entry held = CheckIns.parse(stored).get(0);
        assertEquals("a \"quoted\" \\ walk\n", held.walkId);
        assertNull(held.checkedAt);
        assertEquals(0, CheckIns.parse(CheckIns.remove(stored, held.walkId, 0, null)).size());
    }

    @Test
    public void onlyTheNewestAreKept() {
        String stored = null;
        for (int i = 0; i <= CheckIns.MAX; i++) stored = CheckIns.add(stored, new CheckIns.Entry("oak-trail", i, AT));
        List<CheckIns.Entry> held = CheckIns.parse(stored);
        assertEquals(CheckIns.MAX, held.size());
        assertEquals(1, held.get(0).stopIndex);
    }

    @Test
    public void damagedStorageHoldsNothing() {
        assertEquals(0, CheckIns.parse("{").size());
        assertEquals(0, CheckIns.parse("[{\"walkId\":\"\",\"stopIndex\":1},{\"walkId\":\"a\"},7]").size());
    }
}
