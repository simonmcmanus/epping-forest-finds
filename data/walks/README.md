# Epping Forest walk research package

This package collects route data that can be considered for bringing into Epping Forest Finds.

## Contents

- `official-trails.geojson` — ten current route lines queried from the City of London public GIS service and converted to WGS84 GeoJSON.
- `additional-walks.json` — the Big Walk, its five published sections, London LOOP sections 19–20, Countrycare/Lee Valley routes, family trails and longer-distance route leads. These records include start markers and source links; most do not include surveyed geometry.
- `discovery-leads.json` — further route collections and leads found during research where the public page points to an app, leaflet or catalogue but does not expose enough route detail to safely import.
- `osm-routes.geojson` — four route relations covering the Big Walk, London LOOP sections 19–20 and the Essex Way from OpenStreetMap. These are ODbL-derived and include attribution metadata.
- `source-assets.json` — direct links to the publisher PDFs, guides and GPX download page found for individual walks, with the reuse status recorded for each link.
- `route-data.json` — one JSON object per requested walk. Reusable OSM routes contain ordered `[lat, lng]` points at roughly 35 m spacing; publisher-only walks have `route: []` and a permission reminder.
- `manifest.json` — counts, coordinate conventions, source endpoints and icon assignments.
- `icons/` — one icon file per walk record, copied from the existing Epping Forest Finds icon set. The per-walk filenames make the package self-contained without adding a new live icon registry.

## Coordinates and accuracy

GeoJSON coordinates use `[longitude, latitude]` as required by GeoJSON. Marker objects use explicit `latitude` and `longitude` fields. Official route markers are the first vertex returned by the public GIS route line. Additional-route markers are labelled with an `accuracy` value such as `public-transport-marker`, `published-address-geocode`, or `area-marker`.

Do not treat a source-page marker as the exact first step of a route. It is an arrival point suitable for a map card until the linked leaflet or GPX has been checked.

## Sources and reuse

The official route lines and metadata came from the City of London Corporation's public `COMPASS_Epping` ArcGIS service:

`https://www.mapping.cityoflondon.gov.uk/arcgis/rest/services/COMPASS_Epping/MapServer`

Additional route descriptions come from the City of London Corporation, Epping Forest Heritage Trust, Transport for London, the Ramblers/Inner London Ramblers and Epping Forest District Council's Visit Epping Forest/Countrycare pages. The package keeps source URLs instead of redistributing linked PDFs. Confirm current access, route status and reuse terms before publishing routes in the app.

The marker lookups use public map/place data where noted. Attribute OpenStreetMap contributors when using OSM-derived coordinates or geometry.

## Route-data reuse

The Countrycare, Heritage Trust, Ramblers, Go Jauntly and other publisher leaflets and GPX files are linked as sources but are not redistributed here. Their pages do not grant a blanket open-data licence; the Inner London Ramblers page explicitly states that its guidance is copyright and all rights reserved. Request permission before copying their exact maps or tracks into a public product.

The `osm-routes.geojson` file is derived from OpenStreetMap relations and is released under the Open Database License 1.0. Keep the attribution and licence notice when using it, and treat it as current OSM route geometry rather than an endorsement by the route publisher.

The source-assets file is deliberately link-only. The linked Countrycare, Heritage Trust, Ramblers, Go Jauntly, Discovering Britain and TRXO materials remain owned by their publishers; a link is not permission to copy the map artwork, written directions or GPX file.

## Research caveats

The current GIS service exposes Golden Hill and Warlies alongside Chestnut, Gifford Wood, Holly, Hornbeam, Lime, Oak, Rowan and Willow. Older official material also describes Beech Trail, but it was not returned by the current route-layer query, so it is included only as a legacy/unverified record.
