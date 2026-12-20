# Story-led detail-field icons

This brief covers the small, non-action icons used beside factual fields in the
place-details prototype. It is intentionally separate from category artwork and
from functional controls such as Check, Open in Maps and Share.

## Approved baseline

`data/icons/detail/phone-professional.png` and
`data/icons/detail/hours-v1.png` are the approved visual references. They define
the family: one isolated subject, crisp transparent PNG, slate-blue outer form,
pale-blue inner face, restrained two-tone shading, and a silhouette that still
reads at roughly 24–28px.

All assets in this family are 256px PNGs with RGBA transparency. The generated
source renders were downsampled before being added to the repository so the
runtime never needs to ship the larger authoring renders.

## Inventory and field coverage

| Field key | Detail label | Prototype consumers | Icon subject | Asset |
| --- | --- | --- | --- | --- |
| `address` | Address / location | Restaurants, pubs, cafés, shops | Location pin | `data/icons/detail/address-v1.png` |
| `hours` | Opening hours | Restaurants, pubs, cafés, shops | Clock | `data/icons/detail/hours-v1.png` |
| `phone` | Phone | Restaurants, pubs, cafés, shops | Phone | `data/icons/detail/phone-professional.png` |
| `website` | Website | Restaurants, pubs, cafés, shops | Globe | `data/icons/detail/website-v1.png` |
| `record` | Record number | Veteran trees | Archival record card | `data/icons/detail/record-v1.png` |
| `register-match` | Register match / verification status | Veteran trees | Checked archival seal | `data/icons/detail/register-match-v1.png` |
| `source` | Source / organisation | Veteran trees, train stations, historic sites | Civic archive building | `data/icons/detail/source-v1.png` |
| `type` | Type / category | Waymarked trails, train stations, historic sites | Metadata tag | `data/icons/detail/type-v1.png` |
| `access` | Foot / access | Waymarked trails | Walking person | `data/icons/detail/access-v1.png` |
| `surface` | Surface | Waymarked trails | Path cross-section | `data/icons/detail/surface-v1.png` |
| `railway` | Railway / station | Train stations | Station and track | `data/icons/detail/railway-v1.png` |
| `distance` | Distance | Veteran trees and location context | Measured route | `data/icons/detail/distance-v1.png` |

The current prototype therefore has complete icon coverage for:

- businesses: address, hours, phone and website;
- veteran trees: record, register match, source and distance;
- waymarked trails: type, access and surface;
- train stations: type, railway and source; and
- historic sites: type and source.

Walk time remains text paired with distance and does not get a second clock
icon in this field family; the approved clock is reserved for business hours.

## Rendering brief

- Use one subject per square canvas with a generous transparent margin.
- Keep the two-tone slate/pale-blue treatment and soft internal modelling from
  the phone and clock references.
- Favour broad, semantically direct silhouettes over decorative detail; every
  mark must remain recognisable at 24px.
- Keep static facts visually neutral. These icons must not look like buttons,
  links, badges, or category chips.
- Do not add labels, numbers, logos, map scenery, cast shadows, halos, glows,
  or opaque backgrounds.
- Reuse the field key as the runtime lookup key so the same icon can be used by
  business, tree, trail, transport and historic detail renderers.

The generated prompt set is recorded in `docs/icon-review/prompts.json` under
the `detail-*` names. This is an asset/design handoff; production rendering can
wire these files after the Story-led detail layout is approved.
