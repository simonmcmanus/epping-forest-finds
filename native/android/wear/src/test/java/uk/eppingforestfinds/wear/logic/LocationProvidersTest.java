package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;

import java.util.Arrays;
import org.junit.Test;

public class LocationProvidersTest {
    @Test
    public void theWatchsOwnGpsFirstThenFused() {
        assertEquals("gps", LocationProviders.choose(Arrays.asList("passive", "network", "gps", "fused"), 34));
        assertEquals("fused", LocationProviders.choose(Arrays.asList("passive", "network", "fused"), 34));
        assertEquals("network", LocationProviders.choose(Arrays.asList("passive", "network", "fused"), 30));
    }

    @Test
    public void aWatchWithNeitherGpsNorNetworkListensPassively() {
        assertEquals("passive", LocationProviders.choose(Arrays.asList("passive"), 34));
        assertEquals("passive", LocationProviders.choose(Arrays.asList("passive", "fused"), 30));
    }
}
