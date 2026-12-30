# Woodford Broadway, station shopping parades

Two architectural group pins, not shops/business listings:

- `manual/woodford-broadway-west` (west parade, model `historic-woodford-broadway-west`).
- `manual/woodford-broadway-east` (east parade, model `historic-woodford-broadway-east`).

Each mark is based on an interior point of its mapped range, with an independently
centered geometric model. The shapes preserve the two sweeping real curves on
the west entrance side of Woodford Station, opposite the car park, without
inventing individual businesses. The 3D facades are original illustrative art
(no photography reproduced), with red brick walls, white/cream trim, upper floor
oriels and contrasting shop fascias. The ground plans and modeled frontage
segments can be inspected in `scripts/woodford-broadway/footprints.json`; regenerate
the atlas, model and render sizes with `python scripts/build-woodford-broadway.py`.

References:
- London Borough of Redbridge, *Woodford Broadway Conservation Area Appraisal*
  (November 2013), sections 4.33–4.35 and 5.16–5.20, figures 23–24, 48–51:
  https://www.redbridge.gov.uk/media/fzsft3qd/woodford-broadway-character-appraisal.pdf
  (Edwardian curved shopping parades built c.1905, three storeys plus attics,
  plasterwork, sash and oriel windows, iron balconies, decorated cornices;
  simpler later additions and ad-hoc service extensions).
- 2024 photographic view of the western parade (Des Blenkinsopp):
  https://www.geograph.org.uk/photo/7753529 .
- John Davies's 2005 reference view:
  https://www.geograph.org.uk/photo/89520 .
- Building outlines from OpenStreetMap data, retrieved 2026-12-30 via
  https://api.openstreetmap.org/api/0.6/map?bbox=0.0305,51.6066,0.0375,51.6093
  (© OpenStreetMap contributors, ODbL,
  https://www.openstreetmap.org/copyright). Source IDs recorded in the JSON.
  Widths approximately 77 m west and 67 m east along the model axes. Heights
  approximate based on the cited storey count; rear glazing and roof
  arrangements are illustrative, not a measured survey.

The newer, separately named Jubilee Parade to the east of the railway is not
part of these two curved conservation-area parades. It remains as its actual
individual place pins/buildings; no invented footprints or retail identities.
