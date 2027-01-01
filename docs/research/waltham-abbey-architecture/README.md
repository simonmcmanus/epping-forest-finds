# Waltham Abbey public architecture (30 December 2026)

Eight public-facing buildings and memorials. All eight are inside Waltham
Abbey's app town polygon. The model coordinates are building-centre points
where footprints are available, not nearest bus stops or postcode centroids.
The Nearby records preserve the existing identities for six pubs and the
memorial, with corrected building-level points for three. The Town Hall is a
new public civic building record, not part of the Abbey church or another pub.

All illustrations are original computational architectural paintings:
`scripts/build-waltham-abbey-art.py` draws each texture and constructs roof,
wall, wing, chimney, dormer, porch, passage and memorial geometry in three
dimensions. No source photograph pixels are included in assets. Orthographic
front, left-side, and back PNGs are 512×512 RGBA with shared scale and y=480
baseline; the separately rendered three-quarter 1024×1024 RGBA painting
feeds the map/pin icons. Unseen rear details are simplified reconstructions,
not survey-accurate elevations. Roof and building dimensions from visual
measurement are approximate; no private housing is modelled.

## Building-level sources and coordinates

| ID | map centre (lat, lon) | verified primary evidence, physical size and architecture |
|---|---|---|
| `pub-welsh-harp` | 51.68709349, -0.00279916 | [OSM way 1575366660](https://www.openstreetmap.org/way/1575366660), shoelace centroid, ~30×8 m. [Historic England 1169696](https://historicengland.org.uk/listing/the-list/list-entry/1169696), [Essex Heritage Hub](https://heritage.essex.gov.uk/Monument/MEX1013663), [CAMRA](https://camra.org.uk/pubs/welsh-harp-waltham-abbey-182232), [2008 Geograph photograph 895445](https://commons.wikimedia.org/wiki/File:The_Welsh_Harp_pub_in_Market_Square._-_geograph.org.uk_-_895445.jpg). Black timber beams, pale infill, tiled roof with open west lychgate passage, recessed east wing and modest ground-floor projection. Existing OSM amenity node and manual Nearby entry retained; exact roof volume approximated. |
| `pub-queens-arms-waltham-abbey` | 51.6864258, -0.002455374 | [Historic England 1124138](https://historicengland.org.uk/listing/the-list/list-entry/1124138) grid TL3818400519 converts to 51.68643205,-0.00243962, independently matches [CAMRA coordinates and 2013 frontage photo](https://camra.org.uk/pubs/queens-arms-waltham-abbey-182229). Aerial verifies actual premises on east of Market Square; previous point was ~18 m northeast. Approximate 11 m façade, long rear range and flat right dormer, whitewash/red signs. No current standalone OSM polygon; precise roof rear extent inferred. |
| `pub-sun-inn-waltham-abbey` | 51.68675571, -0.001187491 | [Historic England 1306321](https://historicengland.org.uk/listing/the-list/list-entry/1306321) grid TL3827000556 converts to 51.68674337,-0.00118172, [CAMRA](https://camra.org.uk/pubs/sun-inn-waltham-abbey-182231) frontage photo and map, [conservation area appraisal p29](https://www.eppingforestdc.gov.uk/app/uploads/2019/01/Waltham-abbey-character-appraisal.pdf#page=29). Approx. 15 m wide with side lean-to, north-facing Georgian rendered facade, twin Doric pedimented doors, two gabled dormers, weatherboard rear; exact unobservable rear shape inferred. |
| `pub-crown-waltham-abbey` | 51.68766884, -0.00471989 | [CAMRA](https://camra.org.uk/pubs/crown-waltham-abbey-182228) map and 2013 photo, [operator](https://www.thecrownwalthamabbey.co.uk/), [Historic England 1124099](https://historicengland.org.uk/listing/the-list/list-entry/1124099). CAMRA's point demonstrably lands on current pub roof in imagery; HE legacy grid point ~30m away and is not used. Roughcast, sash windows, box dormer and tiled roof. Approximate 12.5 m visible frontage; no independent separate OSM building polygon. |
| `pub-angel-waltham-abbey` | 51.6868204, 0.000543 | [McMullen](https://www.mcmullens.co.uk/local-pub/angel/), [Town Council](https://www.walthamabbey-tc.gov.uk/business/the-angel), [CAMRA facade](https://camra.org.uk/pubs/angel-waltham-abbey-182268), [local conservation appraisal p31](https://www.eppingforestdc.gov.uk/app/uploads/2019/01/Waltham-abbey-character-appraisal.pdf#page=31). Yellow-stock brick, red banding, green glazed shopfronts and white sash windows. Existing point is on the building north of Sun Street; CAMRA entrance reference appears on pavement, so existing pin is retained. Approx. 16 m facade. |
| `pub-sultan-waltham-abbey` | 51.68458602, 0.00133941 | [OSM way 1010832027](https://www.openstreetmap.org/way/1010832027), centroid, irregular ~15×21 m footprint; [operator](https://thesultanpub.co.uk/), [CAMRA photo](https://camra.org.uk/pubs/sultan-waltham-abbey-182205), [Geograph 4795576](https://www.geograph.org.uk/photo/4795576). Brick hipped southern range, green sign and large window, rendered side upper storey, three prominent chimneys and porch, low annex. Existing Nearby entrance pin distinct from centre. |
| `historic-waltham-abbey-town-hall` | 51.68733795, -0.00448198 | [OSM way 541373925](https://www.openstreetmap.org/way/541373925) verified building centroid, ~23×12 m main civic block. [Town Council](https://www.walthamabbey-tc.gov.uk/), [conservation appraisal p31](https://www.eppingforestdc.gov.uk/app/uploads/2019/01/Waltham-abbey-character-appraisal.pdf#page=31), [local heritage list p2](https://www.eppingforestdc.gov.uk/app/uploads/2019/04/waltham-abbey-parish-locally-listed-buildings.pdf#page=2), [Geograph 5990592](https://commons.wikimedia.org/wiki/File:Town_Hall,_Highbridge_Street,_Waltham_Abbey_-_geograph.org.uk_-_5990592.jpg). 1904 red brick and terracotta Queen Anne Revival: arched left fanlight, balcony and central arched portal, tall central roof containing a circular oculus (not asserted clock), two gabled dormers. No national listing asserted. New public civic place uses actual OSM ID. |
| `historic-waltham-abbey-war-memorial` | 51.687054, 0.00927 | [War Memorials Online 255517](https://www.warmemorialsonline.org.uk/memorial/255517/) photograph, text and registry garden point. On former hospital site at Farm Hill Road/Honey Lane by Cobbins Brook. The observed broad stepped stone wall, central white memorial tablet, two heraldic side plaques and small dark cross distinguish it from a generic stone cross. Approx. 5×1 m, 2.3 m including cross; inscription strokes abstracted, no names invented. **Exact wall position/orientation unverified** (the tree canopy obscures it at aerial resolution), so the unchanged registry pin is garden-level. Image is 2001 estimate, not proof of current condition. |

The pub references verify current location/use, not opening hours. Aerial roof
interpretation was corroboration with the current publicly viewable Esri
World Imagery; no imagery or cartographic tiles are included in the repository.
The nearest highway bearings were computed from public OSM map data downloaded
30 Dec 2026. Parish layout and dense historic centre make normal-scale street
landmarks preferable to competing giant pubs. Known OSM polygon entities
(Welsh Harp, Town Hall, Sultan) use the precise `replaceFootprint` flag.
Other buildings do not suppress unverified neighbouring outlines.

## Integration

The source patch includes original PNGs, compact WebP map assets, exact custom
meshes, Nearby source record changes, artwork generator, local map registration
and configurations. Keep existing unrelated map geometry, scales and record
IDs. Recompute only Waltham Abbey where possible:
```
TOWNS=waltham-abbey node scripts/settle-places-map.js
node scripts/build-places-towns.js waltham-abbey
npm run regen:business-slugs
npm run regen:boot-places
python scripts/build_home_shapes.py
npm run build:places-map
```
Root integrator may choose a combined rebuild with other approved changes.
Do not run `build-pub-shapes.js` over these IDs: their custom meshes are
built by the dedicated Python source generator.

## Surveyed placement and actual map-engine clearance

The automatic town settle test attempted to shrink existing Abbey models, and
therefore its changes were discarded. Only the eight new models have durable
`surveyedSpot` / `settled` rows. The existing audited buildings retain exactly
their prior source/spot settings. New footprint positions are kept within
0–4 m of the public building/source location, and scale to the approximate
physical widths at the closest zoom. The geometry is unveiled only when its
road clearance and screen readability permit; Nearby records remain present.
The 11-zoom engine inspection sampled each model volume on a 24×24 grid.
No visible new model had land or railway overlap.

| Model | clearFrom | settled | actual close width m | max main/residential overlap visible | centre adjustment m |
|---|---:|---:|---:|---:|---:|
| pub-welsh-harp | 6.48 | 0.15 | 29.1 | 0.0% / 0.0% | 0.0 |
| pub-queens-arms-waltham-abbey | 3.24 | 0.8 | 10.9 | 6.6% / 0.3% | 4.0 |
| pub-sun-inn-waltham-abbey | 2.16 | 0.8 | 14.7 | 0.9% / 0.0% | 0.0 |
| pub-crown-waltham-abbey | 4.32 | 0.15 | 12.5 | 2.3% / 3.5% | 0.0 |
| pub-angel-waltham-abbey | 12.96 | 1 | 16.3 | 0.0% / 0.0% | 4.0 |
| pub-sultan-waltham-abbey | 3.24 | 0.15 | 17.4 | 6.2% / 7.8% | 2.0 |
| historic-waltham-abbey-town-hall | 6.48 | 1 | 24.1 | 3.0% / 0.0% | 0.0 |
| historic-waltham-abbey-war-memorial | 6.48 | 0.55 | 5.0 | 0.7% / 0.0% | 0.0 |

Angel is especially close-only because the existing District Museum sits
across the pedestrianised street; it is not given a misleading giant scale
to compete with that building. The narrow historic Queens Arms rear range
is inferred from the list description, and the two small visual shifts at
Queens Arms/Angel preserve their independent Nearby source points; Sultan
is shifted only 2 m within the building site.
