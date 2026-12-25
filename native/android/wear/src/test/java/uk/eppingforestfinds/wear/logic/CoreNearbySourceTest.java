package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;

import org.junit.Test;

import java.util.List;

import uk.eppingforestfinds.core.WatchNearby;

/** The shared ranking as the watch's screens take it. */
public class CoreNearbySourceTest {
    private static final String TREE = "{\"key\":\"tree:r2\",\"kind\":\"tree\",\"name\":\"Common Beech\",\"lat\":51.6592,"
            + "\"lon\":0.0495,\"filter\":\"trees\",\"icon\":\"icons/tree-common-beech.png\",\"tag\":9931}";
    private static final String PUB = "{\"key\":\"id:pub\",\"kind\":\"place\",\"name\":\"The Oak\",\"lat\":51.6594,"
            + "\"lon\":0.0495,\"filter\":\"pubs\",\"icon\":\"icons/beer.png\"}";

    private final CoreNearbySource source = new CoreNearbySource(new WatchNearby(path -> {
        if (path.equals("widget-data.json")) return "{\"items\":[" + PUB + "],\"treeCells\":[\"5165_4\"]}";
        return "{\"items\":[" + TREE + "]}";
    }, Runnable::run, () -> {}));

    private static final String MEMBER = "{\"filters\":[\"trees\",\"pubs\"],\"walksMember\":true}";

    @Test
    public void findsCarryTheirNameTagPictureAndCoins() {
        List<NearbyItem> items = source.near(51.6592, 0.0495, MEMBER, 0);
        NearbyItem tree = items.get(0);
        assertEquals("tree:r2", tree.id);
        assertEquals("Beech, tag 9931", Words.findName(tree));
        assertEquals("9931", tree.tag);
        assertEquals("tree-common-beech", tree.icon);
        assertEquals(2, tree.coins);
        NearbyItem pub = items.get(1);
        assertEquals("The Oak", pub.name);
        assertEquals("beer", pub.icon);
        assertNull(pub.tag);
        assertSame(items, source.near(51.6592, 0.0495, MEMBER, 1));
    }

    @Test
    public void theTreeAtAPickedPlaceIsNamedWithTreesFilteredOut() {
        String noTrees = "{\"filters\":[\"pubs\"],\"walksMember\":true}";
        source.near(51.6592, 0.0495, noTrees, 0);
        assertEquals("9931", source.treeAt(51.6592, 0.0495, noTrees, 0).tag);
    }
}
