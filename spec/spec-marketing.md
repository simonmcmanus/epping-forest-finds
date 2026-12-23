# Marketing, Positioning & Public Homepage Specification

Owns the words and the public-facing surfaces of Epping Forest Finds: the
positioning, the approved phrase bank, the marketing homepage at `/`, the
mailing-list sign-up, the social sharing assets, and the hero image.

ChatGPT owns this spec and the marketing surfaces. Claude owns app copy,
metadata, onboarding and the manifest. The phrase bank is a reference for
consistent wording, not a shared runtime dependency: changing marketing copy
does not require editing app files. Cross-surface wording changes are handed
to the app owner for a separate change. See `spec/agents.md` for file ownership.

It does **not** own the alpha access gate — who may reach the app's screens
(`/nearby`, `/nearby/search`, `/nearby/filter`, `/settings`, `/feedback`), how the shared
secret link works, or the edge function that enforces it. That belongs in
`spec-alpha-access.md`. This spec only defines the *call to action* that the
gate's state selects between (§8).

## 1. Why the homepage exists

Before this spec, `/` served the map itself. `index.html` carried a comment
saying so explicitly — *"no filler copy on a page whose whole job is to be a
map"* — and that was a reasonable position for an app-only site, but it meant
the site's strongest URL was a `<canvas>` element with nothing indexable
behind it, sitting at priority 1.0 in `sitemap.xml`. The weekly ledger reports
were carrying discovery on their own (see the header comment in
`scripts/generate-sitemap.js`).

The alpha gate forces the app off `/` anyway. The homepage that replaces it is
therefore **not a temporary alpha landing page**. It is the permanent public
front door:

| Path | Role | Audience |
| --- | --- | --- |
| `/` | Marketing homepage — explains the app, ranks in search, collects sign-ups | Everyone |
| `/nearby` | The map application's entry point (`/app` redirects here) | Everyone |
| `/reports/` | Weekly Epping Forest Ledger | Everyone — the main organic discovery path |
| `/terms.html` | Privacy & terms (including Community checks and optional sign-in, §13) | Everyone |

The alpha is over: the map is open to everyone. The homepage stayed where it
was and only the call-to-action element changed (§8). No URL moves, no redirects are added, and
no accumulated search ranking is reset.

## 2. Positioning

**What it is:** a free, offline-first field map of Epping Forest.

**Who it is for:** people already walking in or heading to Epping Forest —
dog walkers, runners, families, cyclists, tree enthusiasts, and visitors who
do not know the forest. Local, repeat, on-foot.

**The problem it solves:** the forest has patchy-to-absent mobile coverage.
General-purpose map apps degrade to a blank grid exactly when you need them,
and none of them know where the veteran trees, the gates, or the cattle are.

**What makes it different, in order of distinctiveness:**

1. **24,906 veteran trees.** The complete Veteran Tree Register, searchable by
   physical tag number, with navigation to individual trees and estimated ages.
2. **It works with no signal.** Downloaded map data remains available offline.
3. **Grazing cattle positions.** GPS collar data from the Nofence open API is
   refreshed periodically over the network; offline positions may be out of date.

Lead feature and social copy with the trees and their tag numbers. Keep the
hero's offline headline, with tree discovery in its supporting copy.

## 3. Phrase bank

These are the approved marketing phrases. Other surface owners may adopt them
independently; marketing changes do not automatically change those surfaces.

### 3.1 Hero headline

> **Your guide to Epping Forest. No Signal Necessary.**

"No Signal Necessary." sits on its own line, set smaller than "Your guide to
Epping Forest." so the first line leads.

### 3.2 Hero sub-line

> A free, offline map of Epping Forest, open to everyone. Find 24,906 veteran trees, forest paths, pubs and grazing cattle. It covers the towns around the forest, from Epping in the north to Leytonstone in the south.

### 3.3 One-line description (meta description, manifest, store listings)

> Explore 24,906 veteran trees in Epping Forest. Find trees by tag number,
> navigate to them and discover their estimated ages with an offline map.

### 3.4 Pillar headings and bodies

**Works where your phone doesn't**
> Download once, then explore the trees, paths and landmarks without a signal.

**Get to know the old trees**
> Look up a tree’s tag number to find its species, record and estimated age.

**Follow the longhorns**
> See the latest reported cattle locations from their GPS collars. Positions refresh while online; offline, you’ll see the last saved positions, which may be out of date.

**Everything else you need out there**
> 9,162 paths and bridleways. 1,301 pubs, cafés and shops. 1,597 car parks,
> benches, toilets and gates. 1,106 bus stops and stations. All within walking
> distance of the forest.

### 3.5 Short forms

- Social/sharing line: **Find Epping Forest’s veteran trees by tag number, navigate to them and discover their estimated ages on an offline map.**
- Free/access line: **Free. No account needed. No signal needed.**

### 3.6 Banned phrases

Each of these contradicts something the project has already published:

| Do not use | Why |
| --- | --- |
| "No ads", "ad-free", "never any advertising" | `terms.html` §4 explicitly reserves the right to show sponsored or advertising content in future. |
| "Never get lost", "always know where you are", any safety promise | `terms.html` §11 disclaims accuracy and completeness. Do not imply navigational safety. |
| "Real-time" cattle or no network requests after download | Cattle move. Positions refresh periodically over the network; offline positions are the last saved ones and may be out of date. Repeat this caveat in the cattle pillar, offline section and FAQ, including its JSON-LD. |
| "Anonymous" applied to mailing-list sign-ups | The mailing list is identifiable personal data. Only the *tracking* data is anonymous (see §9.4). |
| Any hand-written feature count | Counts drift. They are generated — see §4. |

### 3.7 Tone

Warm, plain and concise. Lead with what the app does. Keep contractions, but cut
jokes, rhetorical questions and repeated explanations that delay the useful point.
Keep the age-estimate and offline cattle caveats explicit.

Avoid: exclamation marks, "revolutionise", "seamless", "experience" as a noun,
"powered by", emoji in body copy, and stacked superlatives. If a sentence would
sound odd said out loud on a footpath, rewrite it.

## 4. Feature counts are generated, never written

The counts in §3.4 are real values from the current checkout:

| Figure | Source |
| --- | --- |
| 24,906 veteran trees | `data/trees/index.json` → `recordCount` |
| 9,162 paths | feature count, `data/local-paths.geojson` |
| 1,301 food & drink | feature count, `data/local-landmarks-food.geojson` |
| 1,597 facilities | feature count, `data/local-landmarks-facilities.geojson` |
| 1,106 transport | feature count, `data/local-landmarks-transport.geojson` |

**The homepage must never be able to quote a stale number.** `spec.md` states
approximately 500 food, 1,100 facilities and 520 transport features — all three
are now stale by a wide margin, which is precisely the drift a public page
cannot afford. (Those `spec.md` figures should be corrected separately.)

Implementation: the counts are written into the committed `index.html`.
`test/home-counts.test.js` holds the grouped inventory to
`scripts/report/map-inventory.js`, the same classifier that supplies the
Ledger, and holds the headline tree claim to `scripts/count-datasets.js`. A
dataset or classification change fails the suite, and the copy is corrected
in the same change.

Correcting it is `scripts/sync-homepage-counts.js`'s job, not a hand edit. It
rewrites the inventory total, group totals, subfilter rows and per-town counts (`#townCounts`, §6.4) in `index.html`,
as well as the headline figures in §3.4 and §4 of this document, from the
current data. `--check` reports drift without changing anything and exits
non-zero. It also regenerates, and `--check` verifies, `assets/home/place-grid.json`
(`scripts/build-home-place-grid.js`): the inventory's places, water and trees baked into a 0.001-degree
(about 111 m) grid, stored per sub-category as sparse `[cellIndexDelta, count, ...]` lists with a
key-to-group map, about 24 KB raw. Summing a key over every cell equals its inventory figure; trees
without coordinates sit under `unplaced` and count only when a view takes in the whole grid.
`assets/home/place-grid-count.js` (`countInBounds(grid, {south, west, north, east})` returning
`{total, byKey, byGroup}`; loads in Node or as a classic script setting `window.PlaceGridCount`) totals
what is inside the map's visible bounds, exact for whole cells and approximate to within one cell
for the cells a view only partly covers. `test/home-place-grid.test.js` guards all of it.

The homepage shows counts only. Each group lists its categories as links to the
matching `/nearby/<slug>/` page with the category's count beside it; empty
categories are hidden. On a wide screen (min-width 760px) the lists are always
open and the expand control is hidden; on a phone they start collapsed behind
a "Show … categories" summary. Without JavaScript they stay collapsed with the
summary usable. There are no per-place lists or search on the homepage, so no generated per-category data
files: the figures are checked against the map's own classification
(`scripts/report/map-inventory.js`, and in the browser against the app's
`placeLabelFilterKey` over the loaded places).

It exists because the test alone left a person in the loop, and the weekly
ledger run (`spec-weekly-report.md`) changes the food dataset unattended: every
data change it proposed therefore arrived with this suite already red, and a
pull request that always fails is one nobody merges. Run it after anything
that adds or removes features from a quoted dataset.

Counting at build time was the other option and was rejected: the homepage
would then only exist after `npm run build`, which breaks running the site from
a plain checkout — the project's stated constraint — and would leave the e2e
suite with no page to load. A test gives the same guarantee without making the
page a build artifact.

Run `node scripts/count-datasets.js` to print the current values. Counts are
rendered with thousands separators.

## 5. Homepage structure

Copy stays brief: no introductory filler above the inventory or offline steps;
tree captions give one action each. The signup introduction is the opt-in statement: “By choosing “Sign up for updates”, you agree to receive emails from Epping Forest Finds: news about the app, and weekly Epping Forest Ledger updates.” It is byte-identical to `CONSENT_WORDING` in `netlify/functions/subscribe.js`.
FAQ answers match their JSON-LD wording. The veteran-tree card uses the oak-leaf
brand icon. These edits preserve the signup consent wording and mailing scope.

`/` is plain, static, server-rendered HTML. **All copy is present without
JavaScript** — a share target that needs JS to say what it is, isn't one. JS is
permitted only to enhance the sign-up form (inline validation, async submit), to
offer the town filter and map in "What's on the map" (§6.4) and to add motion that
never gates content.

**Motion** stays subtle and professional. The hero copy rises in on load and
the hero photo fades in (CSS only). Section headings, intros and cards fade up
about 16px as they scroll into view, siblings in a row staggered by 90ms (capped
at three steps); `assets/home/home.js` adds the hidden state only when
IntersectionObserver exists, so without JavaScript everything is simply shown.
Cards lift 3px with a deeper shadow on hover (pointer devices only), the tag
photo scales 3%, and buttons nudge up on hover and press down on click.
`prefers-reduced-motion: reduce` turns all of it off.

Sections, in order:

1. **Hero** — the line-art longhorn (§7) as background, headline (§3.1),
   sub-line (§3.2), and the primary CTA element (§8). “Open the map” (to `/nearby`)
   is the hero's one filled button; the Ledger link beside it is a secondary outline button
   (`cta-ghost`), so the page has a single primary action. The photo caption uses
   white text on an opaque dark-green backing for contrast across the image,
   running flush to the photo's left, right and bottom edges with no inset.
   The photo uses shared 480, 768, 960, 1280 and 1600px WebP variants with
   responsive `srcset`/`sizes` and the original JPEG fallback. Its high-priority
   preload matches the WebP candidates and sizes, downloading only the selected
   image. Preserve the full-width crop and intrinsic 4:3 dimensions.
2. **What's on the map** — directly after the hero, followed by the Ledger card (item 8) and then sign-up; one interactive view (§6.4) ending in a neutral inventory, matching the Ledger's
   categorisation: a headline total with a 44px map-pin icon
   (`map-icons/all-finds.png`) to its left, the six app filter groups (Nature, Food,
   Transport, History, Locations and Stories) as tiles (icon, count and name, with a
   row of the group's sub-category icons that opens its list of every subfilter
   and count, shut by default; §6.4), then
   a full-width row for always-shown facilities. Each tile uses an
   independent homepage copy of the corresponding app category icon, with a
   smaller app icon beside every subcategory in the opened list; both icon
   columns are centred on one axis, and a long label wraps onto a second line
   with its count staying beside the first line. The
   Plaques, Stories, Legends and WWII sites icons are byte copies of the app's
   `blue-plaques.png`, `stories.png`, `ghost.png` (Legends) and `wwII.png` held in `map-icons/`, so they
   change together with the app art without marketing loading app assets. The
   Group tile headers and subcategory labels are ordinary links to their matching
   `/nearby/<slug>/` filtered map pages (for example, Pubs & bars links to
   `/nearby/pubs/`), so the homepage does not provide a separate category
   search or results UI. The links work without JavaScript. The
   header brand mark is the transparent oak leaf from the app icon, without
   the app icon's yellow background, shown at 44px (36px on phones), with the
   brand name and Ledger link each kept to one line. The hero starts directly
   with its headline; there is no eyebrow repeating the offline promise.
3. **Three feature cards** — offline, veteran trees and cattle (§3.4). White
   cards have rounded borders, shadows and 80px centred independent brand
   icons from `assets/home/`, with centred headings. Use three equal columns
   on wide screens and stack them on mobile.
4. **What’s with the tree tags?** — directly after the feature cards, explain
   searching physical tag numbers, names, species and place terms, navigating
   to a specific tree and checking its tag on arrival. The search caption
   explains that results are ranked by relevance and nearby distance before
   appearing on the map. Note that some tree data may be inaccurate, invite issue
   reports, and say that these will be passed on to the City of London. Show
   three app screenshots: searching its number,
   following its route and viewing its estimated age. Use each screenshot
   caption for the matching explanation rather than repeating the same three
   points in a separate list. Captions open with a bold step number, 1 to 3, in
   the order the screenshots appear. On wide screens, keep the three cards in one
   row. Load these supporting images lazily. The navigation caption explains
   that routes try to favour scenic forest paths and alleyways, without
   guaranteeing them. The screenshots are interim real captures from the app
   (`app-search.jpg`, `app-nearby-route.png`, `app-tree-age.png`), at
   iPhone 18 Pro Max screen size (1320x2868 px) and scaled down by CSS. Each has a dark twin (`app-search-dark.jpg`, `app-nearby-route-dark.png`, `app-tree-age-dark.png`); both themes are captured from the current app by `scripts/capture-home-dark-app-shots.js [baseURL] [light|dark]` in the same figure: visitors whose `prefers-color-scheme` is dark see the dark file, everyone else the light one (the other is `display:none`, so one named image per phone; the hidden twin gets no reveal animation). The page follows the same preference (§11) and does not read the app's theme. Each is framed as a
   phone with a 4px dark-green rounded border and no card around it; its white
   caption card, exactly the phone's width, tucks behind the bottom of the
   phone, and the three caption cards stretch to a common height on wide
   screens. Phone and caption move as two objects: on reveal the phone rises
   further (28px against 10px) and its caption trails by 160ms; on hover the
   phone lifts 6px while the caption moves 1px. The phone's shadow stays tight
   (it deepens only slightly on hover) so it never smudges the caption card. Ages are educated guesses from recorded girth and
   species where data is available, not exact birthdays.
   The introduction pairs its heading and text with the circular tree-tag photo
   (27400) on the right on screens at least 640px wide. On smaller screens, centre
   the photo below the text. Keep its descriptive alt text and lazy loading, with
   no caption or separate section divider. The three app screenshots sit below
   this introduction at the full section width.
5. **Sign-up** — the mailing-list form (§9), boxed in warm cream with a gold
   left border accent using the app icon's gold (`#f3d36b`), matching the
   Ledger card's accent placement. A 52px envelope icon
   (`assets/home/mail.png`, shaded cream and gold with dark-green outline, in the style of
   the homepage map pin), 44px, sits on the heading's line, vertically centred
   on it, never on a line of its own. The section starts with this heading,
   without a repeated signup eyebrow. The layout is tight: email field and button share one row on wide
   screens (stacked on mobile). The introduction doubles as the explicit opt-in
   statement above the form; the privacy line sits below. Both use the full card
   content width; only the email-and-button row has a narrower cap. The opt-in
   statement covers news about the app and weekly Epping Forest Ledger updates.
6. **No signal? Here’s the plan** — three steps: open it once
   on signal, it downloads, it then works anywhere in the forest. The steps and
   the cattle note share one white shadowed card (like the map inventory), so
   there are no floating boxes. Each step has a round dark-green number badge
   with its bold title beside it and a short line beneath; the steps are split
   by thin rules — three columns on wide screens, stacked on mobile — with a
   small circled arrow on each rule showing the sequence. The card's footer is a
   green-tinted strip with the cow icon explaining that fresh cattle locations
   require a connection and saved positions may be stale. The strip's title and
   text use the steps' own sizes (`.steps strong`, `.steps span`), so the card
   reads as one type scale.
7. **FAQ** — headed “Good to know”, after the offline section, with `FAQPage` JSON-LD (§6.3).
   Covers signal, cost/account, tree data, cattle positions and coverage.
   The tree-data answer credits the City of London, acknowledges possible
   inaccuracies, and explains that we are working to understand and improve the
   data and report findings back to the City of London. The visible answer and
   JSON-LD use the same wording. It also states that Epping Forest Finds is not
   associated with the City of London and that the City of London has not
   confirmed it will update its own data from our updates.
   Each question links to its own stable fragment: `#faq-offline`, `#faq-free`,
   `#faq-tree-data`, `#faq-cattle` and `#faq-coverage`. Direct links scroll to
   the answer with breathing room above it and highlight the targeted row in
   warm cream, including with JavaScript disabled.
   No battery-use question. All answers stay visible (no accordion) in one
   white rounded card, each question-and-answer pair divided by a hairline;
   on wide screens the question sits in a left column beside its answer.
8. **From the Ledger** — directly after the map inventory (item 2) and before sign-up, so the map content leads the page: an
   inset editorial card matching the sign-up card's layout: responsive padding, a green left border and shadow, the “Round the forest · Every week”
   eyebrow above a 44px newspaper icon (`assets/home/ledger.png`, same style as
   the envelope) centred beside the heading, aligned like the sign-up card.
   It progressively loads the newest report listed at `/reports/` and displays
   its date and a full-width homepage adaptation of its opening summary (which
   starts “This week's Ledger” and removes references to report content below), followed by the leading local find,
   visit-planning update and upcoming event. Each preview shows only its
   category, title, date/status and place; it does not duplicate the report's
   longer descriptions. The primary button
   links directly to that latest edition; an “All editions” link still leads to
   `/reports/`. Without JavaScript, the primary link remains a working route to
   the editions index and the summary is omitted rather than becoming stale. The
   preview container ships `hidden` and is shown only once a real edition's summary
   and stories have rendered, so a visitor without JavaScript, or one whose edition
   cannot load, never sees the placeholder line.
9. **Footer** — "Created and curated by AI with oversight from Simon McManus"
   (linking to `simonmcmanus.com`), an "AI can make mistakes, please report
   them here" GitHub issues link, and `/terms.html`. No separate
   dataset-attribution paragraph; source explanations remain in the FAQ. The
   reports index (`scripts/generate-reports-index.js`) uses the same footer copy. Its closing note reads “The map is free for everyone. Sign up to get the weekly Ledger by email.” above a “Get updates →” link to `/#signup`.

### 5.1 Page weight and assets

The walking-distance pillar uses a shaded folded map (`assets/home/distance.png`)
and the location pillar uses the emerald-and-gold Nearby beacon
(`assets/home/logo.png`), stored as independent homepage copies.

The homepage's favicon (`assets/home/favicon.png`, oak on a rounded gold tile)
and Apple touch icon (`assets/home/apple-touch-icon.png`, oak-on-gold) are copies of the app's icons,
written by `scripts/generate-app-icon.py`, and `apple-mobile-web-app-title`
names a saved homepage "Epping Forest Finds".

The email, Ledger, tree-tag, FAQ and offline illustrations use transparent PNGs
with gentle shading and forest-green contours. “Good to know” uses a question-mark
speech bubble (`faq.png`); “No signal? Here’s the plan” uses a phone showing a
saved map (`offline.png`). Both sit beside their headings at 44px. The tree-tag section heading carries a
numbered metal-tag icon based on the adjacent photograph; the photograph stays
as the real-world example. Their masters and prompts live in
`assets/home/icon-sources/`. The reports index reuses the Ledger PNG. The
community section heading uses the map pin (`map-icons/pin.png`), not the
tree-tag icon of the tree-tags section above it.

The `/contribute` explainer's two-people, register, reviewed place, tag number and
standing-by-a-tree card icons and the homepage community section's three points (check a tree,
add a missing tree, flag a place) use the same illustrated style. Each is a
192px transparent PNG rendered by `node scripts/render-home-icons.js` from an
SVG master in `assets/home/icon-sources/`; the tag-number card reuses
`tree-tag.png`. They sit in the existing tiles (48px on `/contribute`, 40px in
the community panel) with the `.icon-art` class giving the artwork less padding,
and carry empty alt text because the card or point heading already names them.
The seven rank tiles on `/contribute` (Seedling 0, Sapling 5, Woodward 20, Warden 50,
Verderer 100, Conservator 250, Master of the Forest 500 coins) show the level coins
as the app does, but from the page's own copies, `assets/home/coins/<id>.webp` (176px
transparent lossless WebP files resized from the app's level coin art, shown at 88px
with a gold glow on a faint gold-tinted card; the page never loads `data/icons/`). Their
names and thresholds
must match `COMMUNITY_RANKS`. They stay `.info-card`s, so the page keeps exactly 12.
`coins/coin-simple.png` (96px, from the app's front coin) sits as a decorative 22px icon
before each value in the points list.

The `/contribute` closing "Ready to help?" panel is the only `.cta-panel` with decorative art: it adds `.cta-panel-art`, which scopes the coin picture and the badge (a decorative `aria-hidden` span with a CSS background image, shown from 760px, so no hidden lazy `<img>` exists on mobile), and below 760px pads the heading so the coin never overlaps text (checked at 320px, 200% text).

The `/contribute` hero carries a decorative `.coin-fan` of the seven rank coins (empty alt,
slightly overlapping, wrapping and shrinking on phones with no horizontal overflow). Below
Coins and ranks, a Badges section (`#badges-heading`) says badges are earned on the
device for milestones and award no coins, then lists the ten badges (First check, Ten
checks, Fifty checks, Second opinion, Tree finder, Place spotter, Week streak, Loughton
plaque hunter, Epping plaque hunter, Plaque completist) as `.badge-card`s (not
`.info-card`): an 80px lazy-loaded image with empty alt, the name and a one-line how-earned.
The grid is 2 columns on phones, 4 from 640px and 5 from 1000px. Badge PNGs are
160px copies in `assets/home/badges/<id>.png`. The closing call-to-action panel is flanked
by a coin and (from 760px) a badge. No animation is added.

- Homepage CSS, JavaScript and images live together in `assets/home/`.
  `index.html` references only that directory for local runtime assets. Brand
  and map icons are independent copies, so the homepage does not import app
  code; when the illustrated icon style changes, review and update these
  copies in the same change, preserving transparent backgrounds and readable
  small-size silhouettes.
- The root-scoped app service worker passes `assets/home/` requests directly
  to the browser without reading or writing app/data caches, including for
  returning app users. Marketing releases therefore need no app cache bump.
- Dataset counts remain a read-only checked dependency. Data changes that alter
  counts require a coordinated marketing update, not imports of app code.

- The homepage must **not** load `css/base.css` or any other app stylesheet.
  It gets its own small stylesheet that redeclares only the brand tokens it
  needs (`terms.html` sets this precedent).
- It must **not** load any `js/*.js` from the app.
- It must **not** link `manifest.webmanifest`. If it did, visitors would
  install the *marketing page* as a PWA instead of the app. The manifest stays
  on `app.html` only.
- It must **not** register the service worker.
- The hero is a preloaded, compressed local photograph — never a render blocked
  behind JS. The display copy sits on an adjacent dark panel, so its contrast
  does not depend on the image.

Rationale: the page competes on mobile local search, where speed is a ranking
and conversion factor, and it is the one page that must load fast on a bad
connection.

## 6. Search

### 6.1 Target queries

Local and question-shaped:

- `epping forest map`, `epping forest offline map`, `map of epping forest`
- `veteran trees epping forest`, `ancient trees epping forest`
- `epping forest car parks`, `epping forest toilets`, `epping forest pubs walk`
- `where are the cows in epping forest`, `epping forest cattle`
- `epping forest walks`, `epping forest no phone signal`
- `epping forest paths map`, `epping forest bridleways`

Each target is answered by a real section on the page. No keyword-stuffed copy:
the FAQ and pillar sections cover these because they are the honest answers.

### 6.2 On-page requirements

- One `<h1>`, carrying the headline (§3.1).
- `<title>` and `meta description` from §3.3.
- `link rel=canonical` → `https://www.eppingforestfinds.uk/`. The homepage owns
  the root URL; `app.html` canonicalises to `/nearby`, its entry point.
- Semantic headings in order, descriptive `alt` text, real `<a>` elements.

### 6.3 Structured data

Inline JSON-LD:

- `WebSite` — name, URL, publisher.
- `SoftwareApplication` — name, `applicationCategory: TravelApplication`,
  `operatingSystem`, `offers` priced 0 GBP.
- `FAQPage` — the §5 FAQ entries. This is the cheapest available route to a
  rich result on the long-tail queries above.

Publisher/author is **Simon McManus**, contact `mcmanus.simon@gmail.com`.

### 6.4 Internal linking

The homepage and the weekly ledger currently do not link to each other. They
should: the homepage surfaces the latest reports (§5, item 6), and every
generated report links back to the homepage. This is what lifts both.

**One "What's on the map" view.** The section directly after the hero (§5 item 2) is a single interactive teaser
under one heading; its intro reads "Zoom and pan the map: the counts follow what you can see." The map is the
control: there is no list of towns on a working page. It uses `assets/home/home.css` only (which copies the app's
spacing and motion tokens): no app CSS, script or icon; the town badges (`assets/home/town-badges/`, byte copies of
`data/icons/town-<slug>-badge-96/192.png`) are the homepage's own.
- **Colour scheme.** The map and its panel follow the homepage's `prefers-color-scheme` (§11) through the same tokens: the stage, panel, tiles, pills, controls and tooltip are dark in the dark scheme, with the forest's woodland tint kept visible and the selected and hovered town fills eased so the bright gold does not glare. Text stays at least 4.5:1.

- **Layout and full-bleed stage.** From 760px wide the map fills the stage and a fixed-size summary panel floats on its
  right, about 43% of the stage (`clamp(20rem, 43%, 30rem)`, wider than the old `min(23rem, 46%)` card; the map is
  correspondingly smaller), as tall as the stage; its breakdown scrolls inside the panel when tiles are open. Narrower
  than 760px the page flows: the map, then the summary as a sheet under it (headline figure, then the group tiles in an auto-fitting grid, at least 8.5rem wide, so two or three to a row depending on width; an opened tile spans the full row and the tiles after it follow in DOM order, so Tab order matches the visual order). The panel never changes size between the forest, part of the forest and a town. The section's tint (`--stage`,
  set on `.counts`) is painted edge to edge across the whole window in both colour schemes (the section paints it past its
  own box with a spread shadow clipped to the section's height, so the page never scrolls sideways) with no side borders
  or frame; the heading, map and panel stay inside the page column (`main`).
- **Three states from one rule** (`decide` in `assets/home/town-map.js`, unit-tested in `test/home-town-map.test.js`).
  *Whole forest* (most of the forest in view): the forest's mark beside the total, "Across the forest" and
  the exact inventory figures. *A town* (the visitor chose it, or one town fills and leads the view): its badge in place
  of the mark, "In <Town>" and that town's exact `#townCounts` figures; a Back button (×) shows. *Part of the forest*
  (anything between): the forest's mark, "In view · about" and the counts
  of the places inside the visible bounds from the place grid (the headline is rounded; every sub-category and group
  figure is the grid's own count, so sub-categories always add up to their group). Counts never exceed the forest's.
- **No panel header.** The panel starts straight at the count card (no sign, title or tagline). It is a `role="region"`
  whose `aria-label` names the state ("Places across the forest", "Places in view on the map", "<Town>: places on the
  map"); the towns in view are announced in the polite live region, not shown.
- **Type and steadiness.** The panel uses the app's type: its system sans stack for text and figures, Roboto Slab for
  the headline, tile counts and town pills (`--heading-font`), and the app's font smoothing. The stage is a flat colour
  (no dotted grid). Every figure is `tabular-nums` (set once on the panel) with a reserved width (`ch`) and `nowrap`,
  and each group tile puts its icon to the left of the count and name, so tweening or changing counts never moves a row,
  wraps a line or resizes the panel. Only the figures are held to one line: labels, tile names and the call to action
  wrap instead of being clipped, so 200% text and a 320px screen lose nothing. The phone headline is 2rem.
- **Group tiles, calm by default.** Under the total there is one tile per category group (Nature, Food, Transport,
  History, Locations, Stories; the group, never a sub-category such as Trees), in the same box as the app's chips: icon,
  count and name, the header being a link to the group's page. Beneath the header a row of that group's sub-category
  icons (decorative: `aria-hidden`, with a `title`; the icon of a sub-category the town has none of is left out) sits
  inside the tile's one button, which also carries a chevron and is named "<Group> categories" with `aria-expanded` for
  open or shut. Tiles start shut, so the panel shows only the total, the tiles and the call to action. Opening a tile
  (any number can be open; Enter or Space) widens it to the full row and shows the full breakdown: every sub-category
  with its icon, name, count and link, with the always-shown facilities row below the tiles. There is no separate "All
  categories" control and no row of highlight chips. The header link and the button are separate controls (nothing
  interactive is nested). Without script the tiles show their breakdown open and there are no buttons or icon rows.
- **Category links.** Every group (Nature, Food, Transport, History, Locations, Stories), every sub-category row
  and the "Gates, benches & other facilities" row is a real link (`<a href>`) in every state; none is ever
  plain text or without a link, and a category hidden because the town has none of it is the only one not shown. The
  link is built by `categoryHref` / `facilitiesHref` in `assets/home/town-map.js` (unit-tested):

  | State | Group or sub-category | Facilities row |
  | --- | --- | --- |
  | Whole forest, part of it | `/nearby/<slug>/`, the slug being the key with `_` as `-` (`/nearby/food/`, `/nearby/ponds-streams/`) | `/nearby` |
  | A town, where the app has the category's town page | `/places/<town>/<slug>/`: Pubs, Cafés, Restaurants, Shops and the History group (`pages` in `#townCounts`) | `/places/<town>/nearby/` |
  | A town, any other category | the forest-wide `/nearby/<slug>/` (the app has no town-scoped page for it) | `/places/<town>/nearby/` |

  Links look like links without clutter: a quiet underline under each name that darkens with the token colour on hover,
  and a focus ring; tile headers and buttons are at least 44px targets, sub-category rows 36px.
  Under the panel is one call to action that follows the view: "Open the full app" (`/nearby`) for the whole forest or
  part of it, "Open <Town> in the app" (`/places/<town>/`) when a town is shown. It is one button at least 48px tall whose
  label wraps rather than clips, centred, and never causes sideways page scroll at 320px. Walks and Community are not linked.
- **Choosing and leaving a town.** Tapping a town's pill (a 44px target) or outline chooses it and the map zooms to
  it; tapping the chosen town's pill or outline again returns to the whole forest. The panel's "Open <Town> in the app"
  button is the route into the app. Back, Escape, "Show the whole forest" or zooming out also returns to the forest. Leaving a town this way eases the map straight out from the town's own view (the scale only falls, with no jump in), and the panel shows the forest's own figures from the first frame: the view sweeps over neighbouring towns on the way, and none of them is announced or highlighted. Zooming or panning onto one town also gives its summary. Names are
  announced politely only after the visitor has changed the view (one summary, never while dragging).
- **Controls.** One "Show the whole forest" button (44px, named; disabled at the whole forest, which cannot be lost);
  there are no zoom buttons. Keyboard: Tab to a town and Enter, arrows pan, + and - zoom, 0 and Escape return.
  The single-pointer way to zoom in (WCAG 2.5.1, 2.5.7) is a double-click or double-tap on the map: one 1.5x step about
  the pointer, announced in the map's `aria-label`; the "Show the whole forest" button is the way back out. On a phone
  the double-tap works only once "Explore the map" is on (so the page never zooms by surprise). A double-click on a town's
  pill or outline, or on a control or "Explore the map", never zooms: its first click chooses the town (or presses the
  control) and the second adds nothing, so the view stays that town's summary.
  The chosen town's outline is the dark gold ink (at least 3:1 against the stage, WCAG 1.4.11) and its fill about 22%
  gold (16% on the dark stage), clearly stronger than the hover wash (10%/8%) and always see-through.
  Drag pans. On a wide screen a plain wheel scrolls the page and only Ctrl/Cmd + wheel zooms, with a hint.
- **Loading and focus.** While the outlines load the map shows "Loading the map…" (`aria-busy`) and the plain town links
  stay; they go only once the first draw succeeds, and come back if it fails. Activating the panel's Back button moves
  focus to the pill of the town just left (the map itself if that pill is not on screen).
- **Phones and touchscreens: tap to activate.** Any device with a touch pointer (`(any-pointer: coarse)`, so a
  touchscreen laptop too) is gated the same way; a mouse on a laptop still drags the map without Explore. The page scrolls normally: while inactive the map is `touch-action: pan-y`, so a
  vertical swipe on it scrolls the page and the map does not move; pill taps and the +/-/reset buttons still work.
  "Explore the map" switches gestures on (`touch-action: none`): one finger pans, two fingers pinch, the page does not
  scroll, and a prominent "Done" switches them off again (so does Escape or a tap outside the map). There is no
  horizontal overflow at 320, 360, 390 and 430px.
- **The map** is inline SVG drawn by `assets/home/town-map.js` from `data/towns.json` (outlines) and
  `assets/home/place-grid.json` (counts), both fetched only as the map nears the screen, with a ten second timeout.
  If either fails or times out only the map is lost: "The map could not load." shows, the summary stays at the
  whole-forest figures and the plain list of town links (`Places in <Town>`) comes back. Without JavaScript the
  section is the whole-forest summary, its categories and that list. Its space is reserved with a tinted placeholder
  while it loads.
  The Epping Forest woodland itself is drawn behind the towns: `data/forest-outline.json` (the simplified land
  rings the app's forest overview also uses) is fetched lazily with the same request group and timeout, projected
  like the towns into the same zoom/pan layer as one decorative path (`path.map-forest`, `aria-hidden`,
  `pointer-events: none`, a `--tree` tint) under the translucent town fills, so the green shows through them and
  the town outlines and name pills stay unchanged. If only that file fails the towns still draw without it.
  Figures in the panel (totals, groups, rows) use the page's Public Sans with `tabular-nums`, not a monospace
  fallback; the panel's scrolling area fades out at its foot so a row is never sliced bare; pill positions are
  whole pixels so their text stays crisp.

- **Town counts, tagline, neighbours and category pages** are generated into `index.html` (`#townCounts`) by `scripts/sync-homepage-counts.js` (§4):
  `buildTownInventories` in `scripts/report/map-inventory.js` puts each place and water feature in the town whose
  border holds it, and takes trees from the town's stored `treeCount`.
- **Counts that follow the map's view** come from `assets/home/place-grid.json` (§4), not from `#townCounts`, so
  every sub-category and group total reflects exactly what is inside the visible bounds.
- **Colours** are the homepage's own tokens, so the view matches the rest of the homepage.

Tests: `test/home-town-links.test.js`, `test/home-town-map.test.js`, `test/home-counts.test.js`,
`test/e2e/33-homepage-town-map.spec.js`.

### 6.5 Sitemap and robots

`scripts/generate-sitemap.js` changes:

- `/` stays priority 1.0 — now with content actually behind it.
- The app's five screen paths (`/nearby`, `/nearby/search`, `/nearby/filter`, `/settings`,
  `/feedback`) are **not** listed, and are added to `DISALLOWED_PATHS` for the
  duration of the alpha. A gated path that serves crawlers a landing page or a
  403 is a soft-404 signal with no upside. `/app` itself is a bare redirect
  with no content, so it needs no entry either way.
- `/reports/` and `/terms.html` are unchanged.

`test/sitemap.test.js` updates alongside.

### 6.6 Category pages (`/nearby/<slug>`)

**Parity is tested, not just intended.** `test/e2e/30-find-pages.spec.js` loads a
category page with JS disabled, then forces the live Nearby renderer on the same
page, and asserts the heading, type line, server rail's group icons (accessible names and counts), open card and chip labels (links before boot, buttons after),
each card's name and footer text, and each arrow's starting angle match.
Nearest-card footers carry the same parts as the live row: passive `.nearest-walk`
distance-and-walk-time metadata with its
walking icon, type label, optional tree tag, and direction arrow. The static
business list is capped at the same 10-item display limit as the live list, while
the type line's count stays uncapped. The unit suite (`test/find-pages.test.js`)
covers the card markup directly.

**No JavaScript.** The bare app shell (`app.html`) says it needs JavaScript to show the map and links to `/places/`; its boot placeholder stays hidden until the app runs, so it claims nothing is shown; generated pages drop that notice.

**One h1.** Every generated `/find/<slug>/`, `/plaques/<slug>/` and `/nearby/<slug>/` page (including `/nearby/events/` and `/nearby/cows/`) carries exactly one `<h1>`: the panel title `#inspectorTitle` (the place, plaque subject or category name), the same `<h1>` that `app.html` carries, so the live app and every generated page share one heading element and one set of panel-header styles (the shared panel heading size and weight, no per-element override), and boot keeps it in place (the live app only changes its text). The `/design-system/` specimen keeps an `h2` because that page has its own single `h1`. Covered by `test/business-pages.test.js` and `test/e2e/30-find-pages.spec.js`.

**Governing principle: progressive enhancement, with the static and live
renders matching as closely as possible.** Every one of these pages must work
and read as real, specific content with no JS at all — a crawler or a
no-JS/slow-JS visitor gets the genuine thing, not a shell waiting to be
filled in — and the moment JS boots and replaces it, as little as possible
should visibly change. Concretely, that means: the static render reuses the
exact live markup/CSS classes (`.nearest-item`, `.detail-top-row`,
`#inspectorTitle`/`#inspectorType`/`#inspectorTitleEmoji`, the consent
banner's own copy) rather than inventing a differently-styled stand-in that
then visibly restyles itself; any list is built with the *same* data,
ordering, and distance/radius computation the live code uses (reproduced in
the generator since it cannot load `js/app.js` into its own `vm` sandbox —
see `loadAppRules()`, `scripts/report/map-inventory.js`) rather than a
different fallback ordering; and any one-time explanation (e.g. "measuring
from High Beach") is written once, into whichever element both renders
share, rather than duplicated as a second sentence that can drift out of
sync or that live has to delete and redraw. Each of these pieces earned an
e2e test asserting the static and live DOM/text literally match (see "the
live app" tests below and in `test/e2e/30-find-pages.spec.js`) — that
byte-for-byte comparison, not just "both look plausible", is what this
principle is checked against, and is the bar a new static page (e.g. a
future `/nearby/filter`-adjacent or location-style landing page) should be
built to from the start, not retrofitted onto afterwards.

One crawlable page per POI filter subfilter — "Pubs & bars near Epping
Forest", "Historic sites near Epping Forest" — plus one per top-level filter
*group* — "Food near Epping Forest", "Transport near Epping Forest" — pre-
filtering Nearby to every subfilter in that group at once. A group page is a
broader entry point than any single subfilter and has real search volume of
its own ("things to do in Epping Forest" reads at this level, not "pubs in
Epping Forest"). Both kinds are generated by `scripts/generate-find-pages.js`
and wired into `npm run build` (after `generate-reports-index.js`, before
`generate-sitemap.js`, which lists them via `listFindSlugs`). Never gated
during the closed alpha: these pages are real content, not the gated part
of the app.

These pages live under `/nearby/` rather than `/find/` because that is the
screen they actually land on — the Nearby view, pre-filtered — and `/find/`
is reserved for individual businesses and points of interest (not yet
built), never for a category. A category slug can therefore never be
`filter` or `search`: those two are the Filters and Search screens' own
paths at that same depth (`/nearby/filter`, `/nearby/search` — spec.md
"Routing"), not categories, and `collectPages` (`scripts/generate-find-pages.js`,
`RESERVED_SLUGS`) throws at build time if a subfilter or group key's slug
ever collided with either.

**A category page IS the app, not a separate marketing page that links to
it.** The generator templates its output directly off `app.html` — same DOM
(the real map canvas, nav, inspector), same `<script src>` list — rather than
writing a standalone page. Only two things are swapped:

- The `<head>`'s SEO tags: `<title>`, meta description, canonical URL (see
  below), Open Graph `title`/`description`/`url` (app.html's own `og:image`
  is left as-is), and an inserted `CollectionPage`/`ItemList` JSON-LD block
  with `numberOfItems` set to the live count.
- The static `<title>` remains specific to the category or business for crawlers and no-JS
  visitors. After the shared app shell boots, `document.title` is updated for the live screen
  (`<Category> near Epping Forest` for category landings and `<name> – <category>` for
  individual locations), including in-app navigation without a document reload.
- The app's own "nothing selected yet" placeholder inside `#inspectorBody`
  (the one static, pre-boot paragraph `app.html` ships) is replaced with real,
  specific, crawlable text — the category's count and description, plus
  cross-links. A subfilter page links sideways to its siblings in the same
  group and up to that group's own page ("More in Food: ..."); a group page
  links down to each of its member subfilters ("Browse by type: ..."). This
  is exactly what a crawler or a slow-JS visitor sees; `transitionInspectorBody`
  (`js/inspector.js`) overwrites it unconditionally once the real Nearby list
  renders, the same way it already overwrites that paragraph on `/nearby`
  today.

`js/app.js`'s boot sequence (`applyShowFilterFromQuery` in `js/router.js`) reads the category
straight out of the URL path (`filterKeysFromFindPath`, reversing the
hyphen-for-underscore slug) and calls the existing `setOverviewFilters(keys)`
— a subfilter page resolves to that one key, a group page to every member
subfilter's key at once — so the page lands already filtered on its own URL,
with no redirect through `/nearby` and no separate `?show=` hop (that query
param still works as a fallback on any screen path for any older link).
The same boot step also widens the walking radius to 30 minutes
(`applyRadiusFromQuery`, `LANDING_PAGE_WALKING_DISTANCE_MINUTES`) unless the
URL already named one with `?radius=` — the ordinary 5-minute default is
too easy for a single category to come up empty within, which would
undersell a page whose whole job is answering "is there enough near here to
be worth a visit".

`app.html`'s CSS/JS/icon references, and several of the app's own
runtime-constructed ones (`FOLKLORE_URL`/`PATHS_URL`/etc. in `js/app.js`,
`navigator.serviceWorker.register("sw.js")` in `js/nav.js`), are relative
paths — correct from a one-segment path like `/nearby` but not from one
directory deeper, where the browser resolves `"css/base.css"` against the
page's own directory and 404s. That reach extends further than `/nearby/<slug>/`:
`/nearby/filter` and `/nearby/search` (spec.md "Routing") are one segment
deep in exactly the same way. Rewriting every `href`/`src` in the markup
alone isn't enough, since it can't reach the paths JS constructs at runtime
(this was found by the service worker registration itself 404ing on a live
page). `app.html` carries `<base href="/">` as the first thing after
`<meta charset>` for exactly this reason — one tag that changes what *every*
relative URL on the page resolves against, markup and script-constructed
alike, for every path the file is ever served at, without touching any of
`app.html`'s or the JS files' existing relative-path code. The generator
inherits it for free by templating off that same file, so it has nothing of
its own left to insert.

**Without location, a category page lists and shows everything in its
category anyway — it does not sit behind the "enable location" prompt.**
`overviewNearestHtml()` (`js/app.js`) special-cases exactly this:
`activeFiltersShowFullListWithoutLocation()` is true with no `state.userLocation`
and either exactly one active filter (a subfilter page, or a reader's own
deliberate single choice) or several filters but only when
`state.overviewFiltersEphemeral` is set (a group page's own pre-filter —
never a reader's own multi-filter choice, and never the 1-3 filter default
state nobody chose, which would otherwise try to list the entire matching
dataset). In that case it lists every match via `allEntriesForActiveFilters`
(dataset order, no distance — there is no origin to measure from) instead of
the generic prompt, and `fitMapToSingleFilterIfNoLocation` fits the camera to
all of them instead of the forest-wide default `fitToBounds` leaves in
place, so the map is genuinely zoomed to the category (or categories) rather
than an arbitrary framing. Granting location is unaffected — same
radius-based nearest list and camera behaviour as everywhere else in the app.

**The map pins themselves need the same fallback as the list, separately.**
`buildFullNearbyIconLookup()` (`js/renderer.js`) is the one source every pin
draw and hit-test reads from, and on its own it only ever scans
`overviewItemsForActiveFilter()` — origin-only, same as the list — so the
list could show every restaurant while the map, reading a lookup built from
nothing, drew none of them. It takes the same `allEntriesForActiveFilters`
fallback under the same condition. Its cache key (`nearbyIconLookupCacheKey`)
needed the matching fix: without an origin it used to collide on one
constant key regardless of which filter(s) were active, harmless while that
case was always empty, but a real bug once it was not — switching from one
category page to another with no location would have kept showing the first
one's pins. The key now stays `state.overviewFilters`-aware in both
branches.

- **Slugs**: a subfilter or group key with underscores turned to hyphens
  (`national_rail` → `/nearby/national-rail`). The canonical URL carries a
  trailing slash (`/nearby/pubs/`), matching `/reports/`: Netlify's static
  hosting serves `nearby/<slug>/index.html` directly only at that
  trailing-slash path, 301-redirecting the bare one to it, so the
  canonical/OG/JSON-LD `url` and every sitemap entry and cross-link use the
  slash form, not the one that redirects.
- **Counts and labels** come from `scripts/report/map-inventory.js`'s
  `buildInventory()` — the same classification the weekly report and the
  homepage's dataset counts use, so a category page's number is never a
  second, separately-computed guess (a group page's count is its members'
  counts summed). This also means the same two exclusions apply: `cows`
  (live-tracked, no fixed count) and the whole `events` group (time-bound,
  not a static map fact) never flow through this inventory-driven path, and
  no group page is generated for `events` or for any other group
  `GROUP_TITLES` (`scripts/generate-find-pages.js`) has no hand-picked
  description phrase for. `cows` and `events` do each still get their own
  page (`/nearby/cows/`, `/nearby/events/`) — `renderCowsPage`/`renderEventsPage`
  generate them directly in `generate()`, outside `collectPages`, since both
  are real filter keys `filterKeysFromFindPath` (`js/router.js`) already
  resolves like any other subfilter slug; their content is honest about
  having no fixed count/list to show rather than one manufactured to look
  like a normal category page's.
- **Output**: `nearby/<slug>/index.html`, gitignored like `sitemap.xml` and
  `reports/index.html` — regenerated fresh on every build, never committed.
  Sharing a path prefix with the Nearby, Filters and Search screens needs
  one more piece of care that `/find/<slug>/` never did:
  `scripts/generate-sitemap.js`'s `DISALLOWED_PATHS` disallows the three
  gated screens (`/nearby`, `/nearby/search`, `/nearby/filter`) with a
  trailing `$` — robots.txt's own end-of-path anchor — rather than the bare
  path a plain `Disallow: /nearby` would otherwise prefix-match. Without the
  anchor, that one line would also swallow every `/nearby/<slug>/` category
  page nested under the same prefix, silently undoing the entire point of
  generating them.
- **Offline fallback, without inflating the app cache.** `isAppNavigation()`
  (`sw.js`) recognises `/nearby/<slug>/` and `/find/<slug>/` (any single-
  segment path under either prefix) as app navigations, alongside the app's
  fixed screens, so a navigation to one of them never falls through to the
  browser's own network-error page. But unlike the five fixed screens (which
  share one `./app.html` cache entry because they're genuinely byte-identical
  content), none of these ~1,500+ generated pages are ever written into that
  shared slot — each has its own distinct title and JSON-LD, so caching any
  one of them there would make that slot's content depend on whichever page
  was last loaded. They're fetched
  network-first instead (so an online visitor always gets that exact page's
  real content) and only fall back to the generic shared shell when offline —
  the real app still boots and works, just unfiltered rather than
  pre-filtered to that one category/business, which is the honest trade-off
  available without precaching 1,500 individual pages. The app's working set
  stays the JSON data plus the one shared shell either way; none of this
  shows up as extra cache weight.
- **Also not yet done** (tracked separately): per-page content (the specific
  category or business's own title/body) itself has no offline case —
  the fallback above is the generic app shell, not that page's own HTML.
- **Category pages now list every individual place they cover**, not just a
  count sentence: `renderPage` (`scripts/generate-find-pages.js`) reads
  `listBusinessesForFilterKey(page.key)` (`scripts/generate-business-pages.js`)
  and, when that subfilter/group falls inside the `/find/` scope below, prints
  a card per place, each linking to its own `/find/<slug>/` page. A category
  outside that scope (transport, history, stories) gets an empty list and
  falls back to the summary sentence it always had — this is conditional on
  the business index actually covering the key, not a second hand-maintained
  list.
- **Every such list reuses the live Nearby list's own `.nearest-item` card**
  (`nearestItemCardHtml`, `scripts/generate-find-pages.js`), not a bare `<ul>`
  styled only by the browser's own defaults. Before this, a reader — or a
  crawler — saw a plain, unstyled blue-link list that then visibly reflowed
  into cards the instant `js/app.js` replaced it with the live Nearby list;
  the static page now already looks like the screen it's showing. The
  per-item icon is `filterKindEmoji(key)` (`js/categories.js`, now also
  exposed by `loadAppRules()` — `scripts/report/map-inventory.js`), read off
  each business's own `key`/`groupKey` (a group page mixes several
  subfilters, so this is never a single icon guessed from the page itself).
  `.nearest-item` is already used this way for a plain `<a>` elsewhere
  (`relatedCategoryLinksHtml`, `js/inspector.js`'s "nearest tree"/"nearest
  cow" cards), so this is the same established pattern, not a new one.
- **The list itself is distance-sorted and walking-radius-filtered, matching
  what the live Nearby list shows for a visitor with no real location fix**
  (`nearestWithinWalkingRadius`, `scripts/generate-find-pages.js`), rather
  than every matching place in dataset order. A build has no visitor to
  measure a real distance from, so it measures from the same
  `DEFAULT_LOCATION` (High Beach) stand-in `revealNoRealLocation()`
  (`js/app.js`) centres the live map on, within the same
  `LANDING_PAGE_WALKING_DISTANCE_MINUTES` (30 min) radius a landing-page
  arrival widens to live — falling back to the nearest 3 overall when
  nothing falls inside that radius, so the list is never empty. Each card
  gets the matching `.nearest-footer`/`.nearest-walk` passive distance-and-
  walk-time label (same `formatDistance`/walk-time formulas as the live Nearby list,
  replicated here since this script cannot load `js/app.js` into its `vm`
  sandbox — see `loadAppRules()`, `scripts/report/map-inventory.js`). Before
  this, a crawler or no-JS visitor saw every shop or pub in the dataset in
  build order, while JS replaced it moments later with a short, nearest-first
  list scoped to a 30-minute walk — the two renders showed genuinely
  different content, not just a different look.
- **The page's own heading names its real category, not a generic
  placeholder, and the "measuring from High Beach" note is folded into its
  type line rather than a separate sentence in the list body.**
  `inspectorHeadingHtml` (`scripts/generate-find-pages.js`) templates
  `#inspectorTitleEmoji`/`#inspectorTitle`/`#inspectorType` — the exact same
  three elements `selectOverview()` (`js/inspector.js`) sets live — to read
  "`<Category>`" alone (e.g. "Pubs & bars"; the tab and SEO title keep "Nearby") with the generic "nearby"
  pin icon, instead of app.html's own pre-boot placeholder ("Epping Forest
  Finds", no icon, no type line). `landingPageCategoryLabel()` (`js/app.js`)
  resolves the live heading the same way from the current `/nearby/<slug>/`
  path, so the two never show a different heading moments apart. The type
  line itself is the radius-free "Nearest `<Category>` around High Beach"
  (a group page: "Nearest selected filters around High Beach"), never a
  within-radius count: a category landing is a survey, with or without a real location,
  of the whole category (`categoryLandingSurvey()`, `js/app.js`; spec.md), so
  the live heading `overviewHeadingText()` (`js/app.js`) shows no count either
  and says "around High Beach" only
  while `state.userLocation.isDefault`.
- **The generic "Find all `<count>` `<title>` near Epping Forest, mapped and
  ready to walk to" lead sentence is dropped from the visible body wherever a
  real itemized list already demonstrates the page's content** (businesses,
  or trees/water) — it read as boilerplate filler sitting right above a real
  list. It survives only in the SEO `<meta name="description">`, and as the
  visible body text for the categories with no itemized list of their own
  (transport, history, locations, stories), which would otherwise show
  nothing but pills and a sibling-links paragraph.
- **The separate "Enable location to see how far away..." sentence is gone,
  folded into `#consentBanner`'s own copy instead of repeating the same ask
  twice on the page.** `customizeConsentBannerText` (`scripts/lib/html-template.js`)
  replaces the banner's generic lead phrase with one naming the page's own
  category (e.g. "Enable location to get walking directions and see what's
  near pubs and bars") — the cookie-consent half of the sentence, and the
  banner's accept/decline buttons, stay the same either way, since enabling
  the one banner covers both regardless of which page asked.
- **Bare `/nearby` has a static index too, but a narrower one.** Its own
  root file, `nearby-index.html`, is generated by `renderNearbyIndexPage`
  (`scripts/generate-find-pages.js`) and routed to by `/nearby` alone
  (`netlify.toml`, `server.js`); `/nearby/search`, `/nearby/filter`,
  `/settings` and `/feedback` still rewrite to `app.html`. It lists the
  nearest trees within the 30-minute walk of High Beach, the no-fix origin,
  using the same list and cap as the live screen, under the heading
  "Nearby" and the type line "Nearest selected filters around High Beach".
  The walking-radius chip no longer exists in the app: no page ships one (the header slot
  stays empty and hidden). The page also carries the location and cookie banner
  (`#consentBanner`), hidden in the static
  markup and shown only by boot (the consent card for a first-time landing visitor, so a returning
  visitor never sees it flash on and off; it is a JS-only control, so a no-JS visitor never sees
  a card they cannot answer), and `data-server-rendered-nearby` on `#inspectorBody`. Boot keeps that list on screen, without rebuilding it,
  until a real location fix arrives, and only while the filters are still
  the default set, so nothing repaints as JS starts. The banner hides again
  for a visitor who has already answered the cookie question, and on a
  first visit the onboarding wizard takes its place. The list is trees
  only: cows and events join it only once a real fix rebuilds the list.
- **The static page carries the Nearby filter rail at the very top of every `/nearby/<slug>/`
  landing and the bare `/nearby` index.** `staticFilterRailHtml()` (`scripts/generate-find-pages.js`)
  mirrors `filterRailHtml()` (`js/app.js`; `spec-data-rendering.md` "Nearby filter rail") with the same
  `filter-rail` / `rail-strip` / `rail-ico` / `rail-peek` / `rail-chip` structure, classes,
  icons, labels, count badges and accessible names, so the rail is the same height before and after boot. The controls that need JavaScript (the fold chevron ending the strip row) is an invisible, inert, `aria-hidden`, untabbable placeholder (`.rail-ph`) of the same size, and the count string is identical, so the strip row, the chip row and its count do not move at boot. The rail has no meta row, caption, Everything link or Map setup link (owner feedback: the expanded area felt too busy); the no-JS page therefore has no Everything link, which is accepted: plain `/nearby` (the logo and the Explore button) is the Everything target. Chips are pills with a tick circle at the end; a turned-on chip is a pale green tint with a filled tick.
  The seven group icons and the group's chips are anchors before JavaScript boots, so
  crawlers and no-JS visitors can still open a category view: a group icon links to `/nearby/<group>/`,
  and a chip to `/nearby/<subcategory>/`. A `/nearby/<group|subcategory>/` landing
  has that group's peek card open in the first HTML, its chips reflecting the landing's set (a group
  landing selects every category in the group; a subcategory landing only that one) and the landing's own
  link marked `aria-current="page"`. Bare `/nearby` has the card closed (hidden) and the default filter
  set's badges. The chip row is one scrolling row with no close button or header, so the static
  row and the live one are the same height. Once JS
  boots, `swapStaticChipsForRail()` (`js/inspector.js`) replaces the server-rendered anchors with
  the live button rail (opening the same card) without changing the visible hierarchy. The actual nearby entries sit
  below this region under a separate `<h3>` such as "Pubs & bars nearby", so the navigation
  cannot be mistaken for the first results.
- **`trees` and `ponds_streams` get a real nearest-item list exactly like a
  business does — including on the `nature` group page, where it's the
  *same* list, not two separate ones** (`natureNearestListHtml`,
  `scripts/generate-find-pages.js`). This replicates
  `overviewItemsForActiveFilter()`'s own per-filter computation (`js/app.js`):
  each active filter key (trees, water, or both on the nature group page) is
  scanned independently for matches within the walking radius, falling back
  to its own nearest 3 if it has none — the same `nearestWithinWalkingRadius`
  every business-scope list above already uses, called once per filter — and
  the results are concatenated and re-sorted by real distance before capping
  the display to 10 (`state.nearestItemsCount`, `js/app.js`). Trees
  (~24,900 individually anonymous Veteran Tree Register records) vastly
  outnumber the ~100 named water features within any given radius, so the
  nature group page's own merged list reads as "mostly trees" both here and
  live — matching what JS shows a moment later instead of disagreeing with
  it, which a water-only list (or a tree species breakdown, tried and
  dropped: see below) would. A tree has no name and no `/find/<slug>/` page
  of its own (§6.7's scope carve-out), so each card links to
  `/nearby/trees/#tree=<hashKey>` instead — the app's own existing `tree=`
  deep-link route (same mechanism as `#water=`/`#place=`), so clicking one —
  static page or not — selects that exact tree live. `treeHashKey`/
  `treeDisplayName`/`treeTagLabel` (`js/app.js`) are reproduced in the
  generator (`loadTrees` reads the on-disk chunked dataset into the same
  shape `js/loader.js` normalizes `state.trees` into) for the same reason
  `DEFAULT_LOCATION` above is: that file can't load into `loadAppRules()`'s
  `vm` sandbox. **A tree species breakdown ("By species: Common Beech —
  13,122...") was tried first and dropped**: real and useful on its own, but
  it made no sense as something tied to a High Beach stand-in nobody is
  actually standing at, and didn't match what the live list showed either
  way — the nearest-item list above is what actually satisfies "the same
  content, live or not."
- **Every category/subcategory page keeps its sibling categories and the All nearby reset in the
  server-rendered rail**, so a no-JS visitor can always leave a category view without relying on
  browser history.
- **Title tags state the page's own real content, not a repeated generic
  phrase.** A subfilter page's title leads with its count (`"129 Pubs & Bars
  near Epping Forest | Epping Forest Finds"` — a plural noun reads naturally
  with a number in front); a group page's count sits after its label instead
  (`"Food near Epping Forest — 1,359 places"`, since a
  group label like "Food" isn't grammatically a plural noun). Both are the
  most concrete, searched-for fact the page has to offer, computed from the
  same live count the page's own content shows.
- **Counted words read naturally** (`countedPhrases`, `scripts/generate-find-pages.js`,
  from each category's `nouns`). A subfilter title keeps the category's label when that
  already reads as the plural, and otherwise names the thing counted; a count of one takes
  the singular. The meta description (and the visible lead sentence, where there is one)
  reads "Find all `<count>` `<title>` near Epping Forest, ...": a title that cannot be counted
  (art, literature) takes the category's noun instead, and a count of one drops "all"
  ("Find 1 ...").

## 6.7 Individual business/location pages (`/find/<slug>/`)

One crawlable page per individual place, for the two groups where a
place's own name is itself worth searching: **Food** (pubs, restaurants,
cafés, shops) and **Locations** (churches, education, medical sites,
campsites, courts, gyms, leisure), plus **plaques**, the one place in the History group that gets
a page (at `/plaques/<slug>/`, below). Never trees, transport, stories or the rest of history — scoped out
deliberately: trees alone are 24,906 records with no individual page of
their own (an order of magnitude bigger than this whole feature, and far
thinner — a tag number and a species, nothing else), and a bus stop or a
war memorial has no comparable "find this exact one" search intent the way
a named pub does.

**Plaque pages (`/plaques/<slug>/`).** Every plaque on the map (the blue
plaques in the folklore data, and any other plaque that classifies into the
Plaques filter) has its own page at `/plaques/<subject>/`, for example
`/plaques/ken-campbell/`, never under `/find/`: each has text no other page
has (its inscription, its subject, the scheme that put it up and its sources)
and people search for the person by name. The slug is the subject alone (the
"Blue Plaque:" prefix dropped), deduped like a business slug (outward
postcode, then an id fragment). Plaques have their own committed index,
`data/plaque-slugs.json`, written by `npm run regen:business-slugs` beside
`data/business-slugs.json` (which holds no plaque, so nothing that links
businesses to `/find/` can meet one); `test/business-slugs.test.js` fails when
it goes stale. That file is slim because the app downloads it at boot: only
`slug`, `id` and `name` per plaque. The page details (`blue`, `subject`,
`scheme`, `inscription`, `town`, `sources`, `externalLinks`, address, coordinates,
summary) are rebuilt at build time from the folklore data by
`buildPlaqueIndex()` (`scripts/regenerate-business-slugs.js`), never shipped to
the app. A plaque reviewed
and linked to an OpenStreetMap node is one place on the map, so it has one
page (from the folklore record), not one per record. The page is
`plaques/<slug>/index.html`, written by `scripts/generate-business-pages.js`
(gitignored build output) from the business page's template with plaque copy:
the title is "Ken Campbell blue plaque, Loughton | Epping Forest Finds" (the
town only when the address names one the app has a page for). The title drops
the brand, then ", <Town>" and then " blue plaque" when it would pass 60
characters. The meta
description starts with the inscription, then says "Blue plaque for <subject>"
with the scheme and the address. It ends with "Find it on the free offline
Epping Forest Finds map." The tail and then the scheme are left out when the
whole would pass 160 characters. An inscription that is still too long is
trimmed at a word boundary with "…" as a last resort. The canonical URL
and `og:url` are `https://www.eppingforestfinds.uk/plaques/<slug>/`, the header
is the subject with the type "Blue plaque" and the Plaques icon, and the JSON-LD
is `LandmarksOrHistoricalBuildings` (name, description, address, geo; never a
telephone or opening hours). The body mirrors the live plaque screen: the
inscription note, the Address row, Places close by, Nearby, Related (Plaques
and History) and one Sources section, then External links. Every internal link
to a plaque (Places close by on any page, `/nearby/plaques/`, `/nearby/history/`,
the town History pages, the sitemap) is its `/plaques/<slug>/` address.
`/nearby/plaques/` also ends with an "All plaques" list (name-only cards, A to Z)
linking every plaque page, so no plaque depends on the capped nearest-ten list or a
town list to be crawlable. A plaque whose approximate coordinates fall outside every
town border is left out of the town lists (the town rule is the point-in-border test),
so the hub list is its guaranteed inbound link; correcting its coordinates is a data
change. The hub list and its links are covered by `test/plaque-hub-links.test.js`.

Sitemap `lastmod` for `/find/<slug>/` is the record's `verifiedAt` date when
`data/business-slugs.json` has one, otherwise the build date; plaque records carry no
date, so their `lastmod` stays the build date.

In the app, a selected plaque's address is `/plaques/<slug>/` (the loader
attaches `plaqueSlug`; `urlPartsForRouteValue` writes it and
`routeValueFromLocation` reads it back on Back), and a cold landing there
selects the plaque with the same protection as a `/find/<slug>/` landing (one
shared `findLandingSlug`). An old `/nearby#place=<plaque key>` link opens the
plaque and the address bar is replaced in place (no history entry) with
`/plaques/<slug>/`; a business's `#place=` link keeps its address. Hosting
(`netlify.toml`, mirrored by `server.js`): the generated file is served, a
plaque with no file falls back to the app shell, and bare `/plaques` and
`/plaques/` answer 301 to `/nearby/plaques/`. The pages are public and
indexable (no alpha gate, no `noindex`, listed in `sitemap.xml`), and the
service worker treats them like `/find/<slug>/` (network first, this
release's shell offline, never written into the shell cache).

**Why a committed index, not build-time-only output.** Every other `/find/`
or `/nearby/` artifact (the pages themselves, `sitemap.xml`) is build-time
output, gitignored and regenerated fresh by `npm run build` — but three
independent consumers need the *same* slug for the same place without
running a build: the live app (a map pin's inspector links to its own
page), the weekly Ledger renderer (a business mention links to its page),
and the page generator itself. `data/business-slugs.json`
(`scripts/regenerate-business-slugs.js`) is therefore **committed**, the one
exception to the gitignored-build-output rule above, and is the single
source every one of those three reads rather than recomputing its own
slug. Run `npm run regen:business-slugs` after any change to the underlying
place data (a landmark regen, a weekly business-watch merge);
`test/business-slugs.test.js` fails the build if the committed file goes
stale, the same drift guard `sync-homepage-counts.js`/`home-counts.test.js`
use for the homepage's counts.

Places beyond the map's reach (3.5 km from the forest outline, see `spec-data-rendering.md` "Map reach") get no landing page: `loadBusinessIndex()` in `scripts/generate-business-pages.js` drops them, and the sitemap lists only built pages. The homepage category counts (`sync:counts` through `scripts/report/map-inventory.js` `loadPlaces`) and so the category pages leave them out too, so a number quoted is the number the map shows; `test/forest-finds.test.js` compares every category count with the app's reach-filtered count.

- **Slugs**: the place's name, lowercased and hyphenated. A name collision
  (chain branches — Costa, Boots, Londis) is disambiguated first by the
  address's UK postcode outward code (`costa-e4`, `costa-e11`) when that's
  unique per branch, and only falls back to a numeric suffix
  (`boots`, `boots-2`) when even that doesn't separate two branches (no
  usable address, or two branches sharing one outward code).
- **Content, server-rendered, no JS required**: name, category, address,
  phone (`tel:` link) and website where known, distance from the forest
  boundary, a "Nearby" list of the real closest other `/find/` places by
  haversine distance (genuinely unique per page — two pages never share this
  list), and up-links to the place's own subfilter and group category pages.
  This swaps the same `app.html` "nothing selected yet" paragraph the
  category pages replace (§6.6) — a `/find/` page is the same templated app
  shell, not a separate static page.
- **The consent banner names the place too.** The same
  `customizeConsentBannerText` swap as §6.6 replaces `#consentBanner`'s generic
  lead phrase with "Enable location to get walking directions and see how far
  you are from `<name>`", so the server-rendered banner and the live one match.
  `/find/events/` keeps app.html's default copy: it is excluded from
  `isLandingPageArrival()` and never shows the app's combined consent card live.
- **Two more fields, shown only when the source data actually has them —
  never manufactured copy to pad a page out**: raw OSM `opening_hours`
  (~80 of 1,500 entries today), and, for the handful of entries sourced from
  the folklore dataset rather than OSM, that record's own narrative
  (`folkloreSummary` — genuinely unique text no other page shares, not a
  second description computed from the same name/address/category fields
  every page already shows). A third field, `verifiedAt` (a verification
  date from `data/verification.json`'s `confirmed` map), still rides along
  in `data/business-slugs.json` and `js/loader.js`'s live place object, but
  is no longer rendered anywhere — an earlier "Checked against OpenStreetMap
  on \<date\>" note was removed (both the static page and the live view) for
  sitting directly beside the Nearby/Related distance cards below and
  reading as if it were crediting OpenStreetMap as their source, when those
  distances are computed entirely from this site's own data. Fixed a related bug in the same change:
  `normalizeFolkloreLocations` (`js/normalize.js`) returns
  `latitude`/`longitude`, not `lat`/`lon` like an OSM record, so every
  folklore-sourced business entry previously got `lat: null, lon: null` --
  no coordinates, no "Nearby" list of its own, never appearing in anyone
  else's either. `scripts/regenerate-business-slugs.js` now remaps this
  explicitly.
- **Curated pub history is static and live.** A pub record with a sourced royal fact carries that fact and its monarch portrait into the generated `/find/<slug>/` page and the live place inspector through the shared `royalFactMarkup` card; pubs without the curated field do not show an empty card.
- **Opening hours and a tappable phone number are not static-page-only —
  the live view shows the same thing.** Once JS boots and a place is
  selected (on `/find/<slug>/` itself, or anywhere else in the app),
  `showLandmarkDetails` (`js/inspector.js`) adds an "Opening hours" row
  alongside Address/Type/Location (the folklore `area`, shown with the pin icon) and, for a legend only, "Confidence: High" (gated on `place.openingHours`,
  same as the static page — never shown when absent); `detailsHtml`'s
  generic row renderer wraps a `"Phone"` row's value in a `tel:` link
  rather than leaving it as inert text, matching the static page's own
  `tel:` link.
- **Landing on `/find/<slug>/` selects that exact business, through the
  app's own ordinary deep-link path — no separate mechanism of its own.**
  `routeValueFromLocation()` (`js/router.js`) resolves the URL to the same
  `place=<hashKey>` value a `#place=<key>` hash already would (via
  `findPlaceByPageSlug(section, slug)`, a reverse lookup over the loaded landmarks; `findPlaceByFindSlug(slug)` is its `/find/` shorthand), so
  `applySelectionFromHash()` — the same boot step that opens a tree or place
  named by any other deep link — selects and shows it. (An earlier version
  of this page embedded its own coordinates for a dedicated
  `applyFindPageOrigin()` step to anchor the Nearby screen; once this
  selection path existed that anchor was always immediately overwritten by
  the selection itself — `showRoutedSelection` clears `state.nearbyAnchor`
  — so it was removed as dead weight.) The no-JS fallback is the
  server-rendered content itself. `isLandingPageArrival()` (`js/router.js`,
  "Onboarding" in `spec.md`) also recognises a `/find/<slug>/` path, the
  same as `/nearby/<slug>/` — without it, a genuine first-time visitor
  (not just a returning one) landed on the first-run onboarding wizard
  instead of the business, since `boot()` awaits the wizard's own dismissal
  before reaching the selection step above.
- **Related-content links, both server-rendered and live, as two headed
  sections.** The static page (`scripts/generate-business-pages.js`) renders
  the same inspector panel the live page does, with the same classes: header
  (name, category, category icon), the icon-only "Open in Maps" and Share buttons the live top
  row uses (Share is inert until JS boots; the walking-time pill also appears only with JS), detail rows, and
  `Places close by` (for a `/find/` business), `Nearby` / `Related` `<h3 class="detail-section-heading">` sections of
  `.nearest-item` cards. Its cards are real links even with no JS, but carry
  no distance for the trees/cattle (a build-time figure would be wrong for
  live-tracked cattle positions by the time anyone reads it).
  Once JS boots and the business is selected, `relatedCategoryLinksHtml()`
  (`js/inspector.js`) renders the live continuation as two
  `<h3 class="detail-section-heading">`-headed lists — **Nearby** (the
  nearest in-radius tree, and when any in-radius cow positions are currently loaded the cows,
  each with a real live walk-time via `nearestTreeTo`/`nearestCowTo`,
  `js/app.js`, plus an "Everything" card when the selected walking radius contains anything)
  and **Related** (this place's own subfilter and group, only when they have in-radius matches) — so the reader
  always knows which kind of link they're looking at. Both sections render
  the exact same `.nearest-item` card the Nearby list itself uses (icon,
  name, and — Nearby only — passive walking metadata; Related has no distance of
  its own to show), not the mismatched pill-chip/card pairing an earlier
  version of this had: one visual language throughout, not two.
  `a.nearest-item` gets a small `text-decoration: none; color: inherit;`
  override in `css/map-ui.css` since that class is normally a `<button>`,
  which has no default link underline to begin with. The cows card is
  omitted entirely when no cow positions are currently loaded (`state.cows`
  empty), rather than showing a distance to nothing. The two headed
  sections (Nearby and Related together) are scoped to places with a
  `findSlug` (the same food/locations groups throughout this section) —
  any other selected place (a tree, a bus stop) has neither this static
  server-rendered version nor `relatedCategoryLinksHtml()`'s live one, but
  still gets its own one-card "Nearby" section for the walk-radius card
  alone (`standaloneNearbySectionHtml`, "Selected Detail Content" in
  `spec-data-rendering.md`) — the walk-radius card itself is never scoped
  to `findSlug`.
- **The trees and cows links both carry the selected place's own position**,
  via `/nearby/trees/`'s and `/nearby/cows/`'s existing `near=<lat>,<lon>`
  browse-anchor route (`nearbyAnchorRouteValue`, `js/app.js` — the same one a
  map tap or a shared link already use): `#near=${lat.toFixed(6)},${lon.toFixed(6)}`
  on both the static page's links (`scripts/generate-business-pages.js`,
  falling back to a bare `/nearby/<slug>/` when the entry has no
  coordinates) and the live cards' hrefs (`js/inspector.js`). Without it,
  landing on either page re-anchored to the reader's own GPS fix, showing a
  distance to the nearest tree/cow from *there* rather than from the
  business the card's own distance was quoted against — reported live as
  "nearest grazing cattle... is doing the correct behaviour... but for
  veteran trees it's still using the current user's location" once the cows
  link was fixed first and the trees link, which carried the identical bug,
  was initially assumed not to need the same fix (an earlier version of this
  spec said so explicitly, reasoning that `/nearby/trees/` already lists
  everything nearby rather than promising one distance — true of the page in
  general, but not of the one card linking to it, which does quote a single
  distance to a single nearest tree the same way the cows card does).
- **Every in-app link rendered into the inspector is a real SPA transition,
  not a full page reload.** A plain `<a href="/...">` (every link above)
  used to fall straight
  through to the browser's own navigation — re-downloading and re-booting
  the whole app shell for content already sitting in memory, the one thing
  this whole feature's internal linking was supposed to avoid. A delegated
  click handler on `#inspectorBody` (`js/nav.js`) now intercepts a click on
  any such link (skipping `target="_blank"` links — Open in Maps, external
  website/source rows — and a modified click, both left to the browser as
  normal) and calls `navigateInApp(href)` (`js/router.js`): the same
  `history.pushState` shape `setHashFromSelection` already uses, followed by
  `applyRouteFromUrl()` — the same entry point the back/forward buttons and
  a hand-edited hash already use — so an intercepted link behaves exactly
  like landing on that URL any other way, just without the reload.
- **Category/subcategory pages hydrate their server-rendered rail once JS boots.** The static
  anchors are real markup with no JS, so crawlers and no-JS visitors keep them. When JS boots,
  `swapStaticChipsForRail()` (`js/inspector.js`) replaces them with the Nearby filter rail
  (`filterRailHtml()`, `js/app.js`; `spec-data-rendering.md` "Nearby filter rail"), and every
  later render of the live list carries the rail on every return path, the empty-list ones
  included, so there is always a way out of a now-empty category list.
  A subfilter page's sideways "More in `<group>`:
  `<siblings>`" link is the one piece that stays a plain-text paragraph at
  the bottom rather than a chip — it isn't reproduced live, the same gap
  this whole bullet used to describe for everything else before the pill
  row existed.
- **Business pages remain linked from marketing surfaces and the weekly Ledger**:
  `js/loader.js` still attaches `findSlug` to matching places for landing-page
  and nearby-link lookups, while `scripts/report/business_links.py` resolves a
  finding's name (and, for a name shared by more than one branch, its
  coordinate) against the same index. An unresolvable or still-ambiguous name
  links to nothing rather than risking a wrong link.
- **Selecting such a business anywhere in the app navigates the address bar
  to this same URL** — see "Routing" in `spec.md`.
- **Events get one index page, not individual pages**: `/find/events/`
  lists every entry from `data/forest-events.json` and `data/events.json`
  with its date, place and source link. Time-bound events are a poor fit for
  a permanent per-event URL (a page for a dated fair reads as dead content
  once the date passes), and the dataset is currently small (single digits);
  this is revisited if and when individual event pages would earn their own
  URL.
- **Title/meta/JSON-LD**: `"<name> – <category>"`, with `| Epping Forest
  Finds` only when the whole stays within 60 characters (the category is
  dropped before a long name runs over). No title claims a place is "in Epping
  Forest". Places that would share a title add where they are (town or
  district, then postcode, then street; numbered only when the data cannot
  tell them apart). A place page's description names the category and the
  distance from the forest boundary. Every sitemap page
  (`test/seo-metadata.test.js`) follows the same rules: `og:title`, where the
  page has one, equals the `<title>`; the description is at most 160 characters
  and never cut mid-word. A Ledger edition's description is whole sentences
  from its link preview, and a count such as "and four other towns" only closes a
  list of town names (editions published earlier read "and 4 more"). Category pages say "near Epping Forest", never "in". A place page
  also carries a schema.org JSON-LD block typed per category
  (`BarOrPub`, `Restaurant`, `CafeOrCoffeeShop`, `Store`, `Church`, `School`,
  `MedicalClinic`, `Campground`, `Courthouse`, `ExerciseGym`,
  `TouristAttraction`, falling back to `LocalBusiness`) with
  address/geo/telephone/sameAs where known.
- **Output**: `find/<slug>/index.html`, gitignored like `nearby/<slug>/` —
  regenerated fresh on every build by `scripts/generate-business-pages.js`,
  wired into `npm run build` after `generate-find-pages.js` and before
  `generate-sitemap.js`, which lists every slug via `listBusinessSlugs`.
  Sitemap priority is deliberately lower than the category pages and
  reports (`0.3` against `0.5`/`0.6`): roughly 1,500 of these next to a few
  dozen category pages would otherwise dilute crawl budget away from the
  pages that actually drive discovery. `/find/events/` keeps the category
  pages' own priority (`0.5`) as a hub rather than one of the 1,500.

## 6.8 Town pages (`/places/<slug>/`)

**Walk pages (`/walks/<id>/`): none.** Walks are a beta feature (owner decision: all walks behind the beta flag, none in search). The build writes no walk page (`removeStaleWalkPages` in `scripts/generate-find-pages.js` deletes any an earlier build left), no walk is in the sitemap, no generated public page links to `/walks`, and the walk content is not readable without the beta. `netlify.toml` rewrites `/walks/:id` to the app shell, where the beta guard sends a non-beta visitor to Nearby; robots.txt Disallows `/walks/` and `X-Robots-Tag: noindex` covers `/walks/*`. Tests: `test/walk-pages.test.js`, `test/netlify-toml-walks.test.js`, `test/e2e/80-walks-beta.spec.js`.

**Town Nearby page (`/places/<slug>/nearby/`).** A generated page per town (`generateTownNearbyPages`, `scripts/generate-find-pages.js`), the same renderer family as the category pages: h1 "Places in <Town>", the tab strip with Nearby current, up to 60 places nearest the centre first (no addresses), a unique title and description, a self canonical, CollectionPage JSON-LD, and an entry in the sitemap. The `netlify.toml` rewrite to `/app.html` is only the fallback when no file exists. Section headings on town pages are h2 (h1 then h2). The beta walks list (`/walks`) and the town walks tab (`/places/*/walks/`) stay in robots.txt Disallow and carry `X-Robots-Tag: noindex` (`netlify.toml`); a walk's own URL (`/walks/<id>`) is the same: app shell, Disallowed and noindex.

Every v1 town in `data/towns.json` has public address kinds, all of them the **app page itself** (the real
`app.html`, like `/nearby/<slug>/` and `/find/<slug>/`): the hub `/places/<slug>/`, a category page
`/places/<slug>/<category>/` and the Nearby page `/places/<slug>/nearby/`, plus the forest-wide `/places/`. Walks are a beta: no static `/places/<slug>/walks/` page is generated (`removeStaleTownWalksPages` deletes any left by an earlier build), the route is answered by the app, stays in robots.txt Disallow and carries `X-Robots-Tag: noindex`, and is not in the sitemap. There is no standalone town page, stylesheet or
generator any more. `scripts/generate-find-pages.js` (run in `npm run build` before `generate-sitemap.js`; the output is
gitignored and the e2e `global-setup.js` generates it once) writes each one with the town's content as static markup in
the inspector for search engines and the moment before boot, and the live app takes over at boot (the town panel, which
reads the town from the path). The hub's static markup is the live About tab, built by the same `townAboutMarkup` (`js/towns.js`): the shared tab strip (Places current, Nearby; the beta's Walks tab and walk count are live-only), "About <Town>", the sourced story, the facts line (the town's count per category) the neighbouring places, an "Explore the forest" link to `/places/` and, last of all, the story's sources. The header matches the live town sheet too (the town's icon, its name and the tagline; no Explore button there, no "Places in <Town>" category list), so the handoff to the booted app changes nothing on screen (`test/e2e/64-town-category-pages.spec.js`). The category pages, transport lists and other towns are reached from Nearby, the sitemap and `/places/`, not from the hub. Every link stays inside the app. The pages are public and indexable
(`alpha-gate.js` guards exact app paths only) with a unique title of at most 60 characters ("<Town>: places and history | Epping Forest Finds"; a category page title reads "15 history sites in Epping | Epping Forest Finds"), exactly one `<h1>` (the panel title `#inspectorTitle`, which the live app keeps), a description built from the page's own counts (a town with many categories names the first few and "more", so Buckhurst Hill and Leytonstone read differently from every other page; the generic wording is only a last resort), a
canonical, Open Graph tags (`og:image` is the 512px app icon for now, with `og:image:alt` set on every `/places/**` page; the dedicated 1200x630 town card of section 10 still needs an asset and is a follow-up) and a `WebPage` JSON-LD block with every `<` escaped. The reusable build libraries stay (`scripts/lib/town-categories.js`, `town-map.js`,
`town-transport.js`, `category-slug.js`).

Tests: `test/town-category-pages.test.js` (the category pages: which pairs exist, who is listed, order and distance
from the centre, addresses, counts equal to the town page's facts line, the way back, unique head tags, the sitemap, the
shared `js/towns.js` in a browser context), `test/e2e/64-town-category-pages.spec.js` (the live list equals the
static one, breadcrumb, sub-filter chip, empty state) and `test/town-hub-pages.test.js` (the hub is the app page, head tags, in-app links, the sitemap list) and the `snapshot: town-hub-loughton`
Playwright test in `test/e2e/31-public-snapshots.spec.js` (the booted town hub, Loughton).

## 7. The hero image

The supplied photograph of GPS-collared English Longhorns is used as the hero
image and as a separately cropped social card. The collar is the detail that
makes the live-cattle feature possible and tells the product's best story
without a caption.

Requirements:

- Beside the hero text, never competing with it: the headline sits on the
  forest-green panel and meets contrast requirements independently of the
  photograph.
- Readable at 320px wide (single column, phone) and at full desktop hero width.
- Served in a modern format at a sensible size. This page competes on mobile
  local search, so the hero must not be the reason it loads slowly.
- Not blocked behind JavaScript — it is part of the page, not an enhancement.
- A 1200×630 crop of the same image serves as the social card (section 10), so
  the composition needs to survive that aspect ratio with copy beside it.
- Meaningful `alt` text describing the animal, not the file.

The 1600×1200 hero JPEG and 1200×630 social JPEG live in `assets/home/`. The
hero is preloaded and neither image is blocked behind JavaScript.

## 8. The call to action

The CTA is **one swappable element**, not a theme running through the copy.
Launch must be a configuration change, not a rewrite.

The map is open to everyone, so the homepage shows the open state:

| CTA | Supporting line |
| --- | --- |
| Open the map → `/nearby` | "Free to use, with no account needed. Want the weekly Ledger by email? Sign up below." (“Sign up below” links to `#signup`.) |

No marketing page describes the app as invite-only, waitlisted, on trial or in beta.
The signup heading is “Be in the know”, the submit button
is “Sign up for updates”, and the introduction states news about the app and weekly Ledger updates.
The confirmation heading is “You’re signed up”; its text thanks the visitor and says they will get the weekly Ledger and news about the app, and can unsubscribe from any email.

**Cookie banner on the homepage.** Its text says “To see how people use this website. If you accept, the map will still ask you separately.” The app asks one combined usage-analytics question (`terms.html` §8): a homepage Decline carries over (`js/tracker.js` honours it, so the app's analytics stay off), but a homepage Accept covers the website only and the map asks its own question. On phones (max-width 480px) the banner is compact (no logo,
side-by-side buttons at least 44px tall and 12px apart, `role="region"` with focus handled as in §8) so the hero's “Open the map” button is visible above it on first load. The consent statement retains
the same mailing scope. The hero headline's cap on desktop is 3.4rem (base h1 is 4rem), set by `.hero:not(.page-hero) h1` in `assets/home/home.css`, so the hero CTA stays above the first-visit banner.

## 9. Mailing list

### 9.1 Provider

**Brevo**, called server-side from a Netlify function (create-contact endpoint
`POST /v3/contacts`, single opt-in). Brevo is a French company. Its data-residency
position is **to verify** before the privacy wording relies on it. It provides the compliant unsubscribe that is the
actual requirement. The Ledger is sent to the
same list by `.github/workflows/ledger-email.yml` (see `spec-weekly-report.md`,
"Ledger email").

Configuration: `BREVO_API_KEY` (secret), `BREVO_LIST_ID`.

The API key lives in a Netlify environment variable and is documented in
`.env.example` alongside the existing `ADMIN_PASSWORD`. **It is never exposed
to the client** — the browser posts to our own endpoint, which calls the
provider. The form never posts directly to a third-party endpoint.

### 9.2 Endpoint

`POST /api/subscribe` → `netlify/functions/subscribe.js`, routed in
`netlify.toml` alongside the existing `/api/*` redirects.

Accepts an email address and a consent flag. Returns a neutral success response
whether or not the address was already subscribed — an endpoint that reveals
which addresses are on the list is an enumeration oracle.

### 9.3 Consent and compliance

- The dedicated email signup uses an explicit **“Sign up for updates”** button
  instead of a checkbox. The nearby consent statement explains the sender and
  mailing scope, and is associated with the button via aria-describedby.
  Only submitting the form sends the affirmative consent flag to the endpoint.
- Single opt-in. A visitor who submits the form is added to the list straight
  away; no confirmation email is sent. The endpoint calls Brevo create-contact
  with `listIds`, the consent attributes and `updateEnabled: false`, so a repeat
  sign-up can never overwrite an existing contact's consent record. A created
  contact (Brevo 201) gets 200 `{ok: true}`. An existing contact (Brevo 400 with
  code `duplicate_parameter`) gets the same neutral 200, so the response does not
  reveal whether the address is already listed. **UNVERIFIED:** Brevo's real
  response for an existing contact, and its behaviour with `updateEnabled: false`,
  are not confirmed; the mapping must be checked against a live account.
- While sending, the form stays visible with a disabled submit button and busy
  state; repeated submissions are ignored. Errors preserve the address and restore
  the button so the visitor can retry. An address that Brevo itself
  refuses (a 400 `invalid_parameter` answer, for example one that passes the loose local
  check but is not a deliverable address) gets a 400 reading "We could not add
  that address. Please check it and try again."; a refusal for any other reason
  (a rate limit, a service fault) gets the "temporarily unavailable" message
  as a 502. A missing or invalid server configuration (key or list id) is our
  fault rather than an upstream one, so it gets the same message as a 500.
- On success, the entire signup introduction and form are hidden and replaced by
  a dedicated panel: an envelope illustration, the heading **“You’re on the
  list”**, and a line saying they are subscribed to emails from Epping Forest
  Finds and can unsubscribe from any email. There are no further steps and no
  confirm link. The heading receives keyboard focus; the panel scrolls into view
  only if needed. Reloading restores the form.
- Motion runs once: a 140ms fade and slight lift removes the entry panel, a 420ms
  height transition settles the card, and the envelope and text gently arrive
  over roughly half a second. There is no looping animation. Reduced-motion
  visitors get the same focused confirmation immediately, without animation or
  smooth scrolling.
- Record the consent timestamp **and the wording consented to**, so the record
  survives later copy changes.
- Every message carries a working unsubscribe link from the first one.
- Consent wording in the form and server-side record must match exactly:
  “By choosing “Sign up for updates”, you agree to receive emails from Epping Forest Finds: news about the app, and weekly Epping Forest Ledger updates.”
  Nothing else is sent to this list without fresh consent.

### 9.4 Privacy policy changes (blocking)

`terms.html` §2 currently states, under *"What we do NOT collect"*: **"Your
name, email address, or any account details."** Shipping the form makes the
published policy false. The policy must be updated in the same change set, not
afterwards. Required edits:

- Remove email address from the "do not collect" list.
- Add a mailing-list section: lawful basis (consent), purpose, what is stored,
  retention, and how to unsubscribe.
- Name the data controller: **Simon McManus**, `mcmanus.simon@gmail.com`.
- Name **Brevo** as a processor.
- Keep the existing anonymity claim intact for tracking data, and state
  explicitly that **mailing-list addresses are not linked to the anonymous
  tracking identifier**. This is true by construction: access is a single
  shared secret, so the gate carries no per-person identity there would be
  anything to link. Usage events from a signed-in beta member also carry a beta
  marker with no account details, which `terms.html` §1 says.

### 9.5 Abuse

A public POST endpoint will be abused. Mitigations, in preference order:

- Hidden honeypot field, rejected silently if filled.
- Submission speed is not treated as a bot signal: browser autofill can produce
  a legitimate immediate submission.
- Per-IP rate limiting in the function.

The function logs privacy-safe processing stages with the Netlify invocation
ID, including validation failures, honeypot acceptance, configuration presence
and the Brevo response status. It never logs the submitted address or
API key.

**Accepted decision (owner, final): single opt-in.** Sign-ups are added straight
to the Brevo list with no confirmation email. **Accepted risk:** anyone can submit
another person's address with `consent: true` and it is added to the list with no
confirmation from the owner of the inbox. The owner has accepted this; no
safeguard is in place beyond the honeypot. If this is revisited, Brevo double
opt-in is the alternative (a confirmation email the subscriber must act on).

No third-party captcha. The script weight and the privacy cost are not worth it
at this volume, and it would sit on the one page that must load fastest.

## 10. Social sharing

### 10.1 Social card

`index.html` declares `twitter:card=summary_large_image` and points its Open
Graph and Twitter image fields at the dedicated 1200×630 longhorn crop.

### 10.2 Requirement

- A purpose-built **1200×630** crop of the supplied longhorn photograph (§7).
- Absolute URL. `og:image:width`, `og:image:height` and `og:image:alt` set.
- `twitter:image` set explicitly.
- `og:title` is the same as the page `<title>`; `og:description` comes from the
  phrase bank (§3.3, §3.5).
- `og:type: website`, `og:site_name`, `og:locale: en_GB` — as `index.html`
  already does correctly.

### 10.4 Crawler access

The social image, the homepage, `robots.txt`, `sitemap.xml` and `/reports/*`
must all be reachable **without the alpha gate**. Crawlers and link unfurlers
carry no invite cookie. Gating any of them breaks every share preview.

The gate therefore covers only the app's five screen paths (`/nearby`,
`/nearby/search`, `/nearby/filter`, `/settings`, `/feedback`) and `/app.html`, never `/app`
itself (a bare redirect, not a gated page). This is a deliberate trade
recorded in `spec-alpha-access.md`: the loose assets under `/js`, `/css` and
`/data` stay public, because the data is public OpenStreetMap and a public
tree register, and because gated asset responses would poison the service
worker's caches.

## 11. Colour and type

The homepage uses the Ledger's editorial palette and typography:

| Token | Value | Use on the homepage |
| --- | --- | --- |
| `--paper` | `#f4f4ec` | Page background |
| `--ink` | `#181c11` | Body and headings |
| `--muted` | `#52514e` | Secondary text, captions |
| `--line` | `#ded9c6` | Rules, card borders, form fields |
| `--tree` | `#2e6b44` | Primary CTA, links |
| `--tree-deep` | `#1d4a2f` | Hero panel |
| `--bark` | `#9c6b34` | Offline-step accent |

**Dark scheme.** The homepage (`/` only, `<html class="home">`) follows the visitor's
`prefers-color-scheme` in CSS alone, with no script and no toggle: a dark token set in
`assets/home/home.css` replaces the page, card, text, line and accent colours, sets
`color-scheme: dark` for form controls and scrollbars, and restyles the first-visit cookie
banner to match. Green still marks actions and links, gold the sign-up card and focus on
dark panels, bark the access notes. Text is at least 4.5:1 and the email field's edge at
least 3:1. Screen only, so printing stays light. The other public pages that share the
stylesheet (`/contribute`, the reports) stay light.

Theme colour is `#24382f` in light and `#12160f` in dark, one `meta` per scheme. The homepage hero headline (`h1`, including its tagline) uses
self-hosted `Fraunces` (`--display-font`, weight 600, then Georgia), preloaded from
`index.html`; every other heading, the eyebrow, step numbers and the
ledger headings use `Roboto Slab` (the app's panel-heading face, `--panel-heading-font`:
Roboto Slab, then the Times-metric `Roboto Slab Fallback`, then Georgia) and body
copy uses `Public Sans`. Both are self-hosted variable latin woff2 files in
`assets/home/fonts/` (Fraunces, Roboto Slab, Public Sans), declared with `@font-face` and
`font-display: swap` in `assets/home/home.css` (and inline in `terms.html` and
`beta.html`) and preloaded from each page, so no marketing page makes a request to
`fonts.googleapis.com` or `fonts.gstatic.com` and the text shows in the fallback at
once. Their SIL Open Font Licences sit beside the files (`OFL-Fraunces.txt`, `OFL-RobotoSlab.txt`,
`OFL-PublicSans.txt`). The public `/contribute`, `/terms.html` and `/beta` pages use
the same two faces and body stack, so every public page reads as one site. Marketing
still never imports app CSS or JS; the Roboto Slab file is a separate copy of the
app's. The weekly Ledger reports, their `/reports` index and the community tree report use the
same self-hosted files (see `spec/spec-weekly-report.md`, "Fonts").

No new colours beyond the dark-scheme token set. If the design appears to need one, the answer is a different
weight or opacity of an existing token. Known exceptions, kept until a palette
decision retires them: the cream FAQ target highlight and sign-up card, the
Ledger's amber and brown type labels, and the `/contribute` rank tiles. No
existing token is close enough to substitute for them.

## 12. Testing

Per the project's completion checklist:

- **Unit** — email validation, the consent record shape, and the build-time
  counts step (including that it fails rather than emitting a blank count).
- **Boundary checks** — `test/home-boundaries.test.js` verifies that marketing
  assets bypass app caches and the app entry point does not import marketing
  assets. Homepage browser tests verify local assets load only from
  `assets/home/`, with no requests for app code or data other than
  the town map's `data/towns.json`, on desktop and mobile.
  Parallel worktrees select different local ports via `PLAYWRIGHT_BASE_URL`;
  each test run starts its own server and refuses an already occupied port.
- **E2E** — a spec covering: the homepage renders its copy with JavaScript
  disabled; the sign-up button sends affirmative consent; success replaces the
  form with a focused "You’re signed up" panel (no inbox guidance) in both
  motion modes; sending blocks duplicate
  requests and failures preserve the form for retry;
  the honeypot rejects silently; the CTA opens the map.
- **Screenshot** — `test/e2e/31-public-snapshots.spec.js` covers the homepage on
  desktop and mobile, while `test/e2e/32-public-nojs-snapshots.spec.js` covers
  its desktop no-JavaScript render. `18-homepage.spec.js` adds `snapshot: homepage hero with access links` and `29-cookie-consent.spec.js` adds `snapshot: homepage hero on first visit with cookie banner`. The sign-up success panel has its own
  `snapshot: homepage sign-up, "You’re on the waitlist" confirmation` test (the name predates the open launch) in
  `test/e2e/18-homepage.spec.js`. Baselines live in the flat
  `test/e2e/__screenshots__/` directory and are generated by the Linux CI
  visual-snapshot job.
- **Sitemap** — `test/sitemap.test.js` updated for the five screen paths'
  disallow.
- **Focus rings** — keyboard focus draws an opaque 3px ring at least 3:1 against what it sits on: the ink
  colour on the light page and footer, gold inside the dark green hero and call-to-action panel.
- **Accessibility** — a "Skip to content" link is the first focusable element
  in `<body>`, hidden off-screen until focused and jumping to `<main id="main"
  tabindex="-1">` so keyboard users can bypass the header. Heading order runs
  h1 → h2 (section headings) → h3 (inventory grid items) with no level
  skipped. Body text colours (`--muted` on `--paper`, and the hero's light
  green on `--tree-deep`) meet WCAG AA contrast (~7:1). The sign-up honeypot
  field carries `tabindex="-1"` so it is not keyboard-reachable despite being
  visually and semantically hidden.
  The cookie banner the homepage shows on a first visit (`/cookie-consent.js`;
  see spec.md "Analytics") never takes focus on load, is capped to 60% of the
  viewport height and scrolls inside itself on short screens and at high zoom,
  and on dismissal returns focus to `<main id="main">` (the skip-link target),
  or to the "Manage cookie preferences" control when reopened from there. Pages
  with no `main` fall back to their first visible `h1`; the programmatic focus
  draws no outline.

Note that `server.js` does not run Netlify edge functions, so the gate is
invisible in local dev. Homepage and sign-up behaviour is testable locally;
anything that depends on the gate's state must be exercised through
`npm run netlify:dev` or a deploy preview.

## 13. Non-goals

- No blog beyond the existing weekly ledger.
- No pricing, testimonials, or team page.
- No app store badges until the native builds in
  [spec-native.md](spec-native.md) actually ship.


## Community checks: homepage section and explainer

- **Homepage section** (`#community`, "Help keep the map right"): sits directly after the tree-tags section (`#find-trees`) and before the offline section. A short lead, three points (check a tree, add a missing tree, flag a place), and a closing paragraph saying the City of London's register stays the record, that enough agreement marks a tree as questioned, that findings are passed to the City of London, and that points are earned. One call to action to `/contribute`. No counts, no claims about timing beyond what the explainer says.
- **FAQ**: an extra "Can I correct something that's wrong?" item (`#faq-correct`, between the free and cattle items) with matching JSON-LD wording and a link to the explainer.
- **Explainer** `/contribute` (`contribute/index.html`): a static public page, linked from the homepage and from the Community screen's "How it works" link. It covers the short version, checking a tree, adding a missing tree (tag number and an accurate close location are required), checking a place (a person reviews every change), what happens to reports (daily comparison, the City of London export), points and ranks, and privacy. Marketing surface: independent styles, no app imports. Listed in the sitemap. It must be updated whenever the community rules in `spec-community.md` change.
