package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executor;
import org.junit.Test;

/** What the watch lists as near, on the widgets' fixtures. */
public class WatchNearbyTest {
    private static final double METRE = 1.0 / 111195;
    private static final double LAT = 51.645594;
    private static final double LON = 0.053484;

    private final List<String> reads = new ArrayList<>();
    private final List<Runnable> queued = new ArrayList<>();
    private int ready;

    private final WidgetData.Source fixtures = path -> {
        reads.add(path);
        File file = new File(System.getProperty("widget.fixtures"), path);
        return file.exists() ? new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8) : null;
    };

    private WatchNearby nearby(WidgetData.Source source) {
        return new WatchNearby(source, queued::add, () -> ready++);
    }

    private void load() {
        List<Runnable> work = new ArrayList<>(queued);
        queued.clear();
        for (Runnable run : work) run.run();
    }

    private static String state(String filters, boolean member, String verified) {
        return "{\"filters\":[" + filters + "],\"walksMember\":" + member + ",\"verifiedTrees\":[" + verified + "]}";
    }

    private static final String SOME = "\"trees\",\"pubs\",\"historic\"";

    private static List<String> keys(List<Nearby.Near> near) {
        List<String> out = new ArrayList<>();
        for (Nearby.Near entry : near) out.add(entry.item.key);
        return out;
    }

    private List<Nearby.Near> loaded(WatchNearby nearby, double lat, double lon, String state) {
        nearby.near(lat, lon, state);
        load();
        return nearby.near(lat, lon, state);
    }

    @Test
    public void listsTheNearestOfEachChosenFilterAsTheWidgetDoes() {
        assertEquals(Arrays.asList("id:hobo", "id:pump", "tree:r1"),
                keys(loaded(nearby(fixtures), LAT, LON, state(SOME, false, ""))));
    }

    @Test
    public void aStationIsListedOnlyWhenChosenAndFromFurtherThanAnythingElse() {
        double south = LAT - 4000 * METRE;
        WatchNearby nearby = nearby(fixtures);
        assertEquals(Collections.singletonList("id:station"),
                keys(loaded(nearby, south, LON, state("\"pubs\",\"underground\"", false, ""))));
        assertEquals(Collections.emptyList(), keys(nearby.near(south, LON, state("\"pubs\"", false, ""))));
    }

    @Test
    public void aTreeAlreadyVerifiedStaysButPaysNothing() {
        WatchNearby nearby = nearby(fixtures);
        String fresh = state("\"trees\"", true, "");
        Nearby.Near tree = loaded(nearby, LAT, LON, fresh).get(0);
        assertEquals(2, nearby.coins(tree.item, fresh));
        assertEquals(0, nearby.coins(tree.item, state("\"trees\"", true, "\"tree:r1\"")));
        assertEquals(0, nearby.coins(tree.item, state("\"trees\"", false, "")));
        assertEquals("tree:r1", nearby.near(LAT, LON, state("\"trees\"", true, "\"tree:r1\"")).get(0).item.key);
    }

    @Test
    public void nothingIsReadOrParsedOnTheCallersThread() {
        WatchNearby nearby = nearby(fixtures);
        assertTrue(nearby.near(LAT, LON, null).isEmpty());
        assertFalse(nearby.isReady());
        assertTrue(reads.isEmpty());
        load();
        assertEquals(1, ready);
        assertFalse(nearby.near(LAT, LON, null).isEmpty());
        assertTrue(nearby.isReady());
    }

    @Test
    public void turningOnTheSpotReadsAndRanksNothingAgain() {
        WatchNearby nearby = nearby(fixtures);
        String state = state(SOME, false, "");
        List<Nearby.Near> first = loaded(nearby, LAT, LON, state);
        int read = reads.size();
        assertSame(first, nearby.near(LAT, LON, state));
        assertEquals(read, reads.size());
        assertTrue(queued.isEmpty());
    }

    @Test
    public void walkingOnReadsOnlyWhatIsNewAndKeepsListingMeanwhile() {
        WatchNearby nearby = nearby(fixtures);
        String state = state(SOME, false, "");
        loaded(nearby, LAT, LON, state);
        reads.clear();
        assertFalse(nearby.near(LAT + 150 * METRE, LON, state).isEmpty());
        assertEquals(1, queued.size());
        load();
        assertTrue("The places and tiles already held are not read again: " + reads, reads.isEmpty());
    }

    @Test
    public void aLongWayOnTheOldListIsNotShownWhileTheNewOneLoads() {
        WatchNearby nearby = nearby(fixtures);
        loaded(nearby, LAT, LON, null);
        assertTrue(nearby.near(LAT + 2000 * METRE, LON, null).isEmpty());
        assertFalse(nearby.isReady());
    }

    @Test
    public void theTreeAtAPlaceIsFoundWhateverTheFilters() {
        WatchNearby nearby = nearby(fixtures);
        String state = state("\"pubs\"", true, "");
        loaded(nearby, LAT, 0.0602963, state);
        assertEquals("tree:r1", nearby.treeAt(LAT, 0.0602963, 15).item.key);
        assertNull(nearby.treeAt(LAT + 100 * METRE, 0.0602963, 15));
    }

    @Test
    public void unreadableDataListsNothingAndDoesNotWaitForever() {
        WatchNearby nearby = nearby(path -> {
            throw new IOException("gone");
        });
        assertTrue(loaded(nearby, LAT, LON, null).isEmpty());
        assertTrue(nearby.isReady());
        assertTrue(queued.isEmpty());
    }
}
