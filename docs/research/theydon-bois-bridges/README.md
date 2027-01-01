# Theydon Bois: two different pedestrian bridges

These are **separate bridges**. One is the public footpath crossing just south
of the station; the other is the station's internal platform footbridge.
Neither is the B172 Abridge Road vehicular bridge. No new place pin, invented
public access or station relocation is implied.

## Source positions and appearance

Source coordinates are centres of the mapped bridge decks, not postcode or
photographer locations. OSM data verified via the public API on 30 December 2026.

| model / asset prefix | OSM deck | centre | design |
| --- | --- | --- | --- |
| `bridge-theydon-bois-public` | [way 23326290](https://www.openstreetmap.org/way/23326290) | 51.6711152, 0.10298295 | Blue-grey steel X-braced truss with wire mesh parapets and open dog-legged stair flights descending north on each side. |
| `bridge-theydon-bois-platform` | [way 571670852](https://www.openstreetmap.org/way/571670852) | 51.67193675, 0.1033948 | Open cream diamond lattice sides, dark iron framing, shallow curved shoulders, steps along both platforms descending south. Fare-controlled station access, not a public through-route. |

The public bridge deck and approaches are OSM ways 23326290, 23326291 and
23326292. The station's main span is way 571670852, with the adjacent steps
and landings around ways 142169433, 142169439, 571670856 and 571670863.
Both stations' bridge centres are already on the map's smoothed railway
crossings at [42.21,-31.11] and [42.43,-31.94]. We retain those existing
positions, within the precision of the map. No coordinate inferred from a
photo.

Photographic sources (references only; no photo pixels reproduced):
- [Geograph 7119455, Central line, Theydon Bois](https://www.geograph.org.uk/photo/7119455),
  taken 2021: clear platform bridge white lattice and stairs.
- [Geograph 7119456, Theydon Bois Station](https://www.geograph.org.uk/photo/7119456),
  2021: the separate public blue-grey bridge looking down the platforms.
- [Wikimedia Commons, Theydon Bois stn look south2](https://commons.wikimedia.org/wiki/File:Theydon_Bois_stn_look_south2.JPG),
  2009: the uncapped lattice bridge curved shoulders and the open flights.
- [Riku's 2025 station visit](https://rikuforthrail.substack.com/p/ticking-off-theydon-bois):
  close public bridge steel X braces and mesh, and the historic station
  footbridge's surviving ironwork. The visible manufacturer plate reportedly
  dates to 1885; no date inscription is invented in the art.
- [Epping Forest District Council 2024 Station Hill event plan](https://eppingforest.moderngov.co.uk/documents/s118854/Event%20Management%20Plan%20and%20Site%20Plans%20-%20TEN%20land%20at%20Station%20Hill%20theydon%20Bois.pdf),
  p.20, confirms public crossing and dog-leg stairs by Station Hill.

Visual heights and fine structural details are illustrative, not a structural
survey; no assurance about current engineering condition or access is made.
OSM outline data © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).

## Implementation and renders

The original bridge geometry and source-specific dimensions live in
`places-map/src/station-footbridges.js`. The map uses real 3D bars, treads,
deck and parapets with gaps, so a train still passes below the central span.
The usual zoom fade and raised-town rail position still govern the bridges.
Generic other towns' bridges keep existing geometry and road exclusions.
The public bridge was previously hidden because the generic model's southward
stair overlapped Abridge Road; the surveyed model's stairs turn north and
the actual mesh road clearance is tested.

The four original transparent illustrations per bridge live under
`assets/towns/landmarks/`: full normal picture and front, side, back at
512×512 with a shared baseline/scale. Regenerate from the identical mesh
with `python scripts/build-theydon-bridge-art.py`. They are artwork/source
references; the actual map renders the same geometry live so it changes
with the railway's exaggerated scale, rather than billboarding the bridge.

Build the ordinary bundles: `npm run build:places-map`.

## Private station integration proposal (not applied to the draft)

The existing rendered platform pair was centred at map [42.10156, -30.72368],
about 125 m south of its surveyed centre. Its close-zoom northern end
stopped near the public crossing rather than at the historic overbridge.
The generic camera-avoidance rule shifted it because the station's own
large model otherwise overlapped it. Merely drawing the historic bridge
at the accurate source crossing leaves its steps unsupported.

The proposal anchors the pair to the midpoint of the centroids of
[OSM platform way 142169427](https://www.openstreetmap.org/way/142169427)
and [way 142169430](https://www.openstreetmap.org/way/142169430),
51.6718472507, 0.1033519405. It preserves the existing platform artwork,
width, length and route. The renderer projects this point onto the
same railway at [42.40534, -31.84849], and does so only if both platform
meshes remain clear of trains at every normal zoom. The stairs now land
inside those platform polygons.

The existing station building was about 176 m wide when first shown at
5.8x and still roughly 109 m wide at 12x. At these sizes its volume
intersected about 40% of the historic bridge's model vertices. The
mapped [station building way 142169454](https://www.openstreetmap.org/way/142169454)
measures approximately 19.5 m along its long axis by 11.4 m across
(PCA bounds of the 14 outer vertices, in metres). The existing pin
(51.671759, 0.103165) and station ID remain unchanged.

Only Theydon opts into a fixed real width of 19.5 m:
- `scale: 1` and original `turnDegrees: -24` retained;
- `realWidthMetres: 19.5, fixedRealWidth: true`, pointed size 1, bounce 0.15;
- prior spot `[42.076,-31.952,1,5.8,-0.103,-1.023,0.725]`;
- proposed `[42.166,-31.794,1,6.264,-0.103,-1.023,0.091]`;
- the independent visual position is about 15 m from the existing pin to
  stand behind the app's wider-than-life platforms; nearby pin untouched;
- rail visibility threshold includes the 1.08 hysteresis so the station
  never appears across an enlarged rail/platform corridor.

Existing landmark and station sizing rules are unmodified unless a model
explicitly sets the new fixed-real-width flag. Tests check the actual
station physical width through close zoom, both platform sites and stair
landings, unchanged pin, bridge's rail/road clearance and absence of
intersection between the station and the historic bridge's ironwork.
No change to any other station is proposed.

This is **unpublished**, for review and approval as one coherent bridge
and station proposal. The exact map source is the approved draft head
cf6f483c5084902dbc088fc705e8a94f041dee60.

## Actual WebGL visual verification

The first camera verification exposed an existing renderer defect: at the
street-level station view (282.257 pixels per map unit), the crossing geometry
was still cached from 22.333 ppu. The coarse town sight test failed because the
station is at its edge, keeping the railway bridges at the stale town scale.
Both footbridges were filtered out at slim=.409545 (fade=.010882); the road bridge
was visibly too large. The bridge refresh now considers visible crossing
locations even if the coarse town sight test fails. This is a rendering fix,
not a change to the source road location, width or bridge architecture.

An actual Chromium WebGL capture after the fix showed the historic cream
lattice deck across both station tracks, and the separate blue-grey public
bridge deck and legs. Geometry was built at ppu=282.257, slim=.058, fade=1.
The existing generic platform roof covers part of each historic stair flight;
this broader platform canopy detail has not been redesigned in this proposal.
The app also correctly resizes the existing Abridge Road bridge rather than
retaining its stale town-scale size. Three focused tests passed, including the
new visible-crossing refresh regression. The before/after images in the private
proposal archive are actual engine captures, not mock-ups.
