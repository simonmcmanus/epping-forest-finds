# Offline Map Feature Data

This folder stores local GeoJSON files used by the PWA when offline.

## Reviewed landmark corrections

`landmark-corrections.json` records verified property corrections by OSM object ID, with a source URL, verification date and reason. Both landmark regeneration commands reapply them. Keep the corrected split dataset in sync when adding a correction; `npm run audit:plaques` checks for drift and reports unresolved coordinate quality and possible duplicate plaques. `npm test` checks the verified invariants without rejecting existing uncertainty.

A curated plaque may link to an OSM point with `osm_id` and a stable `id`. Add a link only after checking the physical object and address against a source; a shared subject, building or approximate location alone is insufficient. Keep distinct plaques at the same address separate.

`landmark-corrections.json` also has a `mergedDuplicates` map: OSM ids that mark the same place as another record (`mergedInto`, with source, date and reason). Both landmark regeneration commands skip them so a merge is not undone by the next Overpass refresh. Remove the OSM feature from the split file when adding one, and add a `/find/` redirect in `netlify.toml` if its page existed.

## Sources

- `trees/index.json` and `trees/chunk-*.json`
  - Source: generated from `Veteran_Tree_Register.json`.
  - Script: `npm run split:trees`.
  - Contents: the veteran tree register split into 0.01-degree geographic chunks for mobile-friendly loading and runtime caching.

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
  - Contents: pubs, bars, cafés/tea huts, transport links (train/bus/taxi), access infrastructure (gates, entrances, parking, toilets, cycle parking, benches), and historic/tourism landmarks around the Epping Forest tree dataset extent.
  - Licence: OpenStreetMap data is available under the Open Data Commons Open Database License (ODbL). Attribute OpenStreetMap contributors when using this layer.

- `towns.json`
  - Source: hand-curated (see "Towns (build-time)" in `spec/spec-data-fetching.md`). Borders marked `osm_polygon` are OpenStreetMap administrative boundaries (ODbL, attribute OpenStreetMap contributors), rounded to 6 decimal places and otherwise unsimplified; `ons_ward_union` borders are unions of ONS Wards (December 2023) Boundaries UK BGC (Open Government Licence v3.0, contains National Statistics data © Crown copyright and database right 2025), rounded to 6 decimals: Chingford = Chingford Green, Endlebury, Larkswood, Hatch Lane & Highams Park North, Hale End & Highams Park South; Woodford = Monkhams, South Woodford and Churchfields (which joins the two); Wanstead = Wanstead Village, Wanstead Park; Leytonstone = Leytonstone, Cann Hall, Grove Green and Cathall (shared edges dissolved into one ring). `approximate` borders (High Beach's circle) are hand-built shapes.
  - The four ward-union towns also carry `cameraBounds`. Chingford, Woodford and Wanstead keep their pre-ward-union frame, so their cameras do not move; Leytonstone's is the union of its old frame and its widened bounds, so its town page shows the whole town.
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

- `walk-checkpoints.json`
  - Source: hand-reviewed checkpoint candidates (2026-12-15), then generated: `node scripts/name-walk-checkpoints.js` adds register trees within 40 m of a route where checkpoints are more than 1500 m apart (route lines and existing checkpoints are never changed), renumbers in walking order and names the corners from the register trees (`data/trees`, `named-trees.json`), `local-landmarks-*.geojson`, `local-roads.geojson` and `local-paths.geojson` (`--check` reports whether they are current).

- `local-paths.geojson`
  - Source: OpenStreetMap via Overpass API.
  - Query: `local-paths.overpassql`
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
  - Contents: hydrology features (streams, rivers, ditches, water areas/wetlands) and nature designation polygons (protected areas, nature reserves, SSSI-related tags), railways, gardens, open land and named localities. Buildings are not in this file; they are in `local-environment-buildings.geojson`. Null-valued properties are omitted and coordinates are rounded to 6 decimal places.
  - Licence: OpenStreetMap data is available under the Open Data Commons Open Database License (ODbL). Attribute OpenStreetMap contributors when using this layer.

Source endpoint:

```text
https://www.mapping.cityoflondon.gov.uk/arcgis/rest/services/INSPIRE/MapServer
```

OpenStreetMap attribution:

```text
Contains OpenStreetMap data © OpenStreetMap contributors, available under the Open Database License.
```

## Town trees (`data/town-trees/`)

Built by `npm run build:town-trees` from the CSVs in `data/town-trees/source/`. Kept separate from the Veteran Tree Register in `data/trees/`.

- OpenStreetMap `natural=tree` points inside Wanstead, Leytonstone, Woodford, Theydon Bois and Epping: 2,915 trees (Leytonstone 1,992, Wanstead 468, Woodford 289, Theydon Bois 144, Epping 22). Towns are the current `border` polygons in `data/towns.json` (Leytonstone covers four wards); each tree is listed once, under the first town in file order (epping, theydon-bois, woodford, wanstead, leytonstone) whose border contains it, so ids are unique. Licence: ODbL. Attribution: Contains OpenStreetMap data © OpenStreetMap contributors, available under the Open Database License.
- Waltham Forest tree preservation order points inside the current Leytonstone border: 269 records, 233 current (no end date); the source CSV has a `town` column assigned by the same rule. Each record also carries the TPO point's address and the date the order was made (`address`, `order_date` columns), taken from the national planning dataset at planning.data.gov.uk (tree dataset, organisation 366, Waltham Forest), joined on the point reference. Licence: Open Government Licence v3.0. Contains public sector information licensed under the Open Government Licence v3.0.
- Woodland Trust and Redbridge data are NOT used.

Each OSM tree is listed once, under the first town in `data/towns.json` order whose border contains it, so every id is unique.

Leytonstone OpenStreetMap trees that had no species gain one from the GLA London Public Realm Trees dataset (Borough_tree_list_2025Nov.csv): a GLA row inside the town border within 5 m of an OSM tree fills its `species` and `species:en`, binomial names only, never overwriting an OSM species and never adding GLA-only trees. Redbridge rows are excluded (no reuse licence), so Wanstead gets none. The data is Greater London Authority, Open Government Licence v3.0. Those rows carry `species_source` = `gla` in `osm-trees-by-town.csv` (`speciesSource: "gla"` in the chunks), and only those trees show the GLA credit in the place panel. The common name (`species:en`, e.g. "London Plane") comes from the GLA dataset when present and is exported as `commonName` beside the Latin `latinName`.

Tree leaf icons: `data/icons/trees/<slug>.png` (256x256 RGBA, the six original species plus 32 more). Which species gets which leaf is the ordered `TREE_LEAF_ICON_ENTRIES` list in `js/tree-leaf-icons.js` (the original six stay first in `js/categories.js`); a species with no leaf shows the generic tree. The new leaves are not precached by `sw.js`.
