# Priority artwork: Ancient House and Royal Gunpowder Mills

Research checked 28 December 2026. Both are specifically named reader requests despite being outside all current town polygons under the app's townForPoint algorithm. Retain old standalone paintings; add these building-specific elevations as new files. These are original illustrations, not third-party photographs or measured survey drawings. Public source links are supplied for review.

## Ancient House, Walthamstow

- Asset stem: `ancient-house`. Existing `ancient-house.png` remains unmodified.
- Subject: Grade II listed medieval former hall house, Nos. 2, 4, 6 and 8 Church Lane E17, at Orford Road; Historic England NHLE 1190795, NGR TQ 37862 89158.
- Building-level coordinate from public listing conversion approximately 51.5844, -0.0116. No named Ancient House record found in current `data/boot-places.json`; outside all nine current town borders. A new location needs authoritative source/confirmed mapping; no app data changed. Private residential conversion; do not imply visitor access.
- Front north / Church Lane. West crosswing has exposed close-studded oak framing and curved braces, projecting mullioned leaded window; east crosswing actually has white painted horizontal weatherboarding. This asymmetric authentic frontage differs from the former simplified painterly single. Old roof/brick stack and small central hall door retained.
- Side is **west**, facing Orford Road, not inferred east party-side; chimney and red brick lower storey with timber frame above are photo-backed. Rear south courtyard massing, cream ground-floor walls, small timber-framed gables and leaded glazing are conservative reconstruction from public courtyard photographs and listing; exact hidden fenestration is inferred.
- Sources:
  - https://historicengland.org.uk/listing/the-list/list-entry/1190795 (listing, NGR, frame, roof, crosswings)
  - https://www.walthamforest.gov.uk/sites/default/files/2024-09/ke26-walthamstow-village-conservation-area-appraisal.pdf (conservation appraisal, photograph after restoration, eastern wing weatherboarding)
  - https://livinglondonhistory.com/walthamstow-walk-an-ancient-house-and-a-sinking-cemetery/ (current front and Orford Road exterior)
  - https://www.londonpicturearchive.org.uk/view-item?i=148455 (west side view)
  - https://www.walthamstowmemories.net/html/Main/JimPaling.html (west side roofline and brick lower storey)
  - https://www.exploringgb.co.uk/blog/theancienthouselondon (courtyard photograph)
  - https://fullersbuilders.co.uk/the-ancient-house/ (restoration record)
  - https://gb.britishlistedbuildings.co.uk/101190795-the-ancient-house-hoe-street-ward/ (approximate coordinate derived from published listing grid, not a photo camera position)

## Royal Gunpowder Mills, incorporating mill L157, Waltham Abbey

- Asset stem: `gunpowder-mills`. Existing `gunpowder-mills.png` remains unmodified.
- Subject: Grade I publicly interpreted heritage exhibition building, Group C L157, NHLE 1140098; listing grid TL 37737 01167. This specific building best matches the roof and veranda massing of the existing loose single illustration. The new illustrated external elevations remove invented cupola/chimney from the old art and reflect the extant restoration.
- Exact existing canonical boot-places ID `manual/royal-gunpowder-mills-building-l157-group-c-incorporating-mills`, category historic, lat 51.69237 lon -0.00862. This agrees with the heritage listing coordinate (approx. 51.6924, -0.0086). Outside all nine current town polygons. The separate generic attraction `manual/royal-gunpowder-mills` is 51.69766, -0.00845 and should not be used as this building's position.
- L157 is a separate subject from L168 Engine House and Mechanics' Shop and Walthamstow Wetlands Engine House. Do not duplicate its sprite for these.
- The actual front is extremely long and low with a small central raised square brick section, low hipped slate roof, one arched window, a pair of low three-bay flanking wings, brick roof dividers, and modest low veranda. This is a public museum/external architectural illustration only; no operations or machinery are depicted. Side south and rear east show conservative exterior massing and visible historic brick/timber/slate features; precise rear windows/doors and cladding details are partly inferred from listed external architecture and conservation references.
- Sources:
  - https://historicengland.org.uk/listing/the-list/list-entry/1140098 (listing and building-level location)
  - https://www.baynesandmitchell.co.uk/wargm-l157.html (2024 restoration architect and exterior photos)
  - https://dnco.com/work/exhibition-design-for-royal-gunpowder-mills (restored exterior photo)
  - https://www.visitessex.com/whats-on/enjoy-the-royal-gunpowder-mills-p1991841 (full facade exterior photo)
  - https://commons.wikimedia.org/wiki/File:Incorporating_mill,_Royal_Gunpowder_Mills_-_geograph.org.uk_-_1364748.jpg (exterior from west)
  - https://britishlistedbuildings.co.uk/101140098-ministry-of-defence-building-l157-group-c-incorporating-mills-waltham-abbey (listing grid-to-coordinate cross check)
- Its very elongated footprint intentionally occupies only 58 px height at the common 488px front width; no artificial elevation compression. The rear has been normalized to the same silhouette height/footprint; independent side uses uniform scale relative to roof height. Use suitable real-world scale in map integration.

## Image validation
Six files 512 x 512 RGBA genuine alpha (0..255), clear foreground-only cutout, baseline y=480 for all. Ancient House shared height 307px; corresponding front/rear width 488/487px and side width 295px. L157 shared height 58px; front/rear width 488/487 and side width 236. No third-party photos committed.
