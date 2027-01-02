// Filter group definitions and all category/tag classification logic.
// No DOM or state dependencies — safe to load before the main script.
// `nouns` is [one, many]: how a counted category reads ("1 church", "4 food places"). Headings use `label`.

const FILTER_GROUPS = [
  {
    key: "nature",
    label: "Nature",
    icon: "nature",
    nouns: ["nature spot", "nature spots"],
    subfilters: [
      { key: "trees", label: "Trees", icon: "tree", title: "trees", nouns: ["tree", "trees"] },
      { key: "cows", label: "Cows", icon: "cow", title: "cows", nouns: ["cow", "cows"] },
      { key: "ponds_streams", label: "Ponds & streams", icon: "ponds", title: "ponds and streams", nouns: ["pond or stream", "ponds & streams"] },
    ],
  },
  {
    key: "food",
    label: "Food",
    icon: "food",
    nouns: ["food place", "food places"],
    subfilters: [
      { key: "pubs", label: "Pubs & bars", icon: "beer", title: "pubs and bars", nouns: ["pub or bar", "pubs & bars"] },
      { key: "restaurants", label: "Restaurants", icon: "restaurant", title: "restaurants", nouns: ["restaurant", "restaurants"] },
      { key: "cafes", label: "Cafés", icon: "cafe", title: "cafés", nouns: ["café", "cafés"] },
      { key: "shops", label: "Shops", icon: "shop", title: "shops", nouns: ["shop", "shops"] },
    ],
  },
  {
    key: "transport",
    label: "Transport",
    icon: "bus",
    nouns: ["transport stop", "transport stops"],
    subfilters: [
      { key: "bus", label: "Bus stops", icon: "bus", title: "bus stops", nouns: ["bus stop", "bus stops"] },
      { key: "underground", label: "Underground", icon: "underground", title: "Underground stations", nouns: ["Underground station", "Underground stations"] },
      { key: "national_rail", label: "National Rail", icon: "national-rail", title: "National Rail / overground stations", nouns: ["National Rail station", "National Rail stations"] },
      { key: "parking", label: "Car parks", icon: "landmark-parking", title: "car parks", nouns: ["car park", "car parks"] },
    ],
  },
  {
    key: "history",
    label: "History",
    icon: "blue-plaques",
    nouns: ["history site", "history sites"],
    subfilters: [
      { key: "historic", label: "Historic sites", icon: "historic", title: "historic sites", nouns: ["historic site", "historic sites"] },
      { key: "plaques", label: "Plaques", icon: "blue-plaques", title: "plaques", nouns: ["plaque", "plaques"] },
      { key: "monuments", label: "Monuments", icon: "landmark-monument", title: "monuments and memorials", nouns: ["monument", "monuments"] },
      { key: "ww2", label: "WWII sites", icon: "wwII", title: "WWII sites", nouns: ["WWII site", "WWII sites"] },
    ],
  },
  {
    key: "locations",
    label: "Locations",
    icon: "pin",
    nouns: ["location", "locations"],
    subfilters: [
      { key: "churches", label: "Churches", icon: "church", title: "churches", nouns: ["church", "churches"] },
      { key: "education", label: "Education", icon: "education", title: "educational institutions", nouns: ["educational institution", "educational institutions"] },
      { key: "medicine", label: "Medical sites", icon: "medicine", title: "medical sites", nouns: ["medical site", "medical sites"] },
      { key: "campsites", label: "Campsites", icon: "campsite", title: "campsites", nouns: ["campsite", "campsites"] },
      { key: "courts", label: "Courts", icon: "landmark-museum", title: "courts", nouns: ["court", "courts"] },
      { key: "gyms", label: "Gyms", icon: "walking-large", title: "gyms", nouns: ["gym", "gyms"] },
      { key: "leisure", label: "Leisure", icon: "landmark-picnic", title: "leisure attractions", nouns: ["leisure attraction", "leisure attractions"] },
    ],
  },
  {
    key: "stories",
    label: "Stories",
    icon: "stories",
    nouns: ["story", "stories"],
    subfilters: [
      { key: "legends", label: "Legends", icon: "ghost", title: "legends and folklore", nouns: ["legend", "legends"] },
      { key: "literature", label: "Literature", icon: "literature", title: "literature", nouns: ["literary location", "literary locations"] },
      { key: "film_tv", label: "Film & TV", icon: "film", title: "film and TV locations", nouns: ["film or TV location", "film or TV locations"] },
      { key: "art", label: "Art", icon: "art", title: "art", nouns: ["art location", "art locations"] },
    ],
  },
  // Events is its own group on the Events icon. Walks are not a category: they are a list (js/walks.js) on the walks page and a
  // town's Walks tab, never a chip in the rail (the "walks" filter key below is internal state for those views only).
  {
    key: "events",
    label: "Events",
    icon: "event",
    nouns: ["event", "events"],
    subfilters: [
      { key: "events", label: "Events", icon: "event", title: "events", nouns: ["event", "events"] },
    ],
  },
];

const FILTER_GROUPS_BY_KEY = new Map(FILTER_GROUPS.map((group) => [group.key, group]));
const FILTER_SUBFILTERS = FILTER_GROUPS.flatMap((group) =>
  group.subfilters.map((subfilter) => ({ ...subfilter, groupKey: group.key, groupLabel: group.label }))
);
const FILTER_SUBFILTERS_BY_KEY = new Map(FILTER_SUBFILTERS.map((subfilter) => [subfilter.key, subfilter]));
const ALL_OVERVIEW_FILTER_KEYS = new Set(FILTER_SUBFILTERS.map((subfilter) => subfilter.key));
// The internal "walks" filter key (the walks page and a town's Walks tab) is a beta feature: setWalksFilterAvailable(false) takes it
// out of the key lookups, setWalksFilterAvailable(true) puts it back. It is never listed in a group, so no rail shows it.
const WALKS_SUBFILTER = { key: "walks", label: "Walks", icon: "walks-waymarked", title: "walks", nouns: ["walk", "walks"] };
const WALKS_FLAT_SUBFILTER = { ...WALKS_SUBFILTER, groupKey: "events", groupLabel: "Events" };
function setWalksFilterAvailable(on) {
  const has = FILTER_SUBFILTERS_BY_KEY.has("walks");
  if (on === has) return false;
  if (on) {
    FILTER_SUBFILTERS_BY_KEY.set("walks", WALKS_FLAT_SUBFILTER);
    ALL_OVERVIEW_FILTER_KEYS.add("walks");
  } else {
    FILTER_SUBFILTERS_BY_KEY.delete("walks");
    ALL_OVERVIEW_FILTER_KEYS.delete("walks");
  }
  return true;
}
setWalksFilterAvailable(true);

// Base layers (paths, hydrology, nature designations, buildings) are always visible
const LAYER_FILTER_KEYS = new Set([]);
// The chips that list walks rather than places, trees, cows or water: never a point filter (no map pins, no nearest entry).
const WALK_FILTER_KEYS = new Set(["walks"]);
const TREE_FILTER_KEYS = new Set(["trees"]);
const COW_FILTER_KEYS = new Set(["cows"]);
const PATH_FILTER_KEYS = new Set([]);
const WATER_FILTER_KEYS = new Set(["ponds_streams"]);
const PLACE_FILTER_KEYS = new Set(
  FILTER_SUBFILTERS.map((subfilter) => subfilter.key).filter(
    (key) => !LAYER_FILTER_KEYS.has(key) && !WALK_FILTER_KEYS.has(key) && !TREE_FILTER_KEYS.has(key) &&
             !COW_FILTER_KEYS.has(key) && !PATH_FILTER_KEYS.has(key) && !WATER_FILTER_KEYS.has(key)
  )
);

// The order the map, the Nearby list and the search results pick a place's
// icon in: first match wins. The specific buckets lead, so a blue plaque
// draws as a plaque rather than picking up whatever topic it also happens to
// be tagged with -- Jacob Epstein's plaque is tagged `art`, and it drew an
// artist's palette until `blue_plaques` got here.
const PLACE_FILTER_PRIORITY = [
  "events",
  "pubs", "restaurants", "cafes", "shops",
  "bus", "underground", "national_rail", "parking",
  "blue_plaques", "plaques", "ww2",
  "churches", "education", "medicine", "campsites", "courts", "gyms", "leisure",
  "legends", "literature", "film_tv", "art",
];

// What a folklore place is *about* rather than what it is. No filter chip
// offers these, so nothing reached them and crown, celebrities, science,
// politics and social-history sat in the registry undrawn while their places
// fell past every rule into the broad `historic` bucket and all drew the same
// castle. They go after landmarkIconSlug -- ahead of it, a viewpoint tagged
// `science` would stop being a viewpoint -- and before the buckets.
// Most specific first: `social_history` is the vaguest and goes last, or it
// swallows the places that are really about politics.
const PLACE_FILTER_TOPIC_PRIORITY = [
  "royal", "celebrity_association", "science", "politics", "theatre", "social_history",
];

// Buckets, not kinds of place: each covers several things the icon set draws
// differently, so swept with the rest they would flatten the distinction.
// `historic` matches anything with a historic flavour at all and would hand
// an archaeological site or a museum its generic castle instead of their own
// amphora or portico; `monuments` is labelled "monuments and memorials" and
// would give all 50 war memorials the standing-stone monument. Both are held
// back until landmarkIconSlug has had its say, and still catch anything the
// tags do not name.
const PLACE_FILTER_FALLBACK_PRIORITY = ["monuments", "historic"];

// How a place gets its pin: the specific filters, then the tag rules, then
// the broad buckets. The renderer, scripts/icon-audit.js and the tests all
// call this rather than restating the order, so the audit cannot drift from
// what the map actually draws. Returns null for a place with no artwork,
// which the renderer draws as a glyph in the pointer instead.
function placeIconSlug(place) {
  const fromFilters = (keys) => {
    for (const filterKey of keys) {
      if (!matchesPlaceFilter(place, filterKey)) continue;
      const slug = filterKindIconSlug(filterKey);
      if (slug && iconPath(slug)) return slug;
    }
    return null;
  };

  const specific = fromFilters(PLACE_FILTER_PRIORITY);
  if (specific) return specific;

  const byTag = landmarkIconSlug(place);
  if (byTag && iconPath(byTag)) return byTag;

  return fromFilters(PLACE_FILTER_TOPIC_PRIORITY)
    || fromFilters(PLACE_FILTER_FALLBACK_PRIORITY);
}

// The category graphic shared by map pointers and Nearby rows. Transport roundels
// use the vector equivalent on canvas; DOM rows use the matching registered artwork.
function placePointerIconSlug(place) {
  if (isPubCategory(place)) return "beer";
  if (isCafeCategory(place)) return "cafe";
  if (isShopCategory(place)) return "shop";
  if (isTransportCategory(place)) {
    const type = getTransportType(place);
    if (type === "parking") return "landmark-parking";
    if (type === "underground") return "underground";
    if (type === "national_rail") return "national-rail";
    return "bus";
  }
  return placeIconSlug(place);
}

// The places that have a painting of their own (the landmarks of the 3D Places map), by the address a landmark opens there: the
// picture, data/icons/places/<id>.webp, and what of it fills a pin's face where that is not all of it, as left, top, right and bottom
// in hundredths. Written from places-map/src/monuments.js by `npm run icons:places`; never by hand.
// <place-paintings>
const PLACE_PAINTINGS = {
  "/nearby#place=id:node/3590858249": ["churchill", 0, 0, 100, 68],
  "/find/all-saints-woodford-wells/": ["church-all-saints"],
  "/find/st-john-the-baptist-cm16/": ["church-epping"],
  "/find/st-mary-the-virgin-theydon-bois/": ["church-theydon-bois"],
  "/find/holy-innocents-high-beach/": ["church-high-beach"],
  "/find/st-john-the-baptist-ig10/": ["church-loughton"],
  "/find/st-john-the-baptist-buckhurst-hill/": ["church-buckhurst-hill"],
  "/find/all-saints-the-old-church/": ["church-chingford", 0, 0, 92, 100],
  "/nearby#place=id:manual/st-marys-south-woodford": ["church-woodford"],
  "/find/st-mary-the-virgin-e11/": ["church-wanstead"],
  "/find/st-john-the-baptist-leytonstone/": ["church-leytonstone"],
  "/nearby#place=id:queen-elizabeths-hunting-lodge": ["hunting-lodge"],
  "/nearby#place=id:manual/lopping-hall": ["lopping-hall"],
  "/find/kings-oak-hotel-2009/": ["pub-kings-oak", 8, 0, 90, 100],
  "/nearby#place=id:node/3235187235": ["obelisk"],
  "/nearby#place=id:way/448319488": ["arabin-house"],
  "/nearby#place=id:way/122135243": ["copped-hall"],
  "/nearby#place=id:way/109883852": ["temple"],
  "/nearby#place=id:manual/the-ancient-house": ["ancient-house"],
  "/nearby#place=id:manual/waltham-forest-town-hall": ["walthamstow-town-hall", 24, 0, 76, 100],
  "/nearby#place=id:manual/walthamstow-wetlands-engine-house": ["engine-house", 0, 0, 88, 100],
  "/find/parish-church-of-st-mary-s/": ["church-walthamstow", 0, 0, 80, 100],
  "/nearby#place=id:manual/the-water-house-william-morris-gallery": ["william-morris-gallery"],
  "/find/parish-church-of-st-mary-the-virgin-293623/": ["church-leyton", 0, 0, 80, 100],
  "/nearby#place=id:folklore-218": ["leyton-town-hall"],
  "/find/waltham-abbey-church-church-of-the-holy-cross-and-st-lawrence/": ["church-waltham-abbey", 0, 0, 78, 100],
  "/nearby#place=id:manual/abbey-gateway": ["abbey-gateway"],
  "/nearby#place=id:manual/royal-gunpowder-mills-building-l157-group-c-incorporating-mills": ["gunpowder-mills", 14, 0, 80, 100],
  "/nearby#place=id:folklore-46": ["butlers-retreat"],
  "/nearby#place=id:manual/coopersale-hall": ["coopersale-hall"],
  "/nearby#place=id:manual/coopersale-house": ["coopersale-house"],
  "/nearby#place=id:folklore-63": ["corbett-theatre"],
  "/nearby#place=id:node/1373671404": ["debden-house"],
  "/nearby#place=id:manual/epping-forest-district-museum": ["epping-forest-district-museum"],
  "/nearby#place=id:relation/12024223": ["ripley-grange", 38, 0, 100, 100],
  "/nearby#place=id:manual/snaresbrook-crown-court": ["snaresbrook-crown-court", 22, 0, 78, 100],
  "/nearby#place=id:manual/theydon-hall": ["theydon-hall"],
  "/nearby#place=id:node/3432300477": ["wanstead-grotto"],
  "/nearby#place=id:node/6353329614": ["station-loughton", 10, 0, 90, 100],
  "/find/aldersbrook-baptist-church/": ["church-aldersbrook-baptist-church"],
  "/find/all-saints-church-of-england-highams-park/": ["church-all-saints-church-of-england-highams-park"],
  "/find/church-of-all-saints-111168/": ["church-all-saints-epping-upland"],
  "/find/church-of-all-saints-169440/": ["church-all-saints-theydon-garnon"],
  "/find/buckhurst-hill-baptist-church/": ["church-buckhurst-hill-baptist"],
  "/find/cann-hall-masjid/": ["church-cann-hall-masjid"],
  "/find/cann-hall-methodist-church/": ["church-cann-hall-methodist-church"],
  "/find/christ-church/": ["church-christ-church"],
  "/find/double-edge-church/": ["church-double-edge-church"],
  "/find/epping-friends-meeting-house/": ["church-epping-friends"],
  "/find/epping-urc-church/": ["church-epping-urc-church"],
  "/find/gilwell-park-synagogue/": ["church-gilwell-synagogue"],
  "/find/gospel-generation/": ["church-gospel-generation"],
  "/find/grove-hill-evangelical-church/": ["church-grove-hill-evangelical-church"],
  "/find/hermon-hill-methodist-church/": ["church-hermon-hill-methodist-church"],
  "/find/holy-trinity-with-st-augustine/": ["church-holy-trinity-with-st-augustine"],
  "/find/chapel-ilford-hospital-of-st-mary-and-st-thomas-of-canterbury/": ["church-ilford-hospital-chapel"],
  "/find/the-immaculate-conception/": ["church-immaculate-conception"],
  "/find/international-pentecostal-city-mission/": ["church-international-pentecostal-city-mission"],
  "/find/leytonstone-methodist-church/": ["church-leytonstone-methodist-church"],
  "/find/leytonstone-mosque/": ["church-leytonstone-mosque"],
  "/find/loughton-baptist-church/": ["church-loughton-baptist"],
  "/find/loughton-methodist-church/": ["church-loughton-methodist"],
  "/find/midnight-chapel/": ["church-midnight-chapel"],
  "/find/moreia-leytonstone/": ["church-moreia-leytonstone"],
  "/find/our-lady-and-st-george/": ["church-our-lady-and-st-george"],
  "/find/our-lady-of-lourdes-church/": ["church-our-lady-of-lourdes-church"],
  "/find/qurani-murkuz/": ["church-qurani-murkuz"],
  "/find/saint-anne-line-roman-catholic-church/": ["church-saint-anne-line-roman-catholic-church"],
  "/find/saint-thomas-upshire/": ["church-saint-thomas-upshire"],
  "/find/salway-evangelical-church/": ["church-salway-evangelical-church"],
  "/find/shern-hall-methodist-church/": ["church-shern-hall-methodist-church"],
  "/find/shree-nathji-sanatan/": ["church-shree-nathji-sanatan"],
  "/find/st-andrew-s-church/": ["church-st-andrew-s-church"],
  "/find/church-of-st-barnabas-and-st-james-the-greater/": ["church-st-barnabas-st-james"],
  "/find/st-edmund-of-canterbury/": ["church-st-edmund-of-canterbury"],
  "/find/st-elisabeth-buckhurst-hill/": ["church-st-elisabeth"],
  "/find/st-gabriel-s-church/": ["church-st-gabriel-s-church"],
  "/find/st-james-united-reformed-church/": ["church-st-james-urc"],
  "/find/st-margaret-with-saint-columba/": ["church-st-margaret-with-saint-columba"],
  "/find/st-mary-the-virgin-ig10/": ["church-st-mary-loughton"],
  "/find/church-of-st-mary-of-eton-with-st-augustine/": ["church-st-mary-of-eton"],
  "/find/st-nicholas-chapel/": ["church-st-nicholas-chapel"],
  "/find/st-peter-in-the-forest/": ["church-st-peter-in-the-forest"],
  "/find/st-peter-s-and-st-paul-s/": ["church-st-peter-s-and-st-paul-s"],
  "/find/st-stephen-buckhurst-hill/": ["church-st-stephen-buckhurst-hill"],
  "/find/st-thomas-of-canterbury-church/": ["church-st-thomas-woodford"],
  "/find/sukkat-shalom-reform-synagogue/": ["church-sukkat-shalom-reform-synagogue"],
  "/find/the-cornerstone-st-catherine-and-st-paul/": ["church-the-cornerstone-st-catherine-and-st-paul"],
  "/find/the-salvation-army/": ["church-the-salvation-army"],
  "/find/theydon-bois-baptist-church/": ["church-theydon-baptist"],
  "/find/trinity-church-loughton/": ["church-trinity-loughton"],
  "/find/united-free-church/": ["church-united-free"],
  "/find/wanstead-baptist-church/": ["church-wanstead-baptist-church"],
  "/find/wanstead-quaker-meeting-house/": ["church-wanstead-quaker-meeting-house"],
  "/find/wanstead-united-reformed-church/": ["church-wanstead-united-reformed-church"],
  "/find/wesleyan-christian-centre/": ["church-wesleyan-christian-centre"],
  "/find/woodford-methodist-church/": ["church-woodford-methodist"],
  "/find/woodford-spiritualist-church/": ["church-woodford-spiritualist-church"],
  "/find/the-auctioneer/": ["pub-auctioneer"],
  "/find/bald-faced-stag/": ["pub-bald-faced-stag"],
  "/find/the-belgian-brewer-epping/": ["pub-belgian-brewer-epping"],
  "/find/the-bell/": ["pub-bell-leytonstone"],
  "/find/the-black-lion/": ["pub-black-lion-epping"],
  "/find/blakesley-arms/": ["pub-blakesley-arms"],
  "/find/break-lounge/": ["pub-break-lounge"],
  "/find/the-bull-e11/": ["pub-bull-wanstead"],
  "/find/carpenters-arms/": ["pub-carpenters-arms"],
  "/find/the-castle-e17/": ["pub-castle-e17"],
  "/find/chop-shop-tavern/": ["pub-chop-shop-tavern"],
  "/find/the-county-arms/": ["pub-county-arms"],
  "/find/the-cuckfield/": ["pub-cuckfield"],
  "/find/the-dovecote/": ["pub-dovecote"],
  "/find/duke-of-wellington/": ["pub-duke-of-wellington"],
  "/find/the-duke/": ["pub-duke-wanstead"],
  "/find/epping-roof-garden/": ["pub-epping-roof-garden"],
  "/find/the-european/": ["pub-european"],
  "/find/fishers-green-sailing-club/": ["pub-fishers-green-sailing-club"],
  "/find/the-forest-gate-inn/": ["pub-forest-gate-inn"],
  "/find/forest-tavern/": ["pub-forest-tavern"],
  "/find/fox-and-hounds/": ["pub-fox-and-hounds"],
  "/find/frenford-club/": ["pub-frenford-club"],
  "/find/gardeners-arms/": ["pub-gardeners-arms"],
  "/find/the-garnon-bushes/": ["pub-garnon-bushes"],
  "/find/george-and-dragon/": ["pub-george-dragon-epping"],
  "/find/the-george-and-dragon/": ["pub-george-dragon-wanstead"],
  "/find/the-golden-fleece/": ["pub-golden-fleece"],
  "/find/gravity-well-taproom/": ["pub-gravity-well-taproom"],
  "/find/greene-man/": ["pub-greene-man"],
  "/find/gunmakers-arms/": ["pub-gunmakers-arms"],
  "/find/hair-of-the-dog/": ["pub-hair-of-the-dog"],
  "/find/holly-tree/": ["pub-holly-tree"],
  "/find/the-hollybush/": ["pub-hollybush-loughton"],
  "/find/the-horse-and-well/": ["pub-horse-and-well"],
  "/find/king-william-iv/": ["pub-king-william-iv"],
  "/find/the-kings-head/": ["pub-kings-head"],
  "/find/the-larkshall/": ["pub-larkshall"],
  "/find/leytonstone-ex-servicemens-club/": ["pub-leytonstone-ex-servicemens-club"],
  "/find/leytonstone-tavern/": ["pub-leytonstone-tavern"],
  "/find/linkside-lawn-tennis-club/": ["pub-linkside-lawn-tennis-club"],
  "/find/lokkum-of-woodford/": ["pub-lokkum-of-woodford"],
  "/find/the-monkhams/": ["pub-monkhams"],
  "/find/nightingale-on-the-green/": ["pub-nightingale-on-the-green"],
  "/find/the-nightingale/": ["pub-nightingale"],
  "/find/the-north-star/": ["pub-north-star"],
  "/find/o-neill-s/": ["pub-oneills"],
  "/find/the-old-crown/": ["pub-old-crown"],
  "/find/the-plume-of-feathers/": ["pub-plume-of-feathers"],
  "/find/prince-of-wales/": ["pub-prince-of-wales-leyton"],
  "/find/the-queen-elizabeth/": ["pub-queen-elizabeth"],
  "/find/queen-victoria/": ["pub-queen-victoria"],
  "/find/the-raglan/": ["pub-raglan"],
  "/find/railway-bar-and-grill/": ["pub-railway-bar-grill"],
  "/find/railway-bell/": ["pub-railway-bell"],
  "/find/railway-tavern/": ["pub-railway-tavern"],
  "/find/the-red-lion/": ["pub-red-lion"],
  "/find/the-royal-forest/": ["pub-royal-forest"],
  "/find/the-royal-oak-e4/": ["pub-royal-oak-e4"],
  "/find/the-royal-oak-ig8/": ["pub-royal-oak-ig8"],
  "/find/rusty-bike/": ["pub-rusty-bike"],
  "/find/slug-and-lettuce/": ["pub-slug-and-lettuce"],
  "/find/the-800-club/": ["pub-the-800-club"],
  "/find/the-bull-cm16/": ["pub-the-bull-cm16"],
  "/find/the-castle-702963/": ["pub-the-castle-woodford"],
  "/find/the-cricketers/": ["pub-the-cricketers"],
  "/find/the-forest-gate-hotel/": ["pub-the-forest-gate-hotel"],
  "/find/the-foresters-arms/": ["pub-the-foresters-arms"],
  "/find/the-george/": ["pub-the-george"],
  "/find/the-horseshoes/": ["pub-the-horseshoes"],
  "/find/the-loughton-club/": ["pub-the-loughton-club"],
  "/find/the-owl/": ["pub-the-owl"],
  "/find/the-plough-e4/": ["pub-the-plough-e4"],
  "/find/the-queen-s-head/": ["pub-the-queen-s-head"],
  "/find/the-rookwood-village/": ["pub-the-rookwood-village"],
  "/find/the-stag-and-lantern/": ["pub-the-stag-and-lantern"],
  "/find/the-three-colts/": ["pub-the-three-colts"],
  "/find/the-theydon-oak/": ["pub-theydon-oak"],
  "/find/toby-carvery-e11/": ["pub-toby-carvery-e11"],
  "/find/the-travellers-friend/": ["pub-travellers-friend"],
  "/find/united-services-chingford-club/": ["pub-united-services-chingford-club"],
  "/find/the-victoria-tavern/": ["pub-victoria-tavern"],
  "/find/the-walnut-tree/": ["pub-walnut-tree"],
  "/find/walthamstow-cricket-and-lawntennis-club/": ["pub-walthamstow-cricket-and-lawntennis-club"],
  "/find/wanstead-house-community-assoc/": ["pub-wanstead-house-community-assoc"],
  "/find/the-warren-wood/": ["pub-warren-wood"],
  "/find/william-the-conqueror/": ["pub-william-the-conqueror"],
  "/find/william-the-fourth/": ["pub-william-the-fourth"],
  "/find/the-woodbine-inn/": ["pub-woodbine-inn"],
  "/find/woodford-wells-cricket-and-lawn-tennis-club/": ["pub-woodford-wells-club"],
  "/nearby#place=id:node/1950186711": ["station-epping"],
  "/nearby#place=id:node/6353325014": ["station-theydon-bois"],
  "/nearby#place=id:node/3076573917": ["station-debden"],
  "/nearby#place=id:node/3076573914": ["station-buckhurst-hill"],
  "/nearby#place=id:node/3076574238": ["station-roding-valley"],
  "/nearby#place=id:node/6353333968": ["station-woodford"],
  "/nearby#place=id:node/4860750355": ["station-south-woodford"],
  "/nearby#place=id:node/1586683103": ["station-snaresbrook"],
  "/nearby#place=id:node/6486933492": ["station-wanstead"],
  "/nearby#place=id:node/34595046": ["station-redbridge"],
  "/nearby#place=id:node/5183791821": ["station-leytonstone"],
  "/nearby#place=id:node/1742846162": ["station-leytonstone-high-road"],
  "/nearby#place=id:node/6367227349": ["station-leyton"],
  "/nearby#place=id:node/6997668561": ["station-leyton-midland-road"],
  "/nearby#place=id:node/6543594082": ["station-wood-street"],
  "/nearby#place=id:node/6391246144": ["station-walthamstow-central"],
  "/nearby#place=id:node/25316887": ["station-walthamstow-queens-road"],
  "/nearby#place=id:node/6997675368": ["station-chingford"],
  "/nearby#place=id:node/6997680159": ["station-highams-park"],
  "/find/epping-forest-community-church/": ["church-epping-forest-community-church"],
  "/find/forest-hall/": ["church-forest-hall"],
  "/find/kings-road-baptist-church-chingford/": ["church-kings-road-baptist-church-chingford"],
  "/find/north-chingford-methodist-church/": ["church-north-chingford-methodist-church"],
  "/find/our-lady-of-grace-and-st-teresa/": ["church-our-lady-of-grace-and-st-teresa"],
  "/find/saint-andrew/": ["church-saint-andrew"],
  "/find/sewardstone-evangelical-church/": ["church-sewardstone-evangelical-church"],
  "/find/st-anne-s/": ["church-st-anne-s"],
  "/find/winchester-road-methodist-church/": ["church-winchester-road-methodist-church"],
  "/find/roman-catholic-chapel/": ["church-roman-catholic-chapel"],
  "/find/gilwell-mosque/": ["church-gilwell-mosque"],
  "/find/robin-hood/": ["restaurant-robin-hood"],
  "/find/miller-and-carter-cm16/": ["restaurant-miller-and-carter-cm16"],
  "/find/bakers-arms/": ["restaurant-bakers-arms"],
  "/find/haywards/": ["restaurant-haywards"],
  "/find/primo-piatto/": ["restaurant-primo-piatto"],
  "/find/tandoor-at-the-chambers/": ["restaurant-tandoor-at-the-chambers"],
  "/find/original-tea-hut/": ["cafe-original-tea-hut"],
  "/find/wanstead-tea-hut/": ["cafe-wanstead-tea-hut"],
  "/nearby#place=id:manual/aldersbrook-library": ["historic-aldersbrook-library"],
  "/nearby#place=id:manual/buckhurst-hill-library": ["historic-buckhurst-hill-library"],
  "/nearby#place=id:manual/hale-end-library": ["library-hale-end"],
  "/nearby#place=id:manual/libraryplus-leytonstone": ["library-leytonstone"],
  "/nearby#place=id:manual/wanstead-library": ["historic-wanstead-library"],
  "/nearby#place=id:manual/epping-forest-district-council-offices": ["historic-epping-forest-district-council-offices"],
  "/nearby#place=id:way/556704883": ["historic-copped-hall-temple"],
  "/nearby#place=id:way/815832344": ["historic-the-warren"],
  "/nearby#place=id:way/450058980": ["historic-former-kings-head-loughton"],
  "/nearby#place=id:manual/bosworth-house-loughton": ["historic-bosworth-house-loughton"],
  "/nearby#place=id:node/6611045030": ["historic-loughton-war-memorial"],
  "/nearby#place=id:node/2504935568": ["historic-epping-war-memorial"],
  "/nearby#place=id:node/11776359499": ["historic-theydon-bois-war-memorial"],
  "/nearby#place=id:node/8295173963": ["historic-buckhurst-hill-st-stephens-war-memorial"],
  "/nearby#place=id:manual/buckhurst-hill-st-johns-war-memorial-lychgate": ["historic-buckhurst-hill-st-johns-war-memorial"],
  "/nearby#place=id:node/454971117": ["historic-chingford-war-memorial"],
  "/nearby#place=id:node/1517560222": ["historic-walthamstow-war-memorial"],
  "/nearby#place=id:node/2141412491": ["historic-walthamstow-queens-road-war-memorial"],
  "/nearby#place=id:node/8554107033": ["historic-chingford-gardens-of-remembrance"],
  "/nearby#place=id:node/5534357262": ["historic-woodford-war-memorial"],
  "/nearby#place=id:node/5398965157": ["historic-woodford-anti-air-war-memorial"],
  "/nearby#place=id:node/8102380503": ["historic-wanstead-war-memorial"],
  "/nearby#place=id:node/279150459": ["historic-leytonstone-war-memorial"],
  "/nearby#place=id:node/3397702892": ["historic-essex-regiment-war-memorial"],
  "/nearby#place=id:node/9590887537": ["historic-emmanuel-leyton-war-memorial"],
  "/nearby#place=id:way/1393043075": ["historic-epping-water-tower"],
  "/nearby#place=id:manual/woodford-broadway-west": ["historic-woodford-broadway-west"],
  "/nearby#place=id:manual/woodford-broadway-east": ["historic-woodford-broadway-east"],
  "/nearby#place=id:manual/epping-library": ["historic-epping-library"],
  "/nearby#place=id:manual/north-chingford-library": ["library-north-chingford"],
  "/nearby#place=id:manual/loughton-library": ["historic-loughton-library"],
  "/nearby#place=id:manual/harrow-green-community-library": ["historic-harrow-green-community-library"],
  "/nearby#place=id:node/5714876747": ["historic-pole-hill-obelisk"],
  "/nearby#place=id:node/7508322036": ["historic-high-stone"],
  "/nearby#place=id:manual/bedford-house": ["historic-bedford-house"],
  "/nearby#place=id:manual/vestry-house-museum": ["historic-vestry-house-museum"],
  "/nearby#place=id:manual/walthamstow-pumphouse-museum": ["historic-walthamstow-pumphouse-museum"],
  "/nearby#place=id:node/10005579286": ["historic-gilwell-baden-powell-statue"],
  "/nearby#place=id:node/992820949": ["historic-gilwell-buffalo-statue"],
  "/nearby#place=id:way/303395706": ["historic-chingford-visitor-centre"],
  "/nearby#place=id:manual/gilwell-white-house": ["historic-gilwell-white-house"],
  "/nearby#place=id:manual/odeon-south-woodford": ["historic-odeon-south-woodford"],
  "/nearby#place=id:manual/essex-county-cricket-pavilion": ["historic-essex-county-cricket-pavilion"],
  "/nearby#place=id:manual/theydon-bois-village-hall": ["historic-theydon-bois-village-hall"],
  "/nearby#place=id:way/1350921476": ["historic-epping-museum-l11"],
  "/find/welsh-harp/": ["pub-welsh-harp"],
  "/find/the-queens-arms/": ["pub-queens-arms-waltham-abbey"],
  "/find/the-sun-inn/": ["pub-sun-inn-waltham-abbey"],
  "/find/the-crown/": ["pub-crown-waltham-abbey"],
  "/find/the-angel/": ["pub-angel-waltham-abbey"],
  "/find/the-sultan-waltham-abbey/": ["pub-sultan-waltham-abbey"],
  "/nearby#place=id:way/541373925": ["historic-waltham-abbey-town-hall"],
  "/nearby#place=id:manual/waltham-abbey-war-memorial": ["historic-waltham-abbey-war-memorial"],
  "/nearby#place=id:manual/leyton-public-library": ["historic-leyton-public-library"],
  "/nearby#place=id:manual/walthamstow-central-library": ["historic-walthamstow-central-library"],
  "/nearby#place=id:manual/lea-bridge-library": ["historic-lea-bridge-library"],
  "/nearby#place=id:manual/soho-theatre-walthamstow": ["historic-soho-theatre-walthamstow"],
  "/nearby#place=id:manual/blackhorse-road-station": ["station-blackhorse-road"],
  "/nearby#place=id:manual/st-james-street-station": ["station-st-james-street"],
  "/nearby#place=id:manual/lea-bridge-station": ["station-lea-bridge"],
  "/nearby#place=id:manual/woodford-green-library": ["historic-woodford-green-library"],
  "/nearby#place=id:manual/leyton-orient-brisbane-road-stadium": ["historic-leyton-orient-stadium"],
  "/nearby#place=id:manual/broadmead-blenheim-court": ["broadmead-blenheim-court"],
  "/nearby#place=id:manual/broadmead-sunset-court": ["broadmead-sunset-court"],
  "/nearby#place=id:manual/broadmead-liston-way": ["broadmead-liston-way"],
  "/nearby#place=id:manual/broadmead-elizabeth-court": ["broadmead-elizabeth-court"],
  "/nearby#place=id:manual/broadmead-lambourne-court": ["broadmead-lambourne-court"],
  "/nearby#place=id:manual/broadmead-coopersale-close": ["broadmead-coopersale-close"],
  "/nearby#place=id:manual/tamar-square-tower": ["tamar-square-tower"],
};
// </place-paintings>

// A landmark's address names its place by the page it has or by its id.
const PLACE_PAINTINGS_BY_PAGE = new Map();
const PLACE_PAINTINGS_BY_ID = new Map();
for (const [link, [id, ...face]] of Object.entries(PLACE_PAINTINGS)) {
  const painting = { id, src: `data/icons/places/${id}.webp`, face: (face.length ? face : [0, 0, 100, 100]).map((part) => part / 100) };
  const [, slug, placeId] = /^(?:\/find\/([^/]+)\/|\/nearby#place=id:(.+))$/.exec(link);
  if (slug) PLACE_PAINTINGS_BY_PAGE.set(slug, painting);
  else PLACE_PAINTINGS_BY_ID.set(placeId, painting);
}

// The painting of a place that has one, or null. This is the one place that is decided: a row, a card, the place's own page
// (placePaintingHtml, through landmarkEmoji) ask here. Its kind's icon (placePointerIconSlug) is what map pointers and Nearby rows show.
function placePainting(place) {
  if (!place) return null;
  return PLACE_PAINTINGS_BY_PAGE.get(place.findSlug)
    || [place.id, ...(place.aliasIds || [])].map((id) => PLACE_PAINTINGS_BY_ID.get(id)).find(Boolean)
    || null;
}

// The filter a place is listed under, highest-priority first. Deliberately only
// the keys that are filter chips: the topic keys above have no chip, so
// filterMeta() has no label for them and a royal site would read "Place".
// The *icon* every surface shows comes from placeIconSlug, never from this, so
// a place draws the same pin in the list as it does on the map.
const PLACE_PRIMARY_FILTER_ORDER = [...PLACE_FILTER_PRIORITY, ...PLACE_FILTER_FALLBACK_PRIORITY];
function placePrimaryFilterKey(place) {
  if (!place) return null;
  return PLACE_PRIMARY_FILTER_ORDER
    .find((filterKey) => matchesPlaceFilter(place, filterKey)) || null;
}

// A key that decides a pin but has no filter chip of its own reads under the
// chip that covers it. `blue_plaques` leads the priority list so a blue plaque
// draws the roundel, but the only chip is "Plaques" -- without this the 62
// plaques in the dataset would all be labelled "Place".
const FILTER_KEY_LABEL_CHIP = { blue_plaques: "plaques" };

// The filter chip a place is named after, for the type label the Nearby list
// and search results show beneath its name.
function placeLabelFilterKey(place) {
  const filterKey = placePrimaryFilterKey(place);
  if (!filterKey) return null;
  return FILTER_KEY_LABEL_CHIP[filterKey] || filterKey;
}

// Single source of truth for all icon paths. To add an icon: drop the file
// in data/icons/ (or data/icons/trees/) and add one line here.
const ICON_PATHS = {
  // App UI
  bus: "data/icons/bus.png",
  compass: "data/icons/compass.png",
  distance: "data/icons/distance.png",
  road: "data/icons/road.png",
  railway: "data/icons/railway.png",
  feedback: "data/icons/feedback.png",
  filter: "data/icons/filter.png",
  home: "data/icons/home.png",
  loading: "data/icons/loading.png",
  nearby: "data/icons/nearby.png",
  pin: "data/icons/pin.png",
  settings: "data/icons/settings.png",
  tick: "data/icons/tick.png",
  walking: "data/icons/walking.png",
  "walking-small": "data/icons/walking-small.png",
  "walking-large": "data/icons/walking-large.png",
  "walking-far": "data/icons/walking-far.png",
  "walking-detail": "data/icons/walking-detail.png",
  "walk-start-large": "data/icons/walk-start-large.png",

  // Place types
  art: "data/icons/art.png",
  beer: "data/icons/beer.png",
  "blue-plaques": "data/icons/blue-plaques.png",
  cafe: "data/icons/cafe.png",
  campsite: "data/icons/campsite.png",
  celebrities: "data/icons/celebreties.png",
  church: "data/icons/church.png",
  cow: "data/icons/cow.png",
  education: "data/icons/education.png",
  event: "data/icons/event.png",
  crown: "data/icons/crown.png",
  film: "data/icons/film.png",
  ghost: "data/icons/ghost.png",
  food: "data/icons/food.png",
  historic: "data/icons/historic.png",
  history: "data/icons/history.png",
  legends: "data/icons/legends.png",
  literature: "data/icons/literature.png",
  medicine: "data/icons/medicine.png",
  "national-rail": "data/icons/national-rail.png",
  nature: "data/icons/nature.png",
  overground: "data/icons/overground.png",
  plaques: "data/icons/plaques.png",
  politics: "data/icons/politics.png",
  ponds: "data/icons/ponds.png",
  restaurant: "data/icons/restaurant.png",
  science: "data/icons/science.png",
  shop: "data/icons/shop.png",
  "social-history": "data/icons/social-history.png",
  stories: "data/icons/stories.png",
  theatre: "data/icons/theatre.png",
  tree: "data/icons/tree.png",
  "tree-dead": "data/icons/tree-dead.png",
  // Tree detail history card, one per era
  "monarch-william-i": "data/icons/monarchs/william-i.png",
  "monarch-edward-the-confessor": "data/icons/monarchs/edward-the-confessor.png",
  "monarch-henry-viii": "data/icons/monarchs/henry-viii.png",
  "monarch-elizabeth-i": "data/icons/monarchs/elizabeth-i.png",
  "monarch-charles-i": "data/icons/monarchs/charles-i.png",
  "monarch-oliver-cromwell": "data/icons/monarchs/oliver-cromwell.png",
  "monarch-charles-ii": "data/icons/monarchs/charles-ii.png",
  "monarch-george-iii": "data/icons/monarchs/george-iii.png",
  "monarch-queen-victoria": "data/icons/monarchs/queen-victoria.png",
  "monarch-edward-vii": "data/icons/monarchs/edward-vii.png",
  "monarch-george-v": "data/icons/monarchs/george-v.png",
  "monarch-elizabeth-ii": "data/icons/monarchs/elizabeth-ii.png",
  "monarch-charles-iii": "data/icons/monarchs/charles-iii.png",
  "monarch-william-ii": "data/icons/monarchs/william-ii.png",
  "monarch-henry-i": "data/icons/monarchs/henry-i.png",
  "monarch-henry-ii": "data/icons/monarchs/henry-ii.png",
  "monarch-henry-iii": "data/icons/monarchs/henry-iii.png",
  "monarch-henry-iv": "data/icons/monarchs/henry-iv.png",
  "monarch-henry-v": "data/icons/monarchs/henry-v.png",
  "monarch-henry-vi": "data/icons/monarchs/henry-vi.png",
  "monarch-henry-vii": "data/icons/monarchs/henry-vii.png",
  "monarch-stephen": "data/icons/monarchs/stephen.png",
  "monarch-richard-i": "data/icons/monarchs/richard-i.png",
  "monarch-richard-ii": "data/icons/monarchs/richard-ii.png",
  "monarch-richard-iii": "data/icons/monarchs/richard-iii.png",
  "monarch-king-john": "data/icons/monarchs/king-john.png",
  "monarch-edward-i": "data/icons/monarchs/edward-i.png",
  "monarch-edward-ii": "data/icons/monarchs/edward-ii.png",
  "monarch-edward-iii": "data/icons/monarchs/edward-iii.png",
  "monarch-edward-iv": "data/icons/monarchs/edward-iv.png",
  "monarch-edward-vi": "data/icons/monarchs/edward-vi.png",
  "monarch-george-i": "data/icons/monarchs/george-i.png",
  "monarch-george-ii": "data/icons/monarchs/george-ii.png",
  "monarch-george-iv": "data/icons/monarchs/george-iv.png",
  "monarch-george-vi": "data/icons/monarchs/george-vi.png",
  "monarch-william-iv": "data/icons/monarchs/william-iv.png",
  "monarch-james-i": "data/icons/monarchs/james-i.png",
  "monarch-james-ii": "data/icons/monarchs/james-ii.png",
  "monarch-william-iii-mary-ii": "data/icons/monarchs/william-iii-mary-ii.png",
  "monarch-anne": "data/icons/monarchs/anne.png",
  "monarch-mary-i": "data/icons/monarchs/mary-i.png",
  underground: "data/icons/underground.png",
  waymarked: "data/icons/waymarked.png",
  wwII: "data/icons/wwII.png",

  // Walks and town pages (spec-icons.md "Walk, activity and town icons")
  "boudica-hillforts": "data/icons/boudica-hillforts.png",
  "pub-crawl": "data/icons/pub-crawl.png",
  "royal-hunting-forest": "data/icons/royal-hunting-forest.png",
  "save-forest": "data/icons/save-forest.png",
  "turpins-trail": "data/icons/turpins-trail.png",
  "walks-walking": "data/icons/walks-walking.png",
  "walks-waymarked": "data/icons/walks-waymarked.png",
  "external-link": "data/icons/external-link.png",
  "difficulty-mountain": "data/icons/difficulty-mountain.png",
  "walk-stat-stops": "data/icons/walk-stat-stops.png",
  "walk-stat-distance": "data/icons/walk-stat-distance.png",
  "walk-stat-time": "data/icons/walk-stat-time.png",
  "walk-open-in-maps": "data/icons/walk-open-in-maps.png",
  "walk-share": "data/icons/walk-share.png",
  "walk-start": "data/icons/walk-start.png",
  "did-you-know": "data/icons/did-you-know.png",

  // Walk badges: one owner-drawn 512px badge per walk, named walk-badge-<walk id>
  "walk-badge-save-the-forest": "data/icons/walk-badges/save-the-forest.png",
  "walk-badge-royal-hunting-forest": "data/icons/walk-badges/royal-hunting-forest.png",
  "walk-badge-turpins-trail": "data/icons/walk-badges/turpins-trail.png",
  "walk-badge-haunted-forest": "data/icons/walk-badges/haunted-forest.png",
  "walk-badge-boudica-and-the-hillforts": "data/icons/walk-badges/boudica-and-the-hillforts.png",
  "walk-badge-forest-at-war": "data/icons/walk-badges/forest-at-war.png",
  "walk-badge-churchill-in-woodford": "data/icons/walk-badges/churchill-in-woodford.png",
  "walk-badge-loughton-pub-crawl": "data/icons/walk-badges/loughton-pub-crawl.png",
  "walk-badge-epping-pub-crawl": "data/icons/walk-badges/epping-pub-crawl.png",
  "walk-badge-buckhurst-hill-pub-crawl": "data/icons/walk-badges/buckhurst-hill-pub-crawl.png",
  "walk-badge-chingford-pub-crawl": "data/icons/walk-badges/chingford-pub-crawl.png",
  "walk-badge-loughton-pub-trail": "data/icons/walk-badges/loughton-pub-trail.png",
  "walk-badge-veteran-tree-walk": "data/icons/walk-badges/veteran-tree-walk.png",
  "walk-badge-lodge-and-connaught-water": "data/icons/walk-badges/lodge-and-connaught-water.png",
  "walk-badge-forest-edge-ponds": "data/icons/walk-badges/forest-edge-ponds.png",
  "walk-badge-chingford-cafe-stroll": "data/icons/walk-badges/chingford-cafe-stroll.png",
  "walk-badge-turpin-in-the-suburbs": "data/icons/walk-badges/turpin-in-the-suburbs.png",
  "walk-badge-wanstead-flats-at-war": "data/icons/walk-badges/wanstead-flats-at-war.png",
  "walk-badge-golden-hill-trail": "data/icons/walk-badges/golden-hill-trail.png",
  "walk-badge-warlies-park-trail": "data/icons/walk-badges/warlies-park-trail.png",
  "walk-badge-chestnut-trail": "data/icons/walk-badges/chestnut-trail.png",
  "walk-badge-gifford-wood-trail": "data/icons/walk-badges/gifford-wood-trail.png",
  "walk-badge-holly-trail": "data/icons/walk-badges/holly-trail.png",
  "walk-badge-hornbeam-trail": "data/icons/walk-badges/hornbeam-trail.png",
  "walk-badge-lime-trail": "data/icons/walk-badges/lime-trail.png",
  "walk-badge-oak-trail": "data/icons/walk-badges/oak-trail.png",
  "walk-badge-rowan-trail": "data/icons/walk-badges/rowan-trail.png",
  "walk-badge-willow-trail": "data/icons/walk-badges/willow-trail.png",
  "walk-badge-nazeing-country-walk": "data/icons/walk-badges/nazeing-country-walk.png",
  "walk-badge-roydon-country-walk": "data/icons/walk-badges/roydon-country-walk.png",
  "walk-badge-sheering-country-walk": "data/icons/walk-badges/sheering-country-walk.png",
  "walk-badge-moreton-magdalen-laver-country-walk": "data/icons/walk-badges/moreton-magdalen-laver-country-walk.png",
  "walk-badge-ongar-to-moreton-country-walk": "data/icons/walk-badges/ongar-to-moreton-country-walk.png",
  "walk-badge-discovering-britain-chingford-plain-walk": "data/icons/walk-badges/discovering-britain-chingford-plain-walk.png",
  "walk-badge-green-link-walk-section-1": "data/icons/walk-badges/green-link-walk-section-1.png",
  "walk-badge-trxo-epping-forest-from-chingford": "data/icons/walk-badges/trxo-epping-forest-from-chingford.png",
  "walk-badge-epping-forest-big-walk": "data/icons/walk-badges/epping-forest-big-walk.png",
  "walk-badge-big-walk-section-1": "data/icons/walk-badges/big-walk-section-1.png",
  "walk-badge-big-walk-section-2": "data/icons/walk-badges/big-walk-section-2.png",
  "walk-badge-big-walk-section-3": "data/icons/walk-badges/big-walk-section-3.png",
  "walk-badge-big-walk-section-4": "data/icons/walk-badges/big-walk-section-4.png",
  "walk-badge-big-walk-section-5": "data/icons/walk-badges/big-walk-section-5.png",
  "walk-badge-london-loop-section-19": "data/icons/walk-badges/london-loop-section-19.png",
  "walk-badge-london-loop-section-20": "data/icons/walk-badges/london-loop-section-20.png",
  "walk-badge-epping-theydon-country-walk": "data/icons/walk-badges/epping-theydon-country-walk.png",
  "walk-badge-theydon-bois-country-walk": "data/icons/walk-badges/theydon-bois-country-walk.png",
  "walk-badge-chigwell-country-walk": "data/icons/walk-badges/chigwell-country-walk.png",
  "walk-badge-abridge-country-walk": "data/icons/walk-badges/abridge-country-walk.png",
  "walk-badge-lambourne-country-walk": "data/icons/walk-badges/lambourne-country-walk.png",
  "walk-badge-waltham-abbey-gardens-dragonfly-sanctuary-cornmill-meadows": "data/icons/walk-badges/waltham-abbey-gardens-dragonfly-sanctuary-cornmill-meadows.png",
  "walk-badge-lee-valley-wild-fowl-walk": "data/icons/walk-badges/lee-valley-wild-fowl-walk.png",
  "walk-badge-brambly-hedge-trail": "data/icons/walk-badges/brambly-hedge-trail.png",
  "walk-badge-greensted-country-walk": "data/icons/walk-badges/greensted-country-walk.png",
  "walk-badge-essex-way-epping-start": "data/icons/walk-badges/essex-way-epping-start.png",
  "walk-badge-forest-way": "data/icons/walk-badges/forest-way.png",
  "walk-badge-beech-trail-legacy": "data/icons/walk-badges/beech-trail-legacy.png",

  // Panel header icons for Search, Settings and Community (spec-icons.md "Panel header icons")
  "ui-search": "data/icons/ui-search.png",
  "ui-community": "data/icons/ui-community.png",
  "ui-settings-heritage": "data/icons/ui-settings-heritage.png",

  // Town pages: a landmark and a text-free signpost per v1 town (spec-icons.md "Town icons")
  "town-loughton": "data/icons/town-loughton.png",
  "epping-forest-sign": "data/icons/epping-forest-sign.png",
  "town-loughton-sign": "data/icons/town-loughton-sign.png",
  "town-epping-forest-sign": "data/icons/town-epping-forest-sign.png",
  "town-loughton-sign-no-post": "data/icons/town-loughton-sign-no-post.png",
  "town-loughton-badge": "data/icons/town-loughton-badge.png",
  "town-epping": "data/icons/town-epping.png",
  "town-epping-sign": "data/icons/town-epping-sign.png",
  "town-epping-sign-no-post": "data/icons/town-epping-sign-no-post.png",
  "town-epping-badge": "data/icons/town-epping-badge.png",
  "town-buckhurst-hill": "data/icons/town-buckhurst-hill.png",
  "town-buckhurst-hill-sign": "data/icons/town-buckhurst-hill-sign.png",
  "town-buckhurst-hill-sign-no-post": "data/icons/town-buckhurst-hill-sign-no-post.png",
  "town-buckhurst-hill-badge": "data/icons/town-buckhurst-hill-badge.png",
  "town-theydon-bois": "data/icons/town-theydon-bois.png",
  "town-theydon-bois-sign": "data/icons/town-theydon-bois-sign.png",
  "town-theydon-bois-sign-no-post": "data/icons/town-theydon-bois-sign-no-post.png",
  "town-theydon-bois-badge": "data/icons/town-theydon-bois-badge.png",
  "town-chingford": "data/icons/town-chingford.png",
  "town-chingford-sign": "data/icons/town-chingford-sign.png",
  "town-chingford-sign-no-post": "data/icons/town-chingford-sign-no-post.png",
  "town-chingford-badge": "data/icons/town-chingford-badge.png",
  "town-woodford": "data/icons/town-woodford.png",
  "town-woodford-sign": "data/icons/town-woodford-sign.png",
  "town-woodford-sign-no-post": "data/icons/town-woodford-sign-no-post.png",
  "town-woodford-badge": "data/icons/town-woodford-badge.png",
  "town-wanstead": "data/icons/town-wanstead.png",
  "town-wanstead-sign": "data/icons/town-wanstead-sign.png",
  "town-wanstead-sign-no-post": "data/icons/town-wanstead-sign-no-post.png",
  "town-wanstead-badge": "data/icons/town-wanstead-badge.png",
  "town-leytonstone": "data/icons/town-leytonstone.png",
  "town-leytonstone-sign": "data/icons/town-leytonstone-sign.png",
  "town-leytonstone-sign-no-post": "data/icons/town-leytonstone-sign-no-post.png",
  "town-leytonstone-badge": "data/icons/town-leytonstone-badge.png",
  "town-walthamstow": "data/icons/town-walthamstow.png",
  "town-walthamstow-sign": "data/icons/town-walthamstow-sign.png",
  "town-walthamstow-sign-no-post": "data/icons/town-walthamstow-sign-no-post.png",
  "town-walthamstow-badge": "data/icons/town-walthamstow-badge.png",
  "town-leyton": "data/icons/town-leyton.png",
  "town-leyton-sign": "data/icons/town-leyton-sign.png",
  "town-leyton-sign-no-post": "data/icons/town-leyton-sign-no-post.png",
  "town-leyton-badge": "data/icons/town-leyton-badge.png",
  "town-waltham-abbey": "data/icons/town-waltham-abbey.png",
  "town-waltham-abbey-sign": "data/icons/town-waltham-abbey-sign.png",
  "town-waltham-abbey-sign-no-post": "data/icons/town-waltham-abbey-sign-no-post.png",
  "town-waltham-abbey-badge": "data/icons/town-waltham-abbey-badge.png",
  "town-high-beach": "data/icons/town-high-beach.png",
  "town-high-beach-sign": "data/icons/town-high-beach-sign.png",
  "town-high-beach-sign-no-post": "data/icons/town-high-beach-sign-no-post.png",
  "town-high-beach-badge": "data/icons/town-high-beach-badge.png",

  // Landmarks
  gate: "data/icons/gate.png",
  "landmark-archaeological": "data/icons/landmark-archaeological.png",
  "landmark-bench": "data/icons/landmark-bench.png",
  "landmark-bicycle-parking": "data/icons/landmark-bicycle-parking.png",
  "landmark-campsite": "data/icons/landmark-campsite.png",
  "landmark-drinking-water": "data/icons/landmark-drinking-water.png",
  "landmark-dry-cleaning": "data/icons/landmark-dry-cleaning.png",
  "landmark-information": "data/icons/landmark-information.png",
  "landmark-memorial": "data/icons/landmark-memorial.png",
  "landmark-monument": "data/icons/landmark-monument.png",
  "landmark-museum": "data/icons/landmark-museum.png",
  "landmark-parking": "data/icons/landmark-parking.png",
  "landmark-picnic": "data/icons/landmark-picnic.png",
  "landmark-taxi": "data/icons/landmark-taxi.png",
  "landmark-telephone": "data/icons/landmark-telephone.png",
  "landmark-toilets": "data/icons/landmark-toilets.png",
  "landmark-viewpoint": "data/icons/landmark-viewpoint.png",

  // Tree species (leaf icons)
  logo: "data/icons/trees/logo.png",
  "tree-ash": "data/icons/trees/ash.png",
  "tree-common-beech": "data/icons/trees/beach.png",
  "tree-holly": "data/icons/trees/holly.png",
  "tree-hornbeam": "data/icons/trees/hornbeam.png",
  "tree-english-oak": "data/icons/trees/oak.png",
  "tree-wild-service": "data/icons/trees/wild.png",
  "tree-alder": "data/icons/trees/alder.png",
  "tree-ashleaf-maple": "data/icons/trees/ashleaf-maple.png",
  "tree-bird-cherry": "data/icons/trees/bird-cherry.png",
  "tree-blackthorn": "data/icons/trees/blackthorn.png",
  "tree-common-whitebeam": "data/icons/trees/common-whitebeam.png",
  "tree-crab-apple": "data/icons/trees/crab-apple.png",
  "tree-downy-birch": "data/icons/trees/downy-birch.png",
  "tree-false-acacia": "data/icons/trees/false-acacia.png",
  "tree-field-maple": "data/icons/trees/field-maple.png",
  "tree-hawthorn": "data/icons/trees/hawthorn.png",
  "tree-himalayan-birch": "data/icons/trees/himalayan-birch.png",
  "tree-honey-locust": "data/icons/trees/honey-locust.png",
  "tree-horse-chestnut": "data/icons/trees/horse-chestnut.png",
  "tree-italian-alder": "data/icons/trees/italian-alder.png",
  "tree-juneberry": "data/icons/trees/juneberry.png",
  "tree-lime": "data/icons/trees/lime.png",
  "tree-london-plane": "data/icons/trees/london-plane.png",
  "tree-norway-maple": "data/icons/trees/norway-maple.png",
  "tree-paper-birch": "data/icons/trees/paper-birch.png",
  "tree-pear": "data/icons/trees/pear.png",
  "tree-pride-of-india": "data/icons/trees/pride-of-india.png",
  "tree-rowan": "data/icons/trees/rowan.png",
  "tree-silver-birch": "data/icons/trees/silver-birch.png",
  "tree-silver-maple": "data/icons/trees/silver-maple.png",
  "tree-small-leaved-lime": "data/icons/trees/small-leaved-lime.png",
  "tree-sugar-maple": "data/icons/trees/sugar-maple.png",
  "tree-swedish-whitebeam": "data/icons/trees/swedish-whitebeam.png",
  "tree-sweet-gum": "data/icons/trees/sweet-gum.png",
  "tree-sycamore": "data/icons/trees/sycamore.png",
  "tree-tree-of-heaven": "data/icons/trees/tree-of-heaven.png",
  "tree-tree-privet": "data/icons/trees/tree-privet.png",
  "tree-turkish-hazel": "data/icons/trees/turkish-hazel.png",
  "tree-wild-cherry": "data/icons/trees/wild-cherry.png",
  "tree-wild-cherry-double-gean": "data/icons/trees/wild-cherry-double-gean.png",
};

// Matches a tree's common/latin name text to a leaf icon slug.
const TREE_SPECIES_ICON_TOKENS = [
  { tokens: ["beech", "fagus"], icon: "tree-common-beech" },
  { tokens: ["oak", "quercus"], icon: "tree-english-oak" },
  { tokens: ["hornbeam", "carpinus"], icon: "tree-hornbeam" },
  { tokens: ["holly", "ilex"], icon: "tree-holly" },
  { tokens: ["ash", "fraxinus"], icon: "tree-ash" },
  { tokens: ["wild service", "sorbus torminalis"], icon: "tree-wild-service" },
];

// --- Tag normalization ---

// Called for every tag of every place on load, over a small vocabulary, so results are memoised.
// Only strings are cached (the bound keeps free-text input from growing it without limit).
const NORMALIZE_TAG_CACHE = new Map();
const NORMALIZE_TAG_CACHE_MAX = 5000;

function normalizeTag(value) {
  const isString = typeof value === "string";
  if (isString) {
    const hit = NORMALIZE_TAG_CACHE.get(value);
    if (hit !== undefined) return hit;
  }
  const result = String(value || "")
    .trim()
    .toLowerCase()
    .replaceAll("&", " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (isString) {
    if (NORMALIZE_TAG_CACHE.size >= NORMALIZE_TAG_CACHE_MAX) NORMALIZE_TAG_CACHE.clear();
    NORMALIZE_TAG_CACHE.set(value, result);
  }
  return result;
}

function addExpandedTag(set, value) {
  const tag = normalizeTag(value);
  if (!tag) return;
  set.add(tag);
  if (tag === "place_of_worship") set.add("church");
  if (tag === "blue_plaque") set.add("plaque");
  if (tag === "heritage_plaque") set.add("plaque");
  if (tag === "royal_history") set.add("royal");
  if (tag === "social_history") set.add("social_history");
  if (tag === "victorian_history") set.add("social_history");
  if (tag === "public_access") set.add("social_history");
  if (tag === "public_health") set.add("medicine");
  if (tag === "poetry") set.add("literature");
  if (tag === "music") set.add("art");
  if (tag === "natural_history") set.add("science");
  if (tag === "ecology") set.add("science");
  if (tag === "church_history") set.add("church");
  if (tag === "local_legend" || tag === "ghost_story" || tag === "paranormal") set.add("folklore");
}

// --- Category tag builders ---

function buildFolkloreCategoryTags(item) {
  const tags = new Set();
  const rawCategories = Array.isArray(item && item.category)
    ? item.category
    : item && item.category
      ? [item.category]
      : [];
  rawCategories.forEach((value) => addExpandedTag(tags, value));
  if (Array.isArray(item && item.notable_people) && item.notable_people.length) addExpandedTag(tags, "celebrity_association");
  if (item && item.address && item.plaque && item.plaque.public_location) addExpandedTag(tags, "plaque");
  return Array.from(tags);
}

function buildOsmCategoryTags(properties) {
  const tags = new Set();
  [
    properties && properties.category,
    properties && properties.categoryLabel,
    properties && properties.amenity,
    properties && properties.shop,
    properties && properties.tourism,
    properties && properties.historic,
    properties && properties.memorial,
    properties && properties["memorial:type"],
    properties && properties.railway,
  ].forEach((value) => addExpandedTag(tags, value));
  return Array.from(tags);
}

// hasPlaceTag runs a dozen times per place per filter pass, each an Array.includes over the tag list. The list is
// turned into a Set once per array; the array's length is compared on every call, so tags pushed into it (or the
// array replaced by a reload) rebuild the Set. Short lists stay on includes, where a Set would cost more than it saves.
const _placeTagSetCache = new WeakMap();
const PLACE_TAG_SET_MIN = 6;
function placeTagLookup(tags) {
  if (tags.length < PLACE_TAG_SET_MIN) return null;
  const hit = _placeTagSetCache.get(tags);
  if (hit && hit.length === tags.length) return hit.set;
  const set = new Set(tags);
  _placeTagSetCache.set(tags, { length: tags.length, set });
  return set;
}

function hasPlaceTag(place, tag) {
  if (!place) return false;
  const tags = place.categoryTags;
  if (!Array.isArray(tags)) return false;
  const normalized = normalizeTag(tag);
  const set = placeTagLookup(tags);
  return set ? set.has(normalized) : tags.includes(normalized);
}

// --- Folklore classification ---

function classifyFolkloreCategory(item) {
  const blob = [
    item && item.type,
    item && item.name,
    Array.isArray(item && item.category) ? item.category.join(" ") : item && item.category,
  ].filter(Boolean).join(" ").toLowerCase();
  if (blob.includes("plaque")) return "plaque";
  if (blob.includes("legend") || blob.includes("folklore") || blob.includes("ghost") || blob.includes("haunt")) return "legend";
  return "history";
}

function classifyFolkloreTopics(item) {
  const blob = [
    item && item.type,
    item && item.name,
    item && item.folklore_summary,
    item && item.story_summary,
    item && item.story,
    item && item.historical_status,
    Array.isArray(item && item.category) ? item.category.join(" ") : item && item.category,
  ].filter(Boolean).join(" ").toLowerCase();

  const topics = [];
  if (blob.includes("blue plaque")) topics.push("blue_plaque");
  if (blob.includes("film") || blob.includes("television") || blob.includes("tv") || blob.includes("netflix") || blob.includes("filming") || blob.includes("imdb")) topics.push("film_tv");
  if (blob.includes("second world war") || blob.includes("ww2") || blob.includes("wwii") || blob.includes("wartime") || blob.includes("anti-aircraft") || blob.includes("v2") || blob.includes("pow camp") || blob.includes("bomb")) topics.push("ww2");
  if (blob.includes("royal") || blob.includes("queen victoria") || blob.includes("queen elizabeth") || blob.includes("henry viii") || blob.includes("hunting lodge") || blob.includes("forest law")) topics.push("royal");
  if (blob.includes("social history") || blob.includes("victorian history") || blob.includes("public access") || blob.includes("recreation") || blob.includes("day-tripper") || blob.includes("epping forest act")) topics.push("social_history");
  return topics;
}

// --- Display mappings ---

function filterKindEmoji(kind) {
  switch (kind) {
    case "tree":
    case "trees": return appIconHtml("tree");
    case "cow":
    case "cows": return appIconHtml("cow");
    case "waymarked_trails": return appIconHtml("waymarked");
    case "ponds_streams": return appIconHtml("ponds");
    case "pub":
    case "pubs": return appIconHtml("beer");
    case "restaurant":
    case "restaurants": return appIconHtml("restaurant");
    case "cafe":
    case "cafes": return appIconHtml("cafe");
    case "shops": return appIconHtml("shop");
    case "bus": return appIconHtml("bus");
    case "underground": return appIconHtml("underground");
    case "national_rail": return appIconHtml("national-rail");
    case "parking": return appIconHtml("landmark-parking");
    case "landmark": return "📍";
    case "events": return appIconHtml("event");
    case "plaques": return appIconHtml("blue-plaques");
    case "blue_plaques": return appIconHtml("blue-plaques");
    case "film_tv": return appIconHtml("film");
    case "ww2": return appIconHtml("wwII");
    case "royal": return appIconHtml("crown");
    case "historic":
    case "history_general": return appIconHtml("historic");
    case "monuments": return appIconHtml("landmark-monument");
    case "campsites": return appIconHtml("landmark-campsite");
    case "social_history": return appIconHtml("social-history");
    case "celebrity_association": return appIconHtml("celebrities");
    case "science": return appIconHtml("science");
    case "education": return appIconHtml("education");
    case "medicine": return appIconHtml("medicine");
    case "literature": return appIconHtml("literature");
    case "theatre": return appIconHtml("theatre");
    case "politics": return appIconHtml("politics");
    case "art": return appIconHtml("art");
    case "churches":
    case "church": return appIconHtml("church");
    case "courts": return appIconHtml("landmark-museum");
    case "gyms": return appIconHtml("walking-large");
    case "leisure": return appIconHtml("landmark-picnic");
    case "legends": return appIconHtml("ghost");
    default: return null;
  }
}

function iconPath(name) {
  return ICON_PATHS[name] || null;
}

function filterKindIconSlug(kind) {
  switch (kind) {
    case "tree":
    case "trees": return "tree";
    case "cow":
    case "cows": return "cow";
    case "waymarked_trails": return "waymarked";
    case "ponds_streams": return "ponds";
    case "pub":
    case "pubs": return "beer";
    case "restaurant":
    case "restaurants": return "restaurant";
    case "cafe":
    case "cafes": return "cafe";
    case "shops": return "shop";
    case "bus": return "bus";
    case "underground": return "underground";
    case "national_rail": return "national-rail";
    case "parking": return "landmark-parking";
    case "events": return "event";
    case "plaques": return "plaques";
    case "blue_plaques": return "blue-plaques";
    case "film_tv": return "film";
    case "ww2": return "wwII";
    case "royal": return "crown";
    case "historic":
    case "history_general": return "historic";
    case "monuments": return "landmark-monument";
    case "campsites": return "landmark-campsite";
    case "social_history": return "social-history";
    case "celebrity_association": return "celebrities";
    case "science": return "science";
    case "education": return "education";
    case "medicine": return "medicine";
    case "literature": return "literature";
    case "theatre": return "theatre";
    case "politics": return "politics";
    case "art": return "art";
    case "churches":
    case "church": return "church";
    case "courts": return "landmark-museum";
    case "gyms": return "walking-large";
    case "leisure": return "landmark-picnic";
    case "legends": return "ghost";
    default: return null;
  }
}

// The tags that pin a place, first match wins. A table so that the iPhone build can bundle every picture it can give
// (native/scripts/build-widget-data.js).
const LANDMARK_TAG_ICONS = [
  [["gate", "entrance", "stile", "kissing_gate", "cycle_barrier", "lift_gate", "swing_gate", "cattle_grid", "fence"], "gate"],
  [["bench"], "landmark-bench"],
  [["toilets"], "landmark-toilets"],
  [["drinking_water", "water_well"], "landmark-drinking-water"],
  [["information"], "landmark-information"],
  [["bicycle_parking", "cycle_parking"], "landmark-bicycle-parking"],
  [["memorial", "war_memorial"], "landmark-memorial"],
  [["monument", "boundary_stone"], "landmark-monument"],
  [["picnic_site", "picnic_table"], "landmark-picnic"],
  [["viewpoint"], "landmark-viewpoint"],
  [["telephone"], "landmark-telephone"],
  [["archaeological_site", "roman_road", "ruins"], "landmark-archaeological"],
  [["museum", "attraction", "building", "folly", "tomb", "gate_pier"], "landmark-museum"],
  [["camp_site", "caravan_site"], "landmark-campsite"],
  [["dry_cleaning"], "landmark-dry-cleaning"],
  [["taxi"], "landmark-taxi"],
  [["alcohol"], "shop"],
  [["chemist"], "medicine"],
  // The places a town uses that are not food: a village hall, a library, an
  // arts centre. They only became something the map can carry when the weekly
  // run learned to add them, and without a line here each one would draw as a
  // bare emoji instead of a pin. Mapped onto icons the set already has rather
  // than waiting on new artwork.
  [["theatre"], "theatre"],
  [["cinema"], "film"],
  [["arts_centre"], "art"],
  [["library"], "literature"],
  [["community_centre", "public_hall", "townhall", "social_centre", "events_venue"], "landmark-museum"],
];

function landmarkIconSlug(place) {
  const row = LANDMARK_TAG_ICONS.find(([tags]) => tags.some((t) => hasPlaceTag(place, t)));
  return row ? row[1] : null;
}

// The checkbox-like circle at a Nearby rail chip's end, after its label: always drawn so a chip is the same width on or off (hollow ring off, filled disc with a tick on). The one definition: js/app.js's live chips and scripts/generate-find-pages.js's static ones both use it (the generator reads it through loadAppRules). Styled by css/inspector.css (.rail-chip-ring, .rail-chip-tick) and listed in spec/spec-icons.md.
const RAIL_CHIP_CHECK = `<svg class="rail-chip-check" viewBox="0 0 16 16" aria-hidden="true"><circle class="rail-chip-ring" cx="8" cy="8" r="7.25"/><path class="rail-chip-tick" pathLength="1" d="m4.6 8.3 2.3 2.3 4.5-4.9"/></svg>`;

// An icon in a list, rail or chip loads lazily (the browser fetches it when it nears the screen, so a list's below-the-fold
// icons do not compete with the data the page is waiting on). The header's icon (a "title-icon" class, or the town crumb's,
// which passes { eager: true }) is on the first screen and loads at once. An "app-icon" has its size in CSS (1em); the
// width/height attributes only give the box its square shape before the stylesheet applies, so nothing shifts as it loads.
// A lazy icon has no decoding="async": an already-cached icon must paint as the list is inserted, and an async decode leaves it blank for a frame or more (the flash on every list rebuild).
// Walk and town badges have three generated sizes. Keep the registry path as the stable master
// fallback for town badges (their CSS and static-page tests use that canonical name), while
// allowing browsers with srcset support to select the smallest suitable served copy.
const RESPONSIVE_BADGE_SIZES = [96, 192, 384];
function badgeImageAttributes(src, className) {
  const isWalkBadge = src.includes("/walk-badges/");
  const isTownBadge = /\/town-[a-z-]+-badge\.png$/.test(src);
  if ((!isWalkBadge && !isTownBadge) || !src.endsWith(".png")) return { src, srcset: "", sizes: "" };
  const stem = src.slice(0, -4);
  const has = (name) => new RegExp(`(^|\\s)${name}(\\s|$)`).test(className);
  // `sizes` is the width the art is painted at, not its box: a town badge is taller than wide, so inside a row's or
  // header's 84px contain box its widest art is 60px (spec-icons.md "Town icons").
  const displaySize = isTownBadge
    ? (has("town-link-badge") ? "18px" : has("walk-place-shield-icon") ? "48px" : "60px")
    : has("walk-card-app-icon") ? "88px"
      : has("walk-title-icon") ? "80px"
        : has("walk-panel-icon") ? "56px"
          : has("walk-next-icon") ? "40px"
            : has("walk-share-icon") ? "28px"
              : has("title-icon") ? "84px"
                : "64px";
  return {
    src: isTownBadge ? src : `${stem}-${RESPONSIVE_BADGE_SIZES[0]}.png`,
    srcset: RESPONSIVE_BADGE_SIZES.map((size) => `${stem}-${size}.png ${size}w`).join(", "),
    sizes: displaySize,
  };
}
function iconImgHtml(src, className, eager) {
  const size = /(^|\s)app-icon(\s|$)/.test(className) ? ' width="64" height="64"' : "";
  const load = eager || /(^|\s)title-icon(\s|$)/.test(className) ? 'loading="eager" decoding="sync"' : 'loading="lazy"';
  const image = badgeImageAttributes(src, className);
  const srcset = image.srcset ? ` srcset="${image.srcset}" sizes="${image.sizes}"` : "";
  return `<img class="${className}" src="${image.src}" alt=""${size}${srcset} ${load}>`;
}

// The natural detail walker is explicitly requested by the Everything card only.
// Generous icon boxes use a fitted rendition of the same compact outline instead.
const COMPACT_WALKING_ICONS = new Set(["walking", "walking-small", "walking-large", "walks-walking"]);
function displayIconSlug(name, className = "") {
  const large = /(?:^|\s)(?:title-icon|walk-title-icon|walk-panel-icon|walk-card-app-icon|walk-next-icon)(?:\s|$)/.test(className);
  return large && COMPACT_WALKING_ICONS.has(name) ? "walking-large" : name;
}
function appIconHtml(name, className = "app-icon", options = {}) {
  const src = iconPath(displayIconSlug(name, className));
  if (!src) return "";
  return iconImgHtml(src, className, Boolean(options.eager));
}

// A place's own painting as its icon, in the box its kind's icon has (`kindIcon`, a path), or "" for a place without one. The kind's
// icon stands there until the painting has come, and stays if it does not: the listeners at the end of this file see to both, so a
// page that is written before they run leaves it out (`meanwhile: false`). Lists are drawn again and again, so what has come is
// remembered, and one that could not is asked for again only after a while.
const PLACE_PAINTING_AGAIN_MS = 60000;
const _paintingsCome = new Set();
const _paintingsMissing = new Map();
function placePaintingHtml(place, kindIcon, { meanwhile = true } = {}) {
  const painting = placePainting(place);
  if (!painting || Date.now() - (_paintingsMissing.get(painting.src) || 0) < PLACE_PAINTING_AGAIN_MS) return "";
  const behind = meanwhile && !_paintingsCome.has(painting.src) ? ` style="background-image:url(${kindIcon})"` : "";
  return iconImgHtml(painting.src, "app-icon place-painting", false).replace("<img", `<img data-kind-icon="${kindIcon}"${behind}`);
}
function placePaintingCame(img) {
  _paintingsCome.add(img.getAttribute("src"));
  img.style.backgroundImage = "";
}
function placePaintingMissing(img) {
  _paintingsMissing.set(img.getAttribute("src"), Date.now());
  img.classList.remove("place-painting");
  img.style.backgroundImage = "";
  img.setAttribute("src", img.dataset.kindIcon);
}

// Screen-header controls use the same restrained monochrome line language as the Back arrow and
// the dark forest sign: no gradients, bevels or character faces. Artwork remains PNG-based for
// map/place imagery; these three small UI marks are deliberately semantic inline SVGs.
const HEADER_UI_GLYPHS = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  settings: '<path d="M12 2.8v2.7M12 18.5v2.7M2.8 12h2.7M18.5 12h2.7M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9"/><circle cx="12" cy="12" r="5.2"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  community: '<circle cx="12" cy="8" r="3"/><path d="M5 20c.7-3.5 3-5.3 7-5.3s6.3 1.8 7 5.3"/><circle cx="5.3" cy="10.4" r="2"/><path d="M2.8 19c.4-2.1 1.3-3.4 3.2-4"/><circle cx="18.7" cy="10.4" r="2"/><path d="M21.2 19c-.4-2.1-1.3-3.4-3.2-4"/>',
};

function headerUiIconHtml(name, className = "app-icon title-icon title-icon-sm") {
  const glyph = HEADER_UI_GLYPHS[name];
  if (!glyph) return "";
  return `<svg class="${className} header-ui-icon header-ui-icon--${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph}</svg>`;
}

// A town's sign without its post, for buttons and list rows (the sign with its post heads panels). Falls back to the name given.
function townButtonIconName(signpost) {
  // The UI badge (the painted town badge, taller than wide) first, then the no-post sign, then the sign itself.
  const noPost = signpost ? `${signpost}-no-post` : "";
  const badge = signpost ? signpost.replace(/-sign$/, "-badge") : "";
  if (badge !== signpost && iconPath(badge)) return badge;
  return noPost && iconPath(noPost) ? noPost : signpost || null;
}

function treeSpeciesIconPath(commonName, latinName) {
  const text = `${commonName || ""} ${latinName || ""}`.toLowerCase();
  const match = TREE_SPECIES_ICON_TOKENS.find((m) => m.tokens.some((t) => text.includes(t)));
  return match ? iconPath(match.icon) : null;
}

function treeSpeciesIconHtml(commonName, latinName, className = "app-icon tree-species-icon") {
  const src = treeSpeciesIconPath(commonName, latinName);
  return src ? iconImgHtml(src, className, false) : "";
}

function filterKindColor(kind) {
  switch (kind) {
    case "tree": return "rgba(47, 111, 78, 0.85)";
    case "cow": return "rgba(154, 106, 47, 0.85)";
    case "waymarked_trails": return "rgba(109, 68, 140, 0.9)";
    case "pub":
    case "pubs": return "rgba(127, 79, 159, 0.85)";
    case "cafe":
    case "cafes": return "rgba(139, 69, 19, 0.85)";
    case "shops": return "rgba(46, 125, 50, 0.85)";
    case "bus": return "rgba(255, 140, 0, 0.85)";
    case "underground": return "rgba(201, 24, 24, 0.85)";
    case "national_rail": return "rgba(0, 47, 167, 0.85)";
    case "parking": return "rgba(0, 90, 180, 0.85)";
    case "events": return "rgba(13, 148, 136, 0.85)";
    case "landmark": return "rgba(118, 112, 47, 0.85)";
    case "plaques": return "rgba(78, 93, 135, 0.85)";
    case "blue_plaques": return "rgba(62, 103, 196, 0.85)";
    case "film_tv": return "rgba(134, 74, 162, 0.85)";
    case "ww2": return "rgba(114, 108, 66, 0.85)";
    case "royal": return "rgba(156, 118, 41, 0.85)";
    case "historic":
    case "history_general": return "rgba(109, 92, 58, 0.85)";
    case "monuments": return "rgba(118, 112, 47, 0.85)";
    case "campsites": return "rgba(74, 124, 89, 0.85)";
    case "social_history": return "rgba(150, 108, 74, 0.85)";
    case "celebrity_association": return "rgba(164, 127, 38, 0.85)";
    case "science": return "rgba(54, 113, 176, 0.85)";
    case "education": return "rgba(69, 109, 146, 0.85)";
    case "medicine": return "rgba(39, 135, 118, 0.85)";
    case "literature": return "rgba(122, 86, 48, 0.85)";
    case "theatre": return "rgba(155, 84, 124, 0.85)";
    case "politics": return "rgba(79, 91, 134, 0.85)";
    case "art": return "rgba(198, 108, 52, 0.85)";
    case "churches":
    case "church": return "rgba(111, 121, 89, 0.85)";
    case "courts": return filterKindColor("politics");
    case "gyms": return filterKindColor("medicine");
    case "leisure": return filterKindColor("campsites");
    case "legends": return "rgba(111, 77, 140, 0.85)";
    default: return "rgba(118, 112, 47, 0.85)";
  }
}

// --- Place classification ---
// Pure predicates mapping a normalised place onto the app's filter
// subfilters. They live here, not in index.html, so the map, the
// inspector and the weekly report's map inventory (scripts/report/
// map-inventory.js) all classify a place exactly the same way.

const UNDERGROUND_STATION_NAMES = new Set([
  "aldgate",
  "aldgate east",
  "angel",
  "arsenal",
  "barkingside",
  "bethnal green",
  "blackhorse road",
  "buckhurst hill",
  "chigwell",
  "debden",
  "epping",
  "fairlop",
  "gants hill",
  "grange hill",
  "hainault",
  "leyton",
  "leytonstone",
  "loughton",
  "mile end",
  "newbury park",
  "north acton",
  "perivale",
  "queensway",
  "redbridge",
  "roding valley",
  "snaresbrook",
  "south woodford",
  "theydon bois",
  "walthamstow central",
  "wanstead",
  "west acton",
  "white city",
  "woodford",
]);

function isPubCategory(place) {
  return ["pub", "bar"].includes(place.category);
}

function isRestaurantCategory(place) {
  return place.category === "restaurant";
}

function isCafeCategory(place) {
  return ["cafe", "tea"].includes(place.category);
}

function isShopCategory(place) {
  const shopTypes = ["convenience", "supermarket", "grocery", "general", "greengrocer", "butcher", "bakery", "deli", "farm", "pastry", "kiosk", "confectionery"];
  return shopTypes.includes(place.category)
    || (place.shop && shopTypes.includes(place.shop))
    || hasPlaceTag(place, "shop");
}

function isBusCategory(place) {
  return ["bus_station", "bus_stop"].includes(place.category);
}

function isTrainCategory(place) {
  return ["train_station", "station", "halt", "tram_stop"].includes(place.category);
}

function normalizePlaceName(place) {
  return String((place && place.name) || "").trim().toLowerCase();
}

// Only a train station can be an Underground station. The name test runs
// after the station check: a shop ("Vape Underground") or a memorial ("Tube
// Disaster") that happens to say "underground" or "tube" is not on the line.
function isUndergroundCategory(place) {
  if (!isTrainCategory(place)) return false;
  const name = normalizePlaceName(place);
  if (name.includes("underground") || name.includes("tube")) return true;
  return name.length > 0 && UNDERGROUND_STATION_NAMES.has(name);
}

// Stations where the Underground meets a rail or Overground line: both filters list them.
const RAIL_AND_UNDERGROUND_STATION_NAMES = new Set(["blackhorse road", "walthamstow central"]);

function isNationalRailCategory(place) {
  if (!isTrainCategory(place)) return false;
  return !isUndergroundCategory(place) || RAIL_AND_UNDERGROUND_STATION_NAMES.has(normalizePlaceName(place));
}

function isParkingCategory(place) {
  return place.category === "parking";
}

function isTransportCategory(place) {
  return isBusCategory(place) || isTrainCategory(place) || place.category === "taxi" || isParkingCategory(place);
}

// Every plaque, blue ones included -- a blue plaque is a plaque, and the
// "Plaques" filter showed nothing at all while this excluded them. Which
// artwork a plaque draws is decided by PLACE_FILTER_PRIORITY instead:
// `blue_plaques` sits ahead of `plaques`, so a blue one gets the roundel and
// anything else gets the bronze plate.
// Run for every place, for every filter, on every pass, so the answer is kept per place. It is a pure function of
// five raw fields, which are compared on each call (five string compares, no normalising): a place whose fields
// change (a correction, a reload that replaces the value) recomputes, and a new object has no entry.
const _osmPlaqueKindCache = new WeakMap();
function osmPlaqueKind(place) {
  if (!place) return null;
  const memorial = place.memorial;
  const memorialType = place["memorial:type"];
  const historic = place.historic;
  const category = place.category;
  const colour = place.colour;
  const hit = _osmPlaqueKindCache.get(place);
  if (hit && hit.memorial === memorial && hit.memorialType === memorialType && hit.historic === historic
    && hit.category === category && hit.colour === colour) return hit.kind;
  const kinds = [memorial, memorialType, historic, category].map(normalizeTag);
  let kind = null;
  if (kinds.includes("blue_plaque")) kind = "blue_plaque";
  else if (kinds.includes("plaque")) kind = normalizeTag(colour) === "blue" ? "blue_plaque" : "plaque";
  _osmPlaqueKindCache.set(place, { memorial, memorialType, historic, category, colour, kind });
  return kind;
}

function osmPlaqueProperties(place) {
  const kind = osmPlaqueKind(place);
  return kind ? { category: "plaque", categoryLabel: kind === "blue_plaque" ? "Blue plaque" : "Plaque" } : {};
}

function isPlaqueCategory(place) {
  return Boolean(place) && (place.folkloreCategory === "plaque" || place.category === "plaque" || Boolean(osmPlaqueKind(place)));
}

function hasFolkloreTopic(place, topic) {
  return place
    && Array.isArray(place.folkloreTopics)
    && place.folkloreTopics.includes(topic);
}

function isBluePlaqueCategory(place) {
  return hasFolkloreTopic(place, "blue_plaque") || osmPlaqueKind(place) === "blue_plaque";
}

function isFilmTvCategory(place) {
  return hasFolkloreTopic(place, "film_tv");
}

function isWw2Category(place) {
  return hasFolkloreTopic(place, "ww2");
}

function isRoyalCategory(place) {
  return hasFolkloreTopic(place, "royal");
}

// A place whose data carries an OSM `historic` or `heritage` type (a listed
// building, a gate pier, a telephone kiosk, a church...) is a historic thing
// in the area, even when no other rule recognises its category.
function hasHistoricTypeTag(place) {
  return Boolean(place) && [place.historic, place.heritage].some(
    (value) => value !== null && value !== undefined && String(value).trim() !== "" && String(value).trim().toLowerCase() !== "no"
  );
}

function isHistoryCategory(place) {
  return Boolean(place) && (
    hasHistoricTypeTag(place)
    || place.historyChip === true
    || place.folkloreCategory === "history"
    || place.category === "history"
    || ["historic", "memorial", "monument", "archaeological_site", "ruins", "castle", "boundary_stone", "roman_road", "museum", "folly"].includes(place.category)
    || hasPlaceTag(place, "historic_site")
    || hasPlaceTag(place, "war_history")
    || hasPlaceTag(place, "local_history")
    || hasPlaceTag(place, "royal_history")
  );
}

function isSocialHistoryCategory(place) {
  return hasFolkloreTopic(place, "social_history")
    || hasPlaceTag(place, "social_history")
    || hasPlaceTag(place, "victorian_history")
    || hasPlaceTag(place, "public_access")
    || hasPlaceTag(place, "public_health")
    || hasPlaceTag(place, "recreation")
    || hasPlaceTag(place, "historic_building");
}

function isLegendCategory(place) {
  return Boolean(place) && (
    place.folkloreCategory === "legend"
    || place.category === "legend"
    || hasPlaceTag(place, "local_legend")
    || hasPlaceTag(place, "folklore")
    || hasPlaceTag(place, "ghost_story")
    || hasPlaceTag(place, "paranormal")
  );
}

function isCelebrityAssociationCategory(place) {
  return hasPlaceTag(place, "celebrity_association");
}

function isScienceCategory(place) {
  return hasPlaceTag(place, "science")
    || hasPlaceTag(place, "natural_history")
    || hasPlaceTag(place, "ecology");
}

function isEducationCategory(place) {
  return hasPlaceTag(place, "education")
    || hasPlaceTag(place, "school_connection")
    || hasPlaceTag(place, "public_institution");
}

function isMedicineCategory(place) {
  return hasPlaceTag(place, "medicine") || hasPlaceTag(place, "public_health");
}

function isLiteratureCategory(place) {
  return hasPlaceTag(place, "literature") || hasPlaceTag(place, "poetry");
}

function isTheatreCategory(place) {
  return hasPlaceTag(place, "theatre");
}

function isPoliticsCategory(place) {
  return hasPlaceTag(place, "politics") || hasPlaceTag(place, "legal_history");
}

function isArtCategory(place) {
  return hasPlaceTag(place, "art") || hasPlaceTag(place, "music");
}

function isChurchCategory(place) {
  return place?.category === "place_of_worship"
    || hasPlaceTag(place, "church")
    || hasPlaceTag(place, "church_history");
}

function isMonumentCategory(place) {
  return Boolean(place) && (
    ["memorial", "monument", "boundary_stone", "tomb"].includes(place.category)
    || hasPlaceTag(place, "memorial")
    || hasPlaceTag(place, "war_memorial")
    || hasPlaceTag(place, "monument")
    || hasPlaceTag(place, "boundary_stone")
  );
}

function isEventCategory(place) {
  return Boolean(place) && place.dataSource === "event";
}

function isCourtCategory(place) {
  return Boolean(place) && place.category === "court";
}

function isGymCategory(place) {
  return Boolean(place) && place.category === "gym";
}

function isLeisureCategory(place) {
  return Boolean(place) && place.category === "leisure";
}

function isCampsiteCategory(place) {
  return Boolean(place) && (
    ["camp_site", "caravan_site"].includes(place.category)
    || hasPlaceTag(place, "camp_site")
    || hasPlaceTag(place, "caravan_site")
  );
}

// Every blue plaque belongs to the Plaques chip alone. Its tags (medicine,
// art, education...) describe the person or building it marks, so they must
// not list it under, or label it as, a topic chip. Amenity, transport and
// event keys are unaffected.
const BLUE_PLAQUE_EXCLUDED_FILTER_KEYS = new Set([
  "historic", "monuments", "history_general", "ww2", "royal", "social_history",
  "celebrity_association", "science", "education", "medicine", "literature",
  "theatre", "politics", "art", "churches", "church", "campsites", "legends", "film_tv",
]);

function computePlaceFilterMatch(place, filterKey) {
  if (BLUE_PLAQUE_EXCLUDED_FILTER_KEYS.has(filterKey) && isBluePlaqueCategory(place)) return false;
  return placeFilterMatchBody(place, filterKey);
}

function placeFilterMatchBody(place, filterKey) {
  switch (filterKey) {
    case "events": return isEventCategory(place);
    case "pubs": return isPubCategory(place);
    case "restaurants": return isRestaurantCategory(place);
    case "cafes": return isCafeCategory(place);
    case "shops": return isShopCategory(place);
    case "bus": return isBusCategory(place);
    case "underground": return isUndergroundCategory(place);
    case "national_rail": return isNationalRailCategory(place);
    case "parking": return isParkingCategory(place);
    case "plaques": return isPlaqueCategory(place);
    case "blue_plaques": return isBluePlaqueCategory(place);
    case "film_tv": return isFilmTvCategory(place);
    case "ww2": return isWw2Category(place);
    case "royal": return isRoyalCategory(place);
    case "history_general":
      return isHistoryCategory(place)
        && !isRoyalCategory(place)
        && !isWw2Category(place)
        && !isSocialHistoryCategory(place)
        && !isPlaqueCategory(place)
        && !isBluePlaqueCategory(place);
    // The subfilter keys FILTER_GROUPS uses. Without these four the "Historic
    // sites", "Monuments", "Churches" and "Campsites" toggles matched nothing,
    // so they hid every place they were meant to show and their icons were
    // unreachable -- which is what dropped memorials to a bare emoji.
    case "historic": return isHistoryCategory(place);
    case "monuments": return isMonumentCategory(place);
    case "churches": return isChurchCategory(place);
    case "campsites": return isCampsiteCategory(place);
    case "courts": return isCourtCategory(place);
    case "gyms": return isGymCategory(place);
    case "leisure": return isLeisureCategory(place);
    case "social_history": return isSocialHistoryCategory(place);
    case "celebrity_association": return isCelebrityAssociationCategory(place);
    case "science": return isScienceCategory(place);
    case "education": return isEducationCategory(place);
    case "medicine": return isMedicineCategory(place);
    case "literature": return isLiteratureCategory(place);
    case "theatre": return isTheatreCategory(place);
    case "politics": return isPoliticsCategory(place);
    case "art": return isArtCategory(place);
    case "church": return isChurchCategory(place);
    case "legends": return isLegendCategory(place);
    default: return false;
  }
}

// Which filters a place is in is asked once per place, per filter, per scan: a list scan, the map's pin lookup and the
// search index each walk every place (about 7,000) against every selected filter, and again when a dataset lands. A
// place's answer is a pure function of the fields listed below, so each answer is remembered on the place itself under a
// non-enumerable symbol (so a spread, a JSON copy or a structured clone leaves it behind, a reloaded or replaced place
// object starts empty, and nothing outlives its place). The fields are compared on
// every call, which costs a few property reads rather than the predicate chain: a place whose category, name, plaque
// colour and so on are corrected in place is classified afresh. The two arrays (categoryTags, folkloreTopics) are
// compared by identity and length, and the loader replaces them rather than editing their items.
const PLACE_FILTER_MATCH_KEY = Symbol("placeFilterMatch");

function placeFilterMatchRecord(place) {
  const record = place[PLACE_FILTER_MATCH_KEY];
  if (record
    && record.category === place.category
    && record.name === place.name
    && record.shop === place.shop
    && record.historic === place.historic
    && record.memorial === place.memorial
    && record.memorialType === place["memorial:type"]
    && record.colour === place.colour
    && record.dataSource === place.dataSource
    && record.folkloreCategory === place.folkloreCategory
    && record.folkloreTopics === place.folkloreTopics
    && record.categoryTags === place.categoryTags
    && record.folkloreTopicsLength === (place.folkloreTopics ? place.folkloreTopics.length : -1)
    && record.categoryTagsLength === (place.categoryTags ? place.categoryTags.length : -1)) return record;
  const fresh = {
    category: place.category,
    name: place.name,
    shop: place.shop,
    historic: place.historic,
    memorial: place.memorial,
    memorialType: place["memorial:type"],
    colour: place.colour,
    dataSource: place.dataSource,
    folkloreCategory: place.folkloreCategory,
    folkloreTopics: place.folkloreTopics,
    categoryTags: place.categoryTags,
    folkloreTopicsLength: place.folkloreTopics ? place.folkloreTopics.length : -1,
    categoryTagsLength: place.categoryTags ? place.categoryTags.length : -1,
    blue: undefined,
    results: Object.create(null),
  };
  Object.defineProperty(place, PLACE_FILTER_MATCH_KEY, { value: fresh, writable: true, configurable: true, enumerable: false });
  return fresh;
}

function matchesPlaceFilter(place, filterKey) {
  if (!place || typeof place !== "object" || !Object.isExtensible(place)) return computePlaceFilterMatch(place, filterKey);
  const record = placeFilterMatchRecord(place);
  let match = record.results[filterKey];
  if (match === undefined) {
    // The blue plaque test leads 19 of the ~35 filters, so it is worked out once per place, not once per filter.
    if (BLUE_PLAQUE_EXCLUDED_FILTER_KEYS.has(filterKey)) {
      if (record.blue === undefined) record.blue = Boolean(isBluePlaqueCategory(place));
      match = record.blue ? false : placeFilterMatchBody(place, filterKey);
    } else {
      match = placeFilterMatchBody(place, filterKey);
    }
    record.results[filterKey] = match;
  }
  return match;
}

function getTransportType(place) {
  if (isUndergroundCategory(place)) return "underground";
  if (isNationalRailCategory(place)) return "national_rail";
  if (isBusCategory(place)) return "bus";
  if (isParkingCategory(place)) return "parking";
  return "other";
}

// An icon <img> that fails to load (dropped request, 5xx) is retried with backoff so list rows, chips and
// panels do not stay blank for the whole session after one transient failure. Error events do not bubble,
// so the listener runs in the capture phase on the document.
(function installIconRetry() {
  if (typeof document === "undefined" || !document.addEventListener) return;
  const DELAYS = [800, 2500, 7000, 20000];
  document.addEventListener("error", (event) => {
    const img = event.target;
    if (!img || img.tagName !== "IMG") return;
    if (img.classList.contains("place-painting")) { placePaintingMissing(img); return; }
    const src = img.getAttribute("src") || "";
    if (!/(^|\/)data\/icons\//.test(src)) return;
    const attempt = Number(img.dataset.iconRetry || 0);
    if (attempt >= DELAYS.length) return;
    img.dataset.iconRetry = String(attempt + 1);
    setTimeout(() => {
      if (!img.isConnected || img.getAttribute("src") !== src) return;
      img.removeAttribute("src");
      img.setAttribute("src", src);
    }, DELAYS[attempt]);
  }, true);
  // A load that succeeds (the retry, or later a new src on the same element) starts the count afresh.
  document.addEventListener("load", (event) => {
    const img = event.target;
    if (img && img.tagName === "IMG" && img.dataset && img.dataset.iconRetry) delete img.dataset.iconRetry;
    if (img && img.tagName === "IMG" && img.classList.contains("place-painting")) placePaintingCame(img);
  }, true);
})();
