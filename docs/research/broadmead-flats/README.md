# Broadmead flats (Orchard Estate), Woodford

The estate comprises six twelve-storey blocks, by E. D. Mills & Partners, begun in 1966 according to [University of Edinburgh Tower Blocks UK](https://www.towerblock.eca.ed.ac.uk/node/56628.html). Liston Way and Coopersale Close are the larger slab blocks; Blenheim, Elizabeth, Lambourne and Sunset Courts are the smaller blocks.

The original 1988 photographs are archived by the [University of Edinburgh](https://datashare.ed.ac.uk/items/2c7ad165-fb94-48f9-97ba-3b578b94b543). Recent exterior references demonstrate their light grey concrete frames, regular rows of windows and dark balcony recesses, tall blank/stairwell end panels, stepped plan and flat roofs: [David Howard, 2019 Liston Way](https://www.geograph.org.uk/photo/6019096), [David Howard, 2021 Elizabeth Court](https://www.geograph.org.uk/photo/7029216), [David Howard, 2021 estate view](https://www.geograph.org.uk/photo/7028875), and [Robert Lamb, 2015 skyline](https://www.geograph.org.uk/photo/4445911).

Footprints in footprints.json are © OpenStreetMap contributors, ODbL, retrieved 30 December 2026 from https://api.openstreetmap.org/api/0.6/map?bbox=0.0365,51.5992,0.041,51.6025. The named ways are 220254283, 220254285 and 220254293; unnamed 220254287 is Liston Way, 220254291 has Elizabeth Court's address range and postcode, and the remaining larger 220254294 is Coopersale Close, whose IG8 7BQ postcode is independently confirmed by [Redbridge Choice Homes](https://www.ellcchoicehomes.org.uk/Data/Pub/PublicWebsite/ImageLibrary/Redbridge%2007.04.2025.pdf). The pins and headings are calculated from the footprints, not postcodes.

Heights in this model are the documented 12 storeys × an estimated 3 m floor-to-floor. Exact measured heights, colours of every panel, and individual rooftop plant are not independently established. The original illustrative textures are not copied photographs. These buildings are private residences, shown as exterior skyline landmarks, not visitor attractions or invitations to enter.

## Rendering and asset budget

The six models retain source footprint anchors and their relative proportions; horizontal enlargement is at most 1.25× at overview, ending by 36 CSS px per map unit, and only height is exaggerated 3× at overview, ending by 60 CSS px per map unit. Road-side visual offsets recede to the exact mapped centre as the roads narrow. Durable `surveyedSpot` rows preserve these settings across subsequent settle runs. No private interior or occupant information is included.

The per-file budgets are unchanged; total allowances increased solely for these six additional models: local +8 KiB, close local +32 KiB, shaped atlas +16 KiB, place icons +32 KiB. The resulting aggregate sizes are 1,186,608; 3,995,126; 16,561,178; and 1,898,260 bytes respectively.

Regeneration: `python scripts/build-broadmead-shapes.py`, `node scripts/generate-boot-places.js`, `node scripts/sync-homepage-counts.js`, `node scripts/build-places-towns.js woodford`, `node scripts/build-place-pictures.js`, `python scripts/build_home_shapes.py`, `npm run build:places-map`. The full local map/boot/icon regression suite plus two Broadmead-specific tests pass.
