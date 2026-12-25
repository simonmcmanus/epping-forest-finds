package uk.eppingforestfinds.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** The town borders in the widget data (scripts/build-widget-data.js), to say which town the card is in. */
public final class Towns {
    private final List<Map<?, ?>> towns = new ArrayList<>();

    private Towns() {}

    /** Damaged or missing data names no town. */
    public static Towns parse(String widgetData) {
        Towns out = new Towns();
        Map<?, ?> data = Values.object(widgetData);
        List<?> list = data == null ? null : Values.list(data.get("towns"));
        if (list != null) {
            for (Object town : list) {
                if (town instanceof Map) out.towns.add((Map<?, ?>) town);
            }
        }
        return out;
    }

    /** Null outside every town. The first listed wins where borders overlap. */
    public String nameAt(double lat, double lon) {
        for (Map<?, ?> town : towns) {
            List<?> rings = Values.list(town.get("polygons"));
            if (rings == null) continue;
            for (Object ring : rings) {
                if (inside(Values.list(ring), lat, lon)) return Values.text(town.get("name"));
            }
        }
        return null;
    }

    /** Ray casting over [lon, lat] points. */
    private static boolean inside(List<?> ring, double lat, double lon) {
        if (ring == null) return false;
        boolean in = false;
        for (int i = 0, j = ring.size() - 1; i < ring.size(); j = i++) {
            List<?> a = Values.list(ring.get(i));
            List<?> b = Values.list(ring.get(j));
            if (a == null || b == null || a.size() < 2 || b.size() < 2) return false;
            double ax = (Double) a.get(0);
            double ay = (Double) a.get(1);
            double bx = (Double) b.get(0);
            double by = (Double) b.get(1);
            if ((ay > lat) != (by > lat) && lon < (bx - ax) * (lat - ay) / (by - ay) + ax) in = !in;
        }
        return in;
    }
}
