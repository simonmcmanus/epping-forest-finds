[out:json][timeout:90];
// Multipolygon relations are fetched apart from the way query (data/local-environment.overpassql).
// Their member ways and nodes come back only so scripts/regenerate_local_environment.py can
// assemble rings; they are relation members, never features in their own right.
(
  relation["natural"~"^(water|wetland)$"](51.545,-0.035,51.745,0.145);
  relation["water"](51.545,-0.035,51.745,0.145);
  relation["landuse"="reservoir"](51.545,-0.035,51.745,0.145);
  relation["leisure"="nature_reserve"](51.545,-0.035,51.745,0.145);
  relation["leisure"="garden"](51.545,-0.035,51.745,0.145);
  relation["leisure"="park"](51.545,-0.035,51.745,0.145);
  relation["leisure"="common"](51.545,-0.035,51.745,0.145);
  relation["natural"~"^(grassland|heath|scrub)$"](51.545,-0.035,51.745,0.145);
  relation["landuse"~"^(meadow|recreation_ground)$"](51.545,-0.035,51.745,0.145);
  relation["boundary"="protected_area"](51.545,-0.035,51.745,0.145);
  relation["designation"~"SSSI|Site of Special Scientific Interest|Local Nature Reserve|nature reserve|Ancient Woodland"](51.545,-0.035,51.745,0.145);
  relation["building"](51.610,0.000,51.710,0.090);
);
out body;
>;
out skel qt;
