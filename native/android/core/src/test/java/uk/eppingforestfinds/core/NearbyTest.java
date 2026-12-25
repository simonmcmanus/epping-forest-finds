package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import org.junit.Test;

public class NearbyTest {
    private static final String[] FILTERS = {"trees", "pubs", "historic", "churches", "underground"};

    private static WidgetData.Item item(String key, String filter, double metresNorth) {
        Map<String, Object> json = new HashMap<>();
        json.put("key", key);
        json.put("kind", filter.equals("trees") ? "tree" : "place");
        json.put("filter", filter);
        json.put("station", filter.equals("underground"));
        json.put("lat", 51.65 + metresNorth / 111195);
        json.put("lon", 0.05);
        return new WidgetData.Item(json);
    }

    private static List<String> keys(List<Nearby.Near> near) {
        List<String> out = new ArrayList<>();
        for (Nearby.Near entry : near) out.add(entry.item.key + "@" + entry.metres);
        return out;
    }

    @Test
    public void pickingWithoutSortingEverythingListsWhatTheFullSortDoes() {
        Random random = new Random(7);
        for (int round = 0; round < 500; round++) {
            List<WidgetData.Item> items = new ArrayList<>();
            int count = random.nextInt(60);
            for (int i = 0; i < count; i++) {
                // Coarse steps, so that some are exactly as far off as each other.
                items.add(item("k" + random.nextInt(1000) + "-" + i, FILTERS[random.nextInt(FILTERS.length)],
                        random.nextInt(30) * 250));
            }
            Set<String> filters = new LinkedHashSet<>();
            for (String filter : FILTERS) if (random.nextBoolean()) filters.add(filter);
            Set<String> excluding = new HashSet<>();
            if (!items.isEmpty()) excluding.add(items.get(random.nextInt(items.size())).key);
            int limit = random.nextInt(5);
            assertEquals(keys(Nearby.listed(Nearby.sorted(items, 51.65, 0.05), filters, excluding, limit)),
                    keys(Nearby.listedOf(items, 51.65, 0.05, filters, excluding, limit)));
        }
    }
}
