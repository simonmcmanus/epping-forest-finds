# Licensed tree data — research handoff, 22 December 2026

**For Claude:** these are source snapshots for a future implementation. No app data loader, rendering, offline cache, tree count, walk checkpoint or rewards have been changed. Do not merge this branch as an app feature. Review the intended behaviour and normal project spec/test workflow before integrating.

## 1. GLA public-realm trees — reusable under OGL v3

- Publisher: Greater London Authority; inventory collated by Greenspace Information for Greater London (GiGL) from boroughs and other public-realm managers. Source catalogue: https://data.london.gov.uk/dataset/london-public-realm-trees-2r45m (lists Open Government Licence v3 and the November 2025 file). Licence: https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/ . Credit GLA / GiGL and the source catalogue, with any more specific attribution required by the publisher. This is a filtered derivative, not an official fresh survey.
- Download: https://data.london.gov.uk/download/2r45m/e62a6a1f-390d-4193-ae32-3aabd9846f36/Borough_tree_list_2025Nov.csv . Source checked 2026-12-22; 208,790,582 bytes, 1,136,049 rows. Full original is intentionally not committed.
- `gla-redbridge-waltham-forest-2025-11.csv.gz`: gzip-compressed CSV containing all 93,705 source rows with borough Redbridge (47,309) or Waltham Forest (46,396). Native fields retained, plus derived `town_slugs` (semicolon-delimited; blank outside the four selected town borders). This retains records beyond the current borders so Claude can re-filter if borders change. Coordinates are lon/lat; all selected borough rows had numeric coordinates. The upstream `uniqueid` is a mapping identifier, not the council’s own management ID and not promised stable across releases.
- Fields include taxonomic and common species/genus names, maintainer, location type, age category, canopy, height and `girth_dbh` with upstream units. Some taxonomic species fields contain only a genus. Do not silently interpret `girth_dbh` as specifically girth or diameter without verifying the source definition, or interpret missing sizes as zero. Source locations can be old or imperfect. Location type is an inference, not necessarily ownership or walkable access; housing, schools and other sites can be inaccessible.

Current app borders at base commit `e844bd6f21c802a22a5bcb6f81b065e7b0b97fc5` (`data/towns.json`, ONS ward unions) yield:

| Town | GLA rows | Numeric trunk-size value |
| --- | ---: | ---: |
| Chingford | 18,429 | 15,736 |
| Woodford | 7,449 | 7,284 |
| Leytonstone | 6,134 | 6,025 |
| Wanstead | 5,022 | 4,993 |
| Total | 37,034 | 34,038 |

No duplicate `uniqueid` values or overlapping town memberships in this union; this does **not** establish distinct physical trees (e.g. possible overlaps with existing OSM or veteran registers). Location classification: 18,562 Highways, 6,267 Parks, 12,190 Other and 15 Housing. Review access and deduplicate spatially/across sources before adding findable tree pins. Do not call these protected, veteran or ancient trees on this basis. Essex district is outside this London source.

## 2. Waltham Forest protected trees — reusable existing Planning Data release

- Licence: Open Government Licence v3, confirmed in the [Planning Data tree dataset](https://www.planning.data.gov.uk/dataset/tree) and a [Waltham Forest entity](https://www.planning.data.gov.uk/entity/7002139081). Order dataset: https://www.planning.data.gov.uk/dataset/tree-preservation-order . Attribution: contains public sector information licensed under OGL v3; Crown copyright and database right (2026), London Borough of Waltham Forest via MHCLG Planning Data. Credit the specific source. This is not a definitive register; records change and the borough’s GIS officer is considering additional species data.
- `waltham-forest-tpo-tree-records.json`: 2,044 Waltham Forest tree entities across the borough, with official entity ID, tree reference, point/geometry, order reference, quality and entry/start/end fields. 12 lack point geometry. 893 point rows currently lie in Chingford, 265 in Leytonstone (includes ended rows; filter and verify before display). Four point rows have an order reference absent from the downloaded order dataset. Source: https://www.planning.data.gov.uk/entity.json?dataset=tree&organisation_entity=366 .
- `waltham-forest-tpo-orders.json`: 231 Waltham Forest order entities with the order reference, ID, source notes, date fields and documentation URL. Source: https://www.planning.data.gov.uk/entity.json?dataset=tree-preservation-order&organisation_entity=366 . Join on the order reference, not the point/entity identifier; preserve unmatched records with a clear status. Entry/start/end dates are publisher fields, not verified legal order dates. Do not infer species from the order reference; Alan Palmer is checking whether the council can share species keyed to the individual tree reference.
- Omitted address and UPRN fields because they are unnecessary for this research handoff. Do not use polygons as individual tree locations or invite access to private property. Keep this category distinct from the veteran tree register and ordinary public trees; no walk rewards or veteran count changes.

## 3. Sources not included — reuse not yet confirmed

- Epping Forest District Council sent a [public interactive TPO map](https://eppingforestdc.maps.arcgis.com/apps/webappviewer/index.html?id=fb2ac9ff4f834118b1e045552b10ae3b). Its [TPO Live View layer](https://services-eu1.arcgis.com/SDWAhoV6ICvQHz6h/arcgis/rest/services/TPO_Live_View/FeatureServer/5) returned 10,098 polygon features (not 10,098 confirmed individual trees). Attributes exposed: `OBJECTID`, `TPO_Reference`, `GlobalID`; no species, order date or status. Some sampled polygons were circular buffers, others irregular areas. The metadata did not specify a reuse licence; **no district TPO geometries or rows are included**. Wait for the council’s explicit licence and schedules; do not treat centroid as an exact tree point.
- Redbridge TPO dataset still under review; clarification sent, so no Redbridge protected-tree data added. GLA street/park data above is independently published under OGL.
- City of London Corporation Epping Forest team is considering the veteran/pollard request; no additional licensed dataset received. Do not overwrite the app’s existing register. Waltham Forest’s possible species spreadsheet and park inventory are also pending.

## Refresh and validation

`extract.py` is a standalone research script (Python 3.11+, standard library). Example, from repo root:

```sh
curl -fL 'https://data.london.gov.uk/download/2r45m/e62a6a1f-390d-4193-ae32-3aabd9846f36/Borough_tree_list_2025Nov.csv' -o /tmp/gla-trees.csv
python docs/research/tree-data-2026-12-22/extract.py --gla-csv /tmp/gla-trees.csv --towns data/towns.json --base-commit "$(git rev-parse HEAD)"
```

`coverage.json` contains counts and SHA-256 checksums for the source CSV, the uncompressed filtered CSV, the gzip snapshot and two Planning Data JSON files. Read the compressed CSV directly with Python `gzip.open(path, "rt", encoding="utf-8")` or unpack with `gzip -dk gla-redbridge-waltham-forest-2025-11.csv.gz`. The extract script regenerates the uncompressed CSV; re-compress with `gzip -n -c` if updating the snapshot. Planning Data queries retrieve pages until the API count is reached and reject duplicate entity IDs or incomplete responses. Source snapshots may change on rerun. Use current town polygons before production integration; keep source fields and derived membership separate. No app working set should include the entire 18 MB CSV; split/cap public-realm data by geographic chunk or viewport, use appropriate access filters and validate offline behaviour, stable IDs and rendering on mobile before shipping. No spec changes are required for this research-only handoff.
