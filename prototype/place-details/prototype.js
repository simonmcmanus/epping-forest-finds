/*
 * Three variants of the place detail page, switchable via ?variant=a|b|c.
 * The example strip applies the same pattern to the data shapes already used
 * by the app: businesses, trees, paths, transport and historic places.
 * Throwaway prototype only; this is not production rendering code.
 */

const EXAMPLES = {
  restaurant: {
    kind: "Restaurant", group: "Food & drink", name: "Miller & Carter", icon: "restaurant.png",
    facts: [
      ["address", "Address", "High Road, Epping CM16 5HW"],
      ["hours", "Opening hours", "Mo–Su 12:00–23:00"],
      ["phone", "Phone", "+44 199 281 4807", "tel:+441992814807"],
      ["website", "Website", "millerandcarter.co.uk", "https://www.millerandcarter.co.uk/restaurants/east-of-england/millerandcartereppingforest"],
    ],
    context: {
      order: ["help", "locatedIn", "placesCloseBy"],
      help: { title: "Help check this place", subtitle: "Turn on location to see how far it is" },
      locatedIn: { title: "Leytonstone", subtitle: "Hollow Pond and Leyton Flats", icon: "pin", href: "/nearby/" },
      placesCloseBy: [
        { title: "Solaris Juice Bar", distance: "9m · < 1 min", type: "Restaurants", image: "restaurant.png" },
        { title: "Uzbegim", distance: "17m · < 1 min", type: "Restaurants", image: "restaurant.png" },
        { title: "Marrakech Delight", distance: "19m · < 1 min", type: "Restaurants", image: "restaurant.png" },
        { title: "Sainsbury's Local", distance: "26m · < 1 min", type: "Shops", image: "shop.png" },
        { title: "Subway", distance: "31m · < 1 min", type: "Restaurants", image: "restaurant.png" },
      ],
    },
  },
  pub: {
    kind: "Pub", group: "Food & drink", name: "King William IV", icon: "beer.png",
    facts: [
      ["address", "Address", "816 High Road Leyton, London E10 6AE"],
      ["hours", "Opening hours", "12:00–23:00"],
      ["phone", "Phone", "+44 20 8556 2460", "tel:+442085562460"],
      ["website", "Website", "williamthefourth.co.uk", "https://williamthefourth.co.uk/"],
    ],
    context: {
      order: ["locatedIn", "nearest", "related"],
      locatedIn: { title: "Leytonstone", subtitle: "Hollow Pond and Leyton Flats", icon: "pin", href: "/nearby/" },
      nearest: [
        { title: "Pubs & bars", subtitle: "51 pubs & bars within 30 min walk of this spot.", image: "beer.png" },
        { title: "Everything", subtitle: "1,315 locations within 30 min walk of this spot. A view of every category; your saved filters stay as they are", image: "walking.png" },
      ],
      related: [
        { title: "Food", subtitle: "552 food within 30 min walk of this spot.", image: "food.png" },
      ],
    },
  },
  cafe: {
    kind: "Café", group: "Food & drink", name: "8 Rocks", icon: "cafe.png",
    facts: [
      ["address", "Address", "238 High Road IG10 1RB"],
      ["website", "Website", "8rocks.co.uk", "https://8rocks.co.uk/"],
    ],
  },
  shop: {
    kind: "Shop", group: "Food & drink", name: "7 to Eleven Offy", icon: "shop.png",
    facts: [["address", "Address", "29 High Street, London E11 2AA"]],
  },
  tree: {
    kind: "Veteran tree", group: "Nature", name: "Bedford’s Oak", icon: "tree.png",
    facts: [
      ["record", "Record number", "23941"],
      ["status", "Register match", "Named in the register"],
      ["source", "Source", "Epping Forest Heritage Trust"],
    ],
    context: {
      order: ["locatedIn", "help", "nearest"],
      walk: { distance: "6km", time: "1h 12min" },
      locatedIn: { title: "Epping", subtitle: "Historic Monday market town", icon: "historic", href: "/nearby/" },
      help: { title: "Help check this tree", subtitle: "4.7km away", detail: "Walk within 10m to verify", reward: "up to +3 coins", href: "/nearby/" },
      nearest: [
        { title: "Trees", subtitle: "3 trees within 5 min walk of English Oak.", image: "tree.png" },
        { title: "Everything", subtitle: "11 locations within 5 min walk of English Oak. A view of every category; your saved filters stay as they are", image: "walking.png" },
      ],
    },
  },
  trail: {
    kind: "Waymarked trail", group: "Paths & trails", name: "Waltons Walk", icon: "waymarked.png",
    facts: [
      ["type", "Type", "Cycleway"],
      ["access", "Foot", "Designated"],
      ["surface", "Surface", "Asphalt"],
    ],
  },
  transport: {
    kind: "Train station", group: "Transport", name: "Epping", icon: "railway.png",
    facts: [
      ["type", "Type", "Train Station"],
      ["rail", "Railway", "Station"],
      ["source", "Source", "OpenStreetMap"],
    ],
  },
  historic: {
    kind: "Historic site", group: "History", name: "Loughton Camp", icon: "historic.png",
    facts: [
      ["type", "Type", "Historic site"],
      ["source", "Source", "OpenStreetMap"],
    ],
  },
};

const EXAMPLE_GROUPS = [
  ["Business", ["restaurant", "pub", "cafe", "shop"]],
  ["Forest features", ["tree", "trail"]],
  ["Other locations", ["transport", "historic"]],
];

const VARIANTS = [
  { key: "a", name: "Story-led", note: "A warmer hierarchy for places with a real description." },
  { key: "b", name: "At-a-glance", note: "Compact reusable fact boxes for every location type." },
  { key: "c", name: "Field guide", note: "A quieter editorial frame for local context." },
];

const ICON_MODES = [
  { key: "quiet", label: "Line", note: "Open, monoline symbols with no icon container." },
  { key: "soft", label: "Soft fill", note: "A restrained two-tone symbol with one recessed well." },
  { key: "generated", label: "PNG artwork", note: "Generated two-tone artwork at the same compact scale." },
  { key: "bright", label: "Illustrated", note: "Uses the app artwork where a clear match exists." },
];

const THEMES = [
  { key: "dark", label: "Dark" },
  { key: "light", label: "Light" },
];

const ICON_PATHS = {
  back: '<path d="m15 5-7 7 7 7"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.8 9h16.4M3.8 15h16.4M12 3.5c2.2 2.3 3.3 5.1 3.3 8.5s-1.1 6.2-3.3 8.5c-2.2-2.3-3.3-5.1-3.3-8.5S9.8 5.8 12 3.5Z"/>',
  phone: '<path d="M7.2 4.2 9.5 3l2 4.2-2 1.3c1 2.1 2.6 3.7 4.7 4.7l1.3-2 4.2 2-1.2 2.3c-.5 1-1.6 1.5-2.7 1.2C10.8 15.5 8.5 13.2 7.3 8.2c-.3-1.1.2-2.2 1.2-2.7Z"/>',
  check: '<path d="m5 12 4.2 4.2L19 6.5"/>',
  share: '<path d="M12 16V3M8 7l4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  arrow: '<path d="M5 12h13M13 6l6 6-6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  record: '<path d="M6 4h12v16H6zM9 8h6M9 12h6M9 16h4"/>',
  status: '<circle cx="12" cy="12" r="8.5"/><path d="m8 12 2.5 2.5L16.5 9"/>',
  source: '<path d="M5 4.5h14v15H5zM8 8h8M8 12h8M8 16h5"/>',
  shield: '<path d="M12 3 20 6v5.5c0 4.4-3.2 7.8-8 9.5-4.8-1.7-8-5.1-8-9.5V6l8-3Z"/><path d="m8.5 12 2.2 2.2 4.8-4.8"/>',
  type: '<path d="M4 7h16M7 4v16M17 4v16M4 17h16"/>',
  access: '<circle cx="12" cy="5" r="2"/><path d="M7 9h10M12 7v6m0 0-4 6m4-6 4 6"/>',
  surface: '<path d="m4 18 5-12 5 12 5-12"/>',
  rail: '<path d="M6 4h12v11H6zM8 19l2-4M16 19l-2-4M8 8h8M8 12h8"/>',
  sparkle: '<path d="m12 3 1.2 5.8L19 10l-5.8 1.2L12 17l-1.2-5.8L5 10l5.8-1.2L12 3Z"/>',
};

const BRIGHT_DETAIL_ICONS = {
  hours: '<svg class="fact-art fact-art--hours" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#e5ad4c"/><circle cx="12" cy="12" r="6.2" fill="#fff4cf"/><path d="M12 8.2v4.2l2.8 1.7" fill="none" stroke="#294437" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  website: '<svg class="fact-art fact-art--website" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#6bc7bd"/><path d="M3.5 12h17M12 3.2c2.4 2.3 3.6 5.2 3.6 8.8S14.4 18.5 12 20.8C9.6 18.5 8.4 15.6 8.4 12S9.6 5.5 12 3.2ZM5.8 6.7c1.8 1.1 3.9 1.7 6.2 1.7s4.4-.6 6.2-1.7M5.8 17.3c1.8-1.1 3.9-1.7 6.2-1.7s4.4.6 6.2 1.7" fill="none" stroke="#163e3a" stroke-width="1.25" stroke-linecap="round"/></svg>',
};

const POLISHED_SIMPLE_ICONS = {
  address: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 34S8 24.1 8 15.7a12 12 0 1 1 24 0C32 24.1 20 34 20 34Z" fill="#667f8c"/><path d="M20 31S10 22.7 10 15.7a10 10 0 1 1 20 0C30 22.7 20 31 20 31Z" fill="#d6e4e5"/><circle cx="20" cy="15.5" r="4" fill="#667f8c"/><circle cx="21.2" cy="14.3" r="1.3" fill="#d6e4e5"/></svg>',
  hours: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="#667f8c"/><circle cx="20" cy="19" r="13" fill="#d6e4e5"/><circle cx="20" cy="19" r="9.2" fill="#d6e4e5"/><path d="M20 12.5v6.8l5 3" fill="none" stroke="#667f8c" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  phone: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><rect x="5" y="5" width="30" height="30" rx="11" fill="#667f8c"/><rect x="7.5" y="7.5" width="25" height="25" rx="9" fill="#d6e4e5"/><path d="m13 11.5 4.1 6.2-2.7 2c1.5 2.7 3.4 4.6 6.2 6.2l2-2.7 6.2 4.1c-1 2.5-2.9 3.4-5.2 2.7-6.7-2-11.6-6.9-13.6-13.6-.7-2.3.2-4.2 3-4.9Z" fill="#667f8c"/><path d="m12.5 12.5 2.3 3.6" stroke="#d6e4e5" stroke-width="1.5" stroke-linecap="round"/></svg>',
  website: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="#667f8c"/><circle cx="20" cy="19" r="13" fill="#d6e4e5"/><path d="M7.5 19h25M20 6c3.1 3.2 4.7 7.5 4.7 13S23.1 28.8 20 32c-3.1-3.2-4.7-7.5-4.7-13S16.9 9.2 20 6ZM11 10.8c2.6 1.5 5.6 2.2 9 2.2s6.4-.7 9-2.2M11 27.2c2.6-1.5 5.6-2.2 9-2.2s6.4.7 9 2.2" fill="none" stroke="#667f8c" stroke-width="1.8" stroke-linecap="round"/></svg>',
  record: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><path d="M8 7h24v27H8z" fill="#667f8c"/><path d="M10 5h22v27H10z" fill="#d6e4e5"/><path d="M15 12h12M15 18h12M15 24h8" fill="none" stroke="#667f8c" stroke-width="2" stroke-linecap="round"/><path d="M10 9h22" stroke="#d6e4e5" stroke-width="2"/></svg>',
  status: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="#667f8c"/><circle cx="20" cy="19" r="13" fill="#d6e4e5"/><path d="m12 19.5 5.2 5.2L28 14" fill="none" stroke="#667f8c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="m13.2 18.5 2.2 2.2" fill="none" stroke="#d6e4e5" stroke-width="1.3" stroke-linecap="round"/></svg>',
  source: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><path d="M7 7h25v27H7z" fill="#667f8c"/><path d="M10 5h23v27H10z" fill="#d6e4e5"/><path d="M15 12h13M15 18h13M15 24h8" fill="none" stroke="#667f8c" stroke-width="2" stroke-linecap="round"/><path d="M10 9h23" stroke="#d6e4e5" stroke-width="2"/></svg>',
  type: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="#667f8c"/><circle cx="20" cy="19" r="13" fill="#d6e4e5"/><path d="M12 13h16M20 13v15" fill="none" stroke="#667f8c" stroke-width="3" stroke-linecap="round"/></svg>',
  access: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="#667f8c"/><circle cx="20" cy="19" r="13" fill="#d6e4e5"/><circle cx="21" cy="11.5" r="3" fill="#667f8c"/><path d="M13 17h14M20 15v9m0 0-6 9m6-9 6 9" fill="none" stroke="#667f8c" stroke-width="2.4" stroke-linecap="round"/></svg>',
  surface: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><rect x="5" y="5" width="30" height="30" rx="11" fill="#667f8c"/><rect x="8" y="7" width="24" height="26" rx="9" fill="#d6e4e5"/><path d="m10 27 5-15 5 15 5-15" fill="none" stroke="#667f8c" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  rail: '<svg class="fact-art fact-art--simple" viewBox="0 0 40 40" aria-hidden="true"><rect x="5" y="5" width="30" height="30" rx="11" fill="#667f8c"/><rect x="7.5" y="7.5" width="25" height="25" rx="9" fill="#d6e4e5"/><path d="M12 10h16v14H12zM14 29l2-5m8 5-2-5M15 15h10M15 20h10" fill="none" stroke="#667f8c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const GENERATED_DETAIL_ICONS = {
  address: "address-v1.png",
  hours: "hours-v1.png",
  phone: "phone-v1.png",
  website: "website-v1.png",
};

const COLOUR_MARK_ICONS = {
  address: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 28S6.5 19.6 6.5 12.6a9.5 9.5 0 1 1 19 0C25.5 19.6 16 28 16 28Z" fill="#e77d68"/><circle cx="16" cy="12.3" r="3.5" fill="#fff1d2"/><path d="M16 3.5c2.2 0 4.2.8 5.8 2.2" fill="none" stroke="#f3b563" stroke-width="2" stroke-linecap="round"/></svg>',
  hours: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#e5ad4c"/><circle cx="16" cy="16" r="8.1" fill="#fff4cf"/><path d="M16 10.8v5.6l4 2.4" fill="none" stroke="#294437" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  phone: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#9aaee5"/><path d="m10.4 9 3 5-2.2 1.6c1.2 2.4 2.8 4 5.2 5.2l1.6-2.2 5 3c-.8 2.1-2.1 3.1-3.9 2.7-5.8-1.4-10.1-5.7-11.5-11.5-.4-1.8.6-3.1 2.8-3.8Z" fill="#263b57"/></svg>',
  website: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#6bc7bd"/><path d="M4.8 16h22.4M16 4.2c3 2.8 4.4 6.8 4.4 11.8S19 25 16 27.8C13 25 11.6 21 11.6 16S13 7 16 4.2ZM8 8.4c2.3 1.3 5 2 8 2s5.7-.7 8-2M8 23.6c2.3-1.3 5-2 8-2s5.7.7 8 2" fill="none" stroke="#163e3a" stroke-width="1.7" stroke-linecap="round"/></svg>',
  record: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><path d="M8 5h16v22H8z" fill="#f0d49b"/><path d="M12 10h8M12 15h8M12 20h5" fill="none" stroke="#705735" stroke-width="1.8" stroke-linecap="round"/><path d="M8 8h16" stroke="#e5ad4c" stroke-width="3"/></svg>',
  status: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#8fc99e"/><path d="m9.5 16 4.1 4.1 8.9-9" fill="none" stroke="#1f503c" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  source: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 5h18v22H7z" fill="#a8c6dc"/><path d="M11 10h10M11 15h10M11 20h6" fill="none" stroke="#2b4859" stroke-width="1.8" stroke-linecap="round"/></svg>',
  type: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#b3c7dc"/><path d="M9 10h14M16 10v13" fill="none" stroke="#31465d" stroke-width="2.5" stroke-linecap="round"/></svg>',
  access: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#a7d5aa"/><circle cx="17" cy="9.5" r="2.3" fill="#31563d"/><path d="M11 14h10M16 12v7m0 0-4.5 7m4.5-7 4.5 7" fill="none" stroke="#31563d" stroke-width="2" stroke-linecap="round"/></svg>',
  surface: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#d3ae76"/><path d="m8 23 5-14 5 14 5-14" fill="none" stroke="#5f4930" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  rail: '<svg class="fact-art fact-art--marks" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#b4c4dd"/><path d="M9 7h14v13H9zM11 25l2-5m8 5-2-5M12 11h8M12 16h8" fill="none" stroke="#354a66" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

let currentVariant = "a";
let currentExample = "restaurant";
let currentIconMode = "bright";
let currentTheme = "dark";

function uiIcon(name) {
  return `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ICON_PATHS.sparkle}</svg>`;
}

function exampleIcon(example, className = "") {
  return `<span class="category-icon ${className}"><img src="/data/icons/${example.icon}" alt=""></span>`;
}

function factIcon(kind) {
  const iconName = { address: "pin", hours: "clock", website: "globe", phone: "phone" }[kind] || kind;
  if (currentIconMode === "quiet") return `<span class="fact-icon fact-icon--quiet fact-icon--${kind}">${POLISHED_SIMPLE_ICONS[kind] || uiIcon(iconName)}</span>`;
  if (currentIconMode === "soft") return `<span class="fact-icon fact-icon--soft fact-icon--${kind}">${POLISHED_SIMPLE_ICONS[kind] || uiIcon(iconName)}</span>`;
  if (currentIconMode === "generated" && GENERATED_DETAIL_ICONS[kind]) return `<span class="fact-icon fact-icon--generated fact-icon--${kind}"><img src="/data/icons/detail/${GENERATED_DETAIL_ICONS[kind]}" alt=""></span>`;
  if (currentIconMode === "marks") return `<span class="fact-icon fact-icon--soft fact-icon--${kind}">${POLISHED_SIMPLE_ICONS[kind] || uiIcon(iconName)}</span>`;
  if (BRIGHT_DETAIL_ICONS[kind]) return `<span class="fact-icon fact-icon--bright fact-icon--${kind}">${BRIGHT_DETAIL_ICONS[kind]}</span>`;
  const art = { address: "pin.png", phone: "landmark-telephone.png", distance: "distance.png", record: "history.png", status: "tick.png", source: "landmark-information.png", access: "walking.png", surface: "road.png", rail: "railway.png" }[kind];
  if (art) return `<span class="fact-icon fact-icon--${kind}"><img src="/data/icons/${art}" alt=""></span>`;
  return `<span class="fact-icon fact-icon--${kind}">${uiIcon(iconName)}</span>`;
}

function artIcon(name, className = "") {
  return `<img class="art-icon ${className}" src="/data/icons/${name}.png" alt="">`;
}

function panelNav(example) {
  return `<div class="panel-nav"><button type="button">${uiIcon("back")}<span>Back to ${example.group}</span></button><span>Location details</span></div>`;
}

function actionRow() {
  const check = ["restaurant", "pub", "cafe", "shop", "tree", "historic"].includes(currentExample)
    ? `<button class="action action--primary" type="button">${uiIcon("shield")} Check</button>` : "";
  return `<div class="action-row">${check}<button class="action action--map" type="button" aria-label="Open in Maps">${artIcon("pin")}</button><button class="action action--share" type="button" aria-label="Share place">${uiIcon("share")}</button></div>`;
}

function factItem([kind, label, value, href]) {
  const content = `<span class="detail-link-icon">${factIcon(kind)}</span><span><small>${label}</small><strong>${value}</strong></span>`;
  return href
    ? `<a class="clickable-tile" href="${href}">${content}<span class="tile-arrow">${uiIcon("chevron")}</span></a>`
    : `<div class="fact-row">${content}</div>`;
}

function infoBoxes(facts) {
  return `<div class="info-boxes" aria-label="Key facts">${facts.slice(0, 3).map(([kind, label, value]) => `<div class="info-box info-box--${kind}">${factIcon(kind)}<span><small>${label}</small><strong>${value}</strong></span></div>`).join("")}</div><p class="pattern-caption">Same compact info-box component · only fields present in this record are shown</p>`;
}

function remainingDetails(facts) {
  const rest = facts.slice(3);
  return rest.length ? `<section class="fact-stack"><div class="section-label"><span>More details</span><span class="source-chip">Existing record fields</span></div>${rest.map(factItem).join("")}</section>` : "";
}

function sectionHeading(label, href = "") {
  return `<div class="section-label"><span>${label}</span>${href ? `<a class="see-all-link" href="${href}">See all ${uiIcon("chevron")}</a>` : ""}</div>`;
}

function locationIcon(item) {
  if (item.image) return `<img class="location-tile-icon" src="/data/icons/${item.image}" alt="">`;
  const art = { pin: "pin.png", historic: "historic.png" }[item.icon];
  if (art) return `<img class="location-tile-icon" src="/data/icons/${art}" alt="">`;
  return `<span class="location-tile-glyph">${uiIcon(item.icon || "pin")}</span>`;
}

function locationTile(item) {
  const meta = item.distance ? `<div class="location-tile-meta"><span class="distance-chip">${item.distance}<img src="/data/icons/walking.png" alt=""></span><span class="location-type">· ${item.type}</span></div>` : (item.subtitle ? `<span class="location-tile-subtitle">${item.subtitle}</span>` : "");
  return `<a class="clickable-tile location-tile${item.className ? ` ${item.className}` : ""}" href="${item.href || "/nearby/"}">${locationIcon(item)}<span class="location-tile-copy"><strong>${item.title}</strong>${meta}</span><span class="tile-arrow">${uiIcon("chevron")}</span></a>`;
}

function helpCheckCard(help, isTree = false) {
  return `<a class="clickable-tile help-check-card${isTree ? " help-check-card--tree" : ""}" href="${help.href || "/nearby/"}"><span class="help-check-icon">${uiIcon("shield")}</span><span class="help-check-copy"><strong>${help.title}</strong><small>${help.subtitle}</small>${help.detail ? `<span class="help-check-detail">${uiIcon("sparkle")}${help.detail}</span>` : ""}</span>${help.reward ? `<span class="help-reward">${help.reward}</span>` : ""}<span class="tile-arrow">${uiIcon("chevron")}</span></a>`;
}

function walkSummary(example) {
  const walk = example.context?.walk;
  if (!walk) return "";
  return `<section class="walk-summary" aria-label="Walk from your location"><div class="walk-stat"><span class="walk-stat-icon">${artIcon("distance")}</span><span><small>Distance</small><strong>${walk.distance}</strong></span></div><div class="walk-stat"><span class="walk-stat-icon walk-stat-icon--time">${uiIcon("clock")}</span><span><small>Walk time</small><strong>${walk.time}</strong></span></div></section>`;
}

function locationSections(example) {
  const context = example.context;
  if (!context) return "";
  const renderers = {
    help: () => context.help ? helpCheckCard(context.help, currentExample === "tree") : "",
    locatedIn: () => context.locatedIn ? `<section class="location-section">${sectionHeading("Located in")}${locationTile(context.locatedIn)}</section>` : "",
    placesCloseBy: () => context.placesCloseBy?.length ? `<section class="location-section"><div class="section-label"><span>Places close by</span></div><div class="location-list">${context.placesCloseBy.map(locationTile).join("")}</div></section>` : "",
    nearest: () => context.nearest?.length ? `<section class="location-section"><div class="section-label"><span>Nearest</span></div><div class="location-list">${context.nearest.map(locationTile).join("")}</div></section>` : "",
    related: () => context.related?.length ? `<section class="location-section"><div class="section-label"><span>Related</span></div><div class="location-list">${context.related.map(locationTile).join("")}</div></section>` : "",
  };
  return (context.order || Object.keys(renderers)).map((key) => renderers[key]?.() || "").join("");
}

function exploreSection() {
  return `<section class="explore-section"><div class="section-label"><span>Explore other finds</span><a class="see-all-link" href="/nearby/">See all nearby ${uiIcon("chevron")}</a></div><div class="explore-list"><a class="clickable-tile explore-tile" href="/nearby/trees/"><img src="/data/icons/tree.png" alt=""><span><small>Nature</small><strong>Veteran trees</strong></span><span class="tile-arrow">${uiIcon("chevron")}</span></a><a class="clickable-tile explore-tile" href="/nearby/paths/"><img src="/data/icons/waymarked.png" alt=""><span><small>Paths &amp; trails</small><strong>Forest paths</strong></span><span class="tile-arrow">${uiIcon("chevron")}</span></a><a class="clickable-tile explore-tile" href="/nearby/food/"><img src="/data/icons/food.png" alt=""><span><small>Food &amp; drink</small><strong>More places to eat</strong></span><span class="tile-arrow">${uiIcon("chevron")}</span></a></div></section>`;
}

function header(example, intro = "") {
  return `<header class="place-header"><div class="header-top"><span class="header-eyebrow">${example.kind}</span><span class="header-spacer"></span></div><div class="header-identity">${exampleIcon(example)}<div><h1>${example.name}</h1><p>${example.kind}</p>${intro ? `<span class="header-intro">${intro}</span>` : ""}</div></div></header>`;
}

function shell(content, className) {
  return `<section class="detail-demo ${className}" data-example="${currentExample}" data-icon-style="${currentIconMode}">${content}${className === "concept-glance" ? `<p class="applies-note">Pattern examples above: business details, veteran trees, trails, transport and historic places all use the same box rhythm with different facts.</p>` : ""}</section>`;
}

function variantA(example) {
  return shell(`${header(example)}<div class="story-body">${panelNav(example)}${walkSummary(example)}${actionRow()}<section class="story-facts"><div class="section-label"><span>Useful details</span><span class="source-chip">Existing record fields</span></div><div class="story-fact-grid">${example.facts.map(factItem).join("")}</div></section>${locationSections(example)}${exploreSection()}</div>`, "concept-story");
}

function variantB(example) {
  return shell(`${header(example)}<div class="glance-body">${panelNav(example)}${actionRow()}${infoBoxes(example.facts)}${remainingDetails(example.facts)}${locationSections(example)}${exploreSection()}</div>`, "concept-glance");
}

function variantC(example) {
  return shell(`${header(example, "A quieter frame for local context")}<div class="guide-body">${panelNav(example)}<div class="guide-ribbon"><span>${uiIcon("sparkle")} RECORD VIEW</span><span>Only known details</span></div><div class="guide-hero"><div class="guide-hero-icon">${exampleIcon(example)}</div><div><strong>${example.kind}</strong><p>${example.name}</p></div></div>${actionRow()}<section class="guide-section"><div class="section-label"><span>At a glance</span></div>${infoBoxes(example.facts)}</section>${remainingDetails(example.facts)}${locationSections(example)}${exploreSection()}</div>`, "concept-guide");
}

const renderers = { a: variantA, b: variantB, c: variantC };

function renderExamples() {
  document.getElementById("exampleControls").innerHTML = EXAMPLE_GROUPS.map(([group, keys]) => `<div class="example-group"><span>${group}</span><div>${keys.map((key) => `<button type="button" class="example-button${key === currentExample ? " is-selected" : ""}" data-example="${key}">${EXAMPLES[key].kind}</button>`).join("")}</div></div>`).join("");
  document.querySelectorAll(".example-button").forEach((button) => button.addEventListener("click", () => setExample(button.dataset.example)));
}

function renderIconControls() {
  document.getElementById("iconControls").innerHTML = `<div class="icon-controls-copy"><strong>Story-led useful details</strong><small>Compare simple icon drawing styles at the same scale</small></div><div class="icon-mode-buttons">${ICON_MODES.map((mode) => `<button type="button" class="icon-mode-button${mode.key === currentIconMode ? " is-selected" : ""}" data-icon-mode="${mode.key}">${mode.label}</button>`).join("")}</div>`;
  document.querySelectorAll(".icon-mode-button").forEach((button) => button.addEventListener("click", () => setIconMode(button.dataset.iconMode)));
}

function renderThemeControls() {
  document.getElementById("themeControls").innerHTML = `<div class="theme-controls-copy"><strong>Preview surface</strong><small>Check the same Story-led treatment in both themes</small></div><div class="theme-mode-buttons">${THEMES.map((theme) => `<button type="button" class="theme-mode-button${theme.key === currentTheme ? " is-selected" : ""}" data-theme-mode="${theme.key}">${theme.label}</button>`).join("")}</div>`;
  document.querySelectorAll(".theme-mode-button").forEach((button) => button.addEventListener("click", () => setTheme(button.dataset.themeMode)));
}

function setIconMode(next, updateUrl = true) {
  if (!ICON_MODES.some((mode) => mode.key === next)) return;
  currentIconMode = next;
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("iconStyle", currentIconMode);
    window.history.replaceState({}, "", url);
  }
  renderIconControls();
  renderVariant(false);
}

function setTheme(next, updateUrl = true) {
  if (!THEMES.some((theme) => theme.key === next)) return;
  currentTheme = next;
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("theme", currentTheme);
    window.history.replaceState({}, "", url);
  }
  renderThemeControls();
  renderVariant(false);
}

function setExample(next, updateUrl = true) {
  if (!EXAMPLES[next]) return;
  currentExample = next;
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("example", currentExample);
    window.history.replaceState({}, "", url);
  }
  renderExamples();
  renderVariant(false);
}

function renderVariant(updateUrl = true) {
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("variant", currentVariant);
    window.history.replaceState({}, "", url);
  }
  const variant = VARIANTS.find((item) => item.key === currentVariant);
  const example = EXAMPLES[currentExample];
  document.getElementById("prototypeRoot").innerHTML = renderers[currentVariant](example);
  document.getElementById("variantLabel").innerHTML = `<strong>${variant.key.toUpperCase()}</strong><span>${variant.name}</span><small>${variant.note}</small>`;
  document.body.dataset.variant = currentVariant;
  document.body.dataset.theme = currentTheme;
  document.title = `${variant.name} ${example.kind} prototype | Epping Forest Finds`;
}

document.querySelectorAll(".prototype-switcher button").forEach((button) => button.addEventListener("click", () => {
  const index = VARIANTS.findIndex((variant) => variant.key === currentVariant);
  currentVariant = VARIANTS[(index + Number(button.dataset.step) + VARIANTS.length) % VARIANTS.length].key;
  renderVariant();
}));

document.addEventListener("keydown", (event) => {
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const index = VARIANTS.findIndex((variant) => variant.key === currentVariant);
  const step = event.key === "ArrowRight" ? 1 : -1;
  currentVariant = VARIANTS[(index + step + VARIANTS.length) % VARIANTS.length].key;
  renderVariant();
});

const params = new URLSearchParams(window.location.search);
currentVariant = VARIANTS.some((variant) => variant.key === params.get("variant")) ? params.get("variant") : "a";
currentExample = EXAMPLES[params.get("example")] ? params.get("example") : "restaurant";
currentIconMode = ICON_MODES.some((mode) => mode.key === params.get("iconStyle")) ? params.get("iconStyle") : "quiet";
currentTheme = THEMES.some((theme) => theme.key === params.get("theme")) ? params.get("theme") : "dark";
renderExamples();
renderIconControls();
renderThemeControls();
renderVariant(false);
