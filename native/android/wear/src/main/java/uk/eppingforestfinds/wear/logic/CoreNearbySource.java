package uk.eppingforestfinds.wear.logic;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

import uk.eppingforestfinds.core.Format;
import uk.eppingforestfinds.core.Nearby;
import uk.eppingforestfinds.core.WatchNearby;
import uk.eppingforestfinds.core.WidgetData;

/** The shared ranking ({@link WatchNearby}) as the watch's screens take it. Main thread only. */
public final class CoreNearbySource implements NearbySource {
    private final WatchNearby nearby;
    private List<Nearby.Near> from;
    private String forState;
    private List<NearbyItem> items = Collections.emptyList();

    public CoreNearbySource(WatchNearby nearby) {
        this.nearby = nearby;
    }

    @Override
    public List<NearbyItem> near(double lat, double lon, String widgetState, long nowMs) {
        List<Nearby.Near> near = nearby.near(lat, lon, widgetState);
        if (near != from || !Objects.equals(widgetState, forState)) {
            from = near;
            forState = widgetState;
            List<NearbyItem> out = new ArrayList<>(near.size());
            for (Nearby.Near entry : near) out.add(item(entry.item, widgetState));
            items = out;
        }
        return items;
    }

    @Override
    public boolean isReady() {
        return nearby.isReady();
    }

    @Override
    public int treeCoins(NearbyItem tree, String widgetState) {
        return nearby.treeCoins(tree.id, widgetState);
    }

    @Override
    public NearbyItem treeAt(double lat, double lon, String widgetState, long nowMs) {
        Nearby.Near tree = nearby.treeAt(lat, lon, AlsoNear.SAME_PLACE_METRES);
        return tree == null ? null : item(tree.item, widgetState);
    }

    private NearbyItem item(WidgetData.Item item, String widgetState) {
        return new NearbyItem(item.key, Format.name(item), iconKey(item.icon), item.lat, item.lon, item.isTree(),
                item.tag > 0 ? String.valueOf(item.tag) : null, nearby.coins(item, widgetState));
    }

    /** The data names a file, "icons/beer.png"; the watch's pictures go by the app's key, "beer". */
    private static String iconKey(String file) {
        return file == null ? null : file.substring(file.lastIndexOf('/') + 1).replace(".png", "");
    }
}
