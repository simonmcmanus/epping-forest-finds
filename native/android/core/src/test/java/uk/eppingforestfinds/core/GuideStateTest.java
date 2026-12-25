package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

public class GuideStateTest {

    @Test
    public void readsTheStateTheAppSends() {
        GuideState state = GuideState.parse("{\"schema\":1,\"updatedAt\":1798200000000,\"filters\":[\"trees\",\"pubs\"],"
                + "\"walksMember\":true,\"visits\":{\"id:7\":{\"count\":2,\"lastAt\":1798100000000}},"
                + "\"activeWalk\":{\"id\":\"oak-trail\",\"reached\":[0,1],\"startedAt\":1798190000000},"
                + "\"verifiedTrees\":[\"tree:r5750\"]}");
        assertEquals(1, state.schema);
        assertEquals(Long.valueOf(1798200000000L), state.updatedAt);
        assertEquals(Arrays.asList("trees", "pubs"), state.filters);
        assertEquals(2, state.visits.get("id:7").count);
        assertEquals(Long.valueOf(1798100000000L), state.visits.get("id:7").lastAt);
        assertEquals("oak-trail", state.activeWalk.id);
        assertEquals(Arrays.asList(0, 1), state.activeWalk.reached);
        assertEquals(Long.valueOf(1798190000000L), state.activeWalk.startedAt);
        assertEquals(Collections.singletonList("tree:r5750"), state.verifiedTrees);
        assertNull(state.destination);
    }

    @Test
    public void readsAPickedDestination() {
        GuideState state = GuideState.parse("{\"destination\":{\"key\":\"id:7\",\"name\":\"The \\\"Oak\\\" caf\\u00e9\","
                + "\"lat\":51.66,\"lon\":-0.05,\"icon\":\"icons/cafe.png\",\"path\":\"/nearby#place=id%3A7\",\"pickedAt\":5}}");
        assertEquals("id:7", state.destination.key);
        assertEquals("The \"Oak\" caf\u00e9", state.destination.name);
        assertEquals(51.66, state.destination.lat, 0);
        assertEquals(-0.05, state.destination.lon, 0);
        assertEquals("icons/cafe.png", state.destination.icon);
        assertEquals("/nearby#place=id%3A7", state.destination.path);
        assertEquals(Long.valueOf(5), state.destination.pickedAt);
    }

    @Test
    public void aMissingFieldReadsAsNothingChosen() {
        GuideState state = GuideState.parse("{\"activeWalk\":null,\"destination\":null}");
        assertNull(state.filters);
        assertFalse(state.walksMember);
        assertNull(state.activeWalk);
        assertNull(state.destination);
        assertEquals(0, state.visits.size());
    }

    @Test
    public void aDestinationWithNowhereToPointIsIgnored() {
        assertNull(GuideState.parse("{\"destination\":{\"name\":\"Somewhere\",\"lat\":51.6}}").destination);
        assertNull(GuideState.parse("{\"destination\":{\"name\":\"Somewhere\",\"lat\":951,\"lon\":0}}").destination);
    }

    @Test
    public void damagedStateIsNoState() {
        for (String json : new String[] {null, "", "[]", "{", "{\"a\":1}x", "{\"a\":\"\\u00\"}", "{\"a\":nope}"}) {
            assertNull(String.valueOf(json), GuideState.parse(json));
        }
        StringBuilder deep = new StringBuilder();
        for (int i = 0; i < 100_000; i++) deep.append('[');
        assertNull(GuideState.parse(deep.toString()));
    }
}
