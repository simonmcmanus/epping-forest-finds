# Offline Map Feature Data

This folder stores local GeoJSON files used by the PWA when offline.

## Reviewed landmark corrections

`landmark-corrections.json` records verified property corrections by OSM object ID, with a source URL, verification date and reason. Both landmark regeneration commands reapply them. Keep the corrected split dataset in sync when adding a correction; `npm run audit:plaques` checks for drift and reports unresolved coordinate quality and possible duplicate plaques. `npm test` checks the verified invariants without rejecting existing uncertainty.

A curated plaque may link to an OSM point with `osm_id` and a stable `id`. Add a link only after checking the physical object and address against a source; a shared subject, building or approximate location alone is insufficient. Keep distinct plaques at the same address separate.

`landmark-corrections.json` also has a `mergedDuplicates` map: OSM ids that mark the same place as another record (`mergedInto`, with source, date and reason). Both landmark regeneration commands skip them so a merge is not undone by the next Overpass refresh. Remove the OSM feature from the split file when adding one, and add a `/find/` redirect in `netlify.toml` if its page existed.

The `excluded` map lists OSM ids reviewed and left out (not identifiable, private), with source, date and reason, so a regeneration does not add them.

The `included` map is the reverse: OSM ids reviewed and kept although they are too far from the forest land and outside every town, with source, date and reason. It only lifts the distance rule; the Overpass query must still return the object, and `excluded` or `mergedDuplicates` still leave it out.

## Sources

- `trees/index.json` and `trees/chunk-*.json`
  - Source: generated from `Veteran_Tree_Register.json`.
  - Script: `npm run split:trees`.
  - Contents: the veteran tree register split into 0.01-degree geographic chunks for mobile-friendly loading and runtime caching.

- `town-trees/index.json` and `town-trees/chunk-*.json`
  - Source: generated from the snapshots in `docs/research/tree-data-2026-12-22/` (GLA public-realm trees and Waltham Forest TPO records, both Open Government Licence v3.0; attribution strings are in `index.json`).
  - Script: `npm run build:town-trees`. Never edit by hand. The filter and dedupe rules are at the top of `scripts/build-town-trees.js`.
  - Contents: ordinary and protected trees for Chingford, Woodford, Wanstead, Leytonstone, Walthamstow and Leyton in 0.01-degree chunks. Not the veteran register, and not a definitive TPO register. A TPO record is left out as ended only for a real end date: the publisher's generic one (the record's notes say so, or it is earlier than the start date) does not end the order.

- `epping-forest-land.geojson`
  - Source layer: City of London ArcGIS REST, `INSPIRE/MapServer/143`
  - Layer name: `Epping Forest - Forest Land`
  - Description from source: boundary of Epping Forest, with some boundary discrepancies still to be accurately determined.
  - Downloaded as GeoJSON in WGS84 coordinates.

- `epping-buffer-land.geojson`
  - Source layer: City of London ArcGIS REST, `INSPIRE/MapServer/144`
  - Layer name: `Epping Forest - Buffer Land`
  - Description from source: City of London Buffer Land boundaries surrounding Epping Forest.
  - Downloaded as GeoJSON in WGS84 coordinates.

- `local-landmarks.geojson`
  - Source: OpenStreetMap via Overpass API.
  - Query: `local-landmarks.overpassql`
  - Contents: pubs, bars, cafés/tea huts, transport links (train/bus/taxi), access infrastructure (gates, entrances, parking, toilets, cycle parking, benches), and historic/tourism landmarks around the Epping Forest tree dataset extent, within a short walk of the forest land. Historic places inside a town border (`towns.json`) are kept at any distance (see "Which places the importers keep" in `spec/spec-data-fetching.md`).
  - Licence: OpenStreetMap data is available under the Open Data Commons Open Database License (ODbL). Attribute OpenStreetMap contributors when using this layer.

- `towns.json`
  - Source: hand-curated (see "Towns (build-time)" in `spec/spec-data-fetching.md`). Borders marked `osm_polygon` are OpenStreetMap administrative boundaries (ODbL, attribute OpenStreetMap contributors), rounded to 6 decimal places and otherwise unsimplified; `ons_ward_union` borders are unions of ONS Wards (December 2023) Boundaries UK BGC (Open Government Licence v3.0, contains National Statistics data © Crown copyright and database right 2025), rounded to 6 decimals: Chingford = Chingford Green, Endlebury, Larkswood, Hatch Lane & Highams Park North, Hale End & Highams Park South; Woodford = Monkhams, South Woodford and Churchfields (which joins the two); Wanstead = Wanstead Village, Wanstead Park; Leytonstone = Leytonstone, Cann Hall, Cathall and Forest (Whipps Cross), less the Forest ward's western tip; Walthamstow = Chapel End, Higham Hill, High Street, Hoe Street, Markhouse, St James, Upper Walthamstow, William Morris, Wood Street; Leyton = Leyton, Lea Bridge, Grove Green, plus that tip; Waltham Abbey = Waltham Abbey Paternoster, South West, Honey Lane and North East (shared edges dissolved into one ring). Where Leyton and Leytonstone meet, the line is partly hand-placed: it runs straight past Leyton Green, which puts the tip in Leyton, and two steps (beside Leyton Midland Road and Leyton Underground stations) put both Leyton stations in Leyton; both rings use the same vertices. High Beach is its ONS ward; `approximate` borders (no town has one now) would be hand-built shapes.
  - Some ward-union towns also carry `cameraBounds`. Chingford, Woodford and Wanstead keep their pre-ward-union frame, so their cameras do not move; Leytonstone's is the union of its old frame and its widened bounds, so its town page shows the whole town.
  - Read at build time by `scripts/lib/towns.js`; never holds counts or place facts.

- `walks.json`
  - Source: hand-edited (see "Walks (data)" in `spec/spec-data-fetching.md`). One file holds every walk: id, title, town, tag, icon, start, stops, coins, and the route and length computed from the road and path files.
  - Edit stops, titles and coins freely; every stop must be a real place in `data/**` (`ref` is a landmark id, `folkloreId` a folklore record). Then run `node scripts/compute-walk-routes.js` to rebuild `route` and `km` (`--check` only reports whether they are current). `scripts/lib/walks.js` rejects a bad file; `npm test` runs it through `test/walks.test.js`.
  - Coins are for the app only; public pages read walks through `publicWalk()`, which removes them.

- `walks-trails.json`
  - What it is: the trail walks that are not stop-by-stop quests (38 walks: 10 official routes, 4 OpenStreetMap routes and 24 start markers). They open the same walk screen as `walks.json`, carry no coins, and are a beta feature fetched only where Community is on (see "Walks beta" in `spec/spec.md` and "Walks (data)" in `spec/spec-data-fetching.md`). Validated by `loadTrails` / `validateWalks(doc, { trails: true })` in `scripts/lib/walks.js`.
  - Sources: the 10 official route geometries come from the public COMPASS_Epping GIS layer (City of London Corporation, simplified to about 6 m and rounded to 5 decimals). The 24 start markers come from Visit Epping Forest and other publishers' pages and are drawn as a start point only ("Route approximate / see source"). The 4 OpenStreetMap routes are OSM relations (ODbL, attribute OpenStreetMap contributors). Publisher leaflets, guides and GPX files are linked only, never copied.
  - Reuse terms: UNCONFIRMED. Whether the COMPASS_Epping geometry and the publishers' start markers may be reused in this app has not been confirmed with the publishers; the owner needs to confirm the terms before the beta opens to everyone. Until then treat the data as link-and-credit only and keep the attribution on every walk.
  - Not reproducible from this repo alone: `scripts/import-osm-walk-routes.js` takes its inputs (the OSM routes GeoJSON and the source-assets file) from the owner's walk-data branch, so the file cannot be regenerated from what is committed. Edit `data/walks-trails.json` directly for small corrections and keep the import inputs with the owner.

- `station-lines.json`
  - Source: hand-kept. Station place ids (as in `boot-places.json`) by line. Read only by the iPhone widget build (`native/scripts/build-widget-data.js`); a station not listed has no line claimed.

- `walk-checkpoints.json`
  - Source: hand-reviewed checkpoint candidates (2026-12-15), then generated: `node scripts/name-walk-checkpoints.js` adds register trees within 40 m of a route where checkpoints are more than 1500 m apart (route lines and existing checkpoints are never changed), renumbers in walking order and names the corners from the register trees (`data/trees`, `named-trees.json`), `local-landmarks-*.geojson`, `local-roads.geojson` and `local-paths.geojson` (`--check` reports whether they are current). A tree checkpoint always stands at a register tree with a real tag number (not 0, empty or "No Tag"): the script moves an untagged one to the tagged tree nearest where it was (within 40 m of the route) and leaves it when none fits (warlies-park-trail 1, hornbeam-trail 1 and epping-forest-big-walk 2 and 3 have no tagged tree within 40 m of the route).

- `local-paths.geojson`
  - Source: OpenStreetMap via Overpass API.
  - Query: `local-paths.overpassql`
  - `bridge` and `embankment` are OpenStreetMap's tags, for the walking routes (a path over water by a bridge stays there). In the present file only the ways over standing water have been looked up (27 December 2026, OpenStreetMap API; `local-roads.geojson` too); the next regeneration adds the rest.
  - Contents: paths, footways, bridleways, byways, permissive paths, waymarked trails, cycleways, and tracks in the Epping Forest area, including names/refs where available.
  - Licence: OpenStreetMap data is available under the Open Data Commons Open Database License (ODbL). Attribute OpenStreetMap contributors when using this layer.

- `local-roads.geojson`
  - Source: OpenStreetMap via Overpass API.
  - Query: `local-roads.overpassql`
  - Contents: roads around Epping Forest including motorways, primary, secondary, tertiary, residential, and service roads.
  - Licence: OpenStreetMap data is available under the Open Data Commons Open Database License (ODbL). Attribute OpenStreetMap contributors when using this layer.

- `local-environment.geojson`
  - Source: OpenStreetMap via Overpass API.
  - Query: `local-environment.overpassql`
  - Contents: hydrology features (streams, rivers, ditches, water areas/wetlands) and nature designation polygons (protected areas, nature reserves, SSSI-related tags), railways, gardens, open land and named localities. Buildings are not in this file; they are in `local-environment-buildings.geojson`. Null-valued properties are omitted and coordinates are rounded to 6 decimal places. Water areas that OpenStreetMap maps as multipolygon relations (most large lakes) are polygons with their islands as holes; they come from `local-environment-relations.overpassql`.
  - Adding relations without fetching the ways again: `python3 scripts/regenerate_local_environment.py --add-relations <Overpass JSON file>` appends the relations in the file to the data as it is. It leaves out any that are there already, any whose outline is there as a way and any wholly outside the queried area.
  - Licence: OpenStreetMap data is available under the Open Data Commons Open Database License (ODbL). Attribute OpenStreetMap contributors when using this layer.

Source endpoint:

```text
https://www.mapping.cityoflondon.gov.uk/arcgis/rest/services/INSPIRE/MapServer
```

OpenStreetMap attribution:

```text
Contains OpenStreetMap data © OpenStreetMap contributors, available under the Open Database License.
```
