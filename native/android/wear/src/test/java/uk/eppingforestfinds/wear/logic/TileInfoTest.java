package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static uk.eppingforestfinds.wear.logic.Samples.NOW;

import org.junit.Test;

/** When the tile's kept copy is written again. */
public class TileInfoTest {
    private static TileInfo tile(String name, Double metres, Trend.Word trend, long at) {
        return new TileInfo("Heading to", name, metres, trend, at, null);
    }

    @Test
    public void aNewTimeAloneIsNotWrittenEveryFix() {
        TileInfo kept = tile("The Owl", 120.0, null, NOW);
        assertFalse(tile("The Owl", 120.0, null, NOW + 1000).differsFrom(kept));
        // Jitter that reads the same on the tile.
        assertFalse(tile("The Owl", 120.2, null, NOW + 1000).differsFrom(kept));
    }

    @Test
    public void anythingTheTileShowsIsWritten() {
        TileInfo kept = tile("The Owl", 120.0, null, NOW);
        assertTrue(tile("The Owl", 90.0, null, NOW + 1000).differsFrom(kept));
        assertTrue(tile("The Owl", null, null, NOW + 1000).differsFrom(kept));
        assertTrue(tile("Stop 1", 120.0, null, NOW + 1000).differsFrom(kept));
        assertTrue(tile("The Owl", 120.0, Trend.Word.WARMER, NOW + 1000).differsFrom(kept));
        assertTrue(tile("The Owl", 120.0, null, NOW).differsFrom(null));
    }

    @Test
    public void standingStillTheDistanceStaysFresh() {
        TileInfo kept = tile("The Owl", 120.0, null, NOW);
        for (long at = NOW; at <= NOW + 10 * TileInfo.FRESH_MS; at += 1000) {
            TileInfo next = tile("The Owl", 120.0, null, at);
            if (next.differsFrom(kept)) kept = next;
            assertTrue(kept.isFresh(at + TileInfo.FRESH_MS / 2));
        }
    }
}
