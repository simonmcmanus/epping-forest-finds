# Epping Forest walk research package

This package collects route data that can be considered for bringing into Epping Forest Finds.

## Contents

- `official-trails.geojson` — ten current route lines queried from the City of London public GIS service and converted to WGS84 GeoJSON.
- `additional-walks.json` — the Big Walk, its five published sections, London LOOP sections 19–20, Countrycare/Lee Valley routes, family trails and longer-distance route leads. These records include start markers and source links; most do not include surveyed geometry.
- `discovery-leads.json` — further route collections and leads found during research where the public page points to an app, leaflet or catalogue but does not expose enough route detail to safely import.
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

## Research caveats

The current GIS service exposes Golden Hill and Warlies alongside Chestnut, Gifford Wood, Holly, Hornbeam, Lime, Oak, Rowan and Willow. Older official material also describes Beech Trail, but it was not returned by the current route-layer query, so it is included only as a legacy/unverified record.
