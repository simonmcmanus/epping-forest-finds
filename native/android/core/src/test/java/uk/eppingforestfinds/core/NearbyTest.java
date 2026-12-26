package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.Arrays;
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

    private static WidgetData.Item alsoItem(String key, String filter, double metresNorth, String... also) {
        Map<String, Object> json = new HashMap<>();
        json.put("key", key);
        json.put("kind", "place");
        json.put("filter", filter);
        json.put("also", Arrays.<Object>asList((Object[]) also));
        json.put("lat", 51.65 + metresNorth / 111195);
        json.put("lon", 0.05);
        return new WidgetData.Item(json);
    }

    private static List<String> ids(List<Nearby.Near> near) {
        List<String> out = new ArrayList<>();
        for (Nearby.Near entry : near) out.add(entry.item.key);
        return out;
    }

    private static List<String> listed(List<WidgetData.Item> items, String... filters) {
        return ids(Nearby.listed(Nearby.sorted(items, 51.65, 0.05), new LinkedHashSet<>(Arrays.asList(filters)),
                new HashSet<String>(), 6));
    }

    @Test
    public void aPlaceIsListedWhenAnyOfItsFiltersIsOn() {
        List<WidgetData.Item> items = Arrays.asList(alsoItem("inn", "pubs", 100, "historic"));
        assertEquals(Arrays.asList("inn"), listed(items, "historic"));
        assertEquals(Arrays.asList("inn"), listed(items, "pubs"));
        assertEquals(Arrays.asList(), listed(items, "churches"));
    }

    @Test
    public void itIsTheNearestOfEveryFilterItIsFiledUnder() {
        List<WidgetData.Item> items = Arrays.asList(item("pub", "pubs", 50), alsoItem("inn", "pubs", 100, "historic"),
                item("ruin", "historic", 200));
        // The nearest historic thing is the inn, although a pub is nearer: the ruin is not the nearest of anything.
        assertEquals(Arrays.asList("pub", "inn"), listed(items, "pubs", "historic"));
        assertEquals(Arrays.asList("pub"), listed(items, "pubs"));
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
                String key = "k" + random.nextInt(1000) + "-" + i;
                String filter = FILTERS[random.nextInt(FILTERS.length)];
                items.add(random.nextBoolean() ? item(key, filter, random.nextInt(30) * 250)
                        : alsoItem(key, filter, random.nextInt(30) * 250, FILTERS[1 + random.nextInt(3)]));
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
