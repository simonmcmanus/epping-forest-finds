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

1. **72,115 notable trees.** Of them, 24,906 veteran trees make up the complete
   Veteran Tree Register, searchable by physical tag number, with navigation to
   individual trees and estimated ages. The rest are public and protected trees
   in the six beta tree towns, which have no tag and are not in the register.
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

> A free, offline map of 24,906 veteran trees, forest paths, pubs and grazing cattle, from Epping in the north to Leyton in the south.

On screens under 900px wide, or under 560px high, the forest has its room: it is
not seen there, and a screen reader still reads it.

### 3.3 One-line description (meta description, manifest, store listings)

> Explore 24,906 veteran trees in Epping Forest on a free offline map. Find one by its
> tag number, navigate to it and see its estimated age.

It says “one”, because some of the trees on the register have no tag number.

### 3.4 Longhorn and coverage wording

**Longhorns card** (the longhorns stop, §5): no wording on how fresh the positions are. The owner took it out on
28 Dec 2026. The offline section and the FAQ say that offline positions may be out of date.

**Coverage line** (for reuse; the homepage does not show it)

**Everything else you need out there**
> 9,162 paths and bridleways. 1,318 pubs, cafés and shops. 1,598 car parks,
> benches, toilets and gates. 1,106 bus stops and stations. All within walking
> distance of the forest.

### 3.5 Short forms

- Social/sharing line (`og:description`): **Explore 24,906 veteran trees in Epping Forest. Find one by its tag number, navigate to it and see its estimated age, on a free map that works with no signal.**
- Free/access line: **Free. No account needed. No signal needed.**

### 3.6 Banned phrases

Each of these contradicts something the project has already published:

| Do not use | Why |
| --- | --- |
| "No ads", "ad-free", "never any advertising" | `terms.html` §4 explicitly reserves the right to show sponsored or advertising content in future. |
| "Never get lost", "always know where you are", any safety promise | `terms.html` §11 disclaims accuracy and completeness. Do not imply navigational safety. |
| "Real-time" cattle or no network requests after download | Cattle move. Positions refresh periodically over the network; offline positions are the last saved ones and may be out of date. Say so in the offline section and the FAQ, including its JSON-LD. The longhorns card says nothing of it (owner, 28 Dec 2026), and calls its distances “last reported” to a screen reader. |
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

The figures on the homepage, in its `<head>`, and in §2 to §3.5 are real values from the current checkout:

| Figure | Source |
| --- | --- |
| 24,906 veteran trees | `recordCount`, `data/trees/index.json`: the opening, the trees stop and both descriptions in `<head>` |
| 72,115 notable trees | the veteran trees plus the public and protected trees (the chunk counts in `data/town-trees/index.json`), summed by `scripts/count-datasets.js`. Only §2 quotes it: the homepage does not |
| 9,162 paths | feature count, `data/local-paths.geojson` |
| 1,318 food & drink | feature count, `data/local-landmarks-food.geojson` |
| 1,598 facilities | feature count, `data/local-landmarks-facilities.geojson` |
| 1,106 transport | feature count, `data/local-landmarks-transport.geojson` |

**The homepage must never be able to quote a stale number.** `spec.md` states
approximately 500 food, 1,100 facilities and 520 transport features — all three
are now stale by a wide margin, which is precisely the drift a public page
cannot afford. (Those `spec.md` figures should be corrected separately.)

Implementation: the counts are written into the committed `index.html`.
`test/home-counts.test.js` holds the opening and both descriptions in `<head>` to
`scripts/count-datasets.js`, and `test/home-story.test.js` holds the story's
figures (below) to `scripts/report/map-inventory.js`, the same classifier that
supplies the Ledger. A dataset or classification change fails the suite, and
the copy is corrected in the same change. In the browser,
`test/e2e/18-homepage.spec.js` checks the story's counts of kinds of places
against the app's own `placeLabelFilterKey` over the loaded places.

Correcting it is `scripts/sync-homepage-counts.js`'s job, not a hand edit. It
rewrites the veteran trees' figure in `index.html` (a figure marked `data-fig` is
the story's own, and is left to its script), the figures in §2 to §4 of this document,
hides a category without a place in “Find your way” (§5), and runs the story's
script, all from the current data. `--check` reports drift without changing
anything and exits non-zero.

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

**The story's figures and files** are generated too. `npm run sync:counts` runs
`scripts/build-home-story.js` (also runnable alone, `--check` to report drift),
which writes every figure marked `data-fig` or `data-bar` in the stops, the panels
of the walks into `index.html`, and writes
`assets/home/story/grid.json` (places, veteran trees by type and age, and water
in a grid, for the signs), `towns.json` (each town's places by filter group, how
many street and park trees and protected trees it has, and `agesIn`), `veteran-walk.json` (the line of the walk round the veteran trees) and `walks.json` (of Save the forest, the one whose route the page shows (`DRAWN`), the places of the `stops`, each with its short name for the map, and the `line`, to within
3 m; of the three others, which have only their name on the map, that `name`, where they set out (`at`) and which of the badges is theirs (`cell`). All else of the four (`STORY_WALKS`) is in the page itself, and a test has it from `walkFacts`):
Save the forest, A royal hunting forest, the Loughton pub trail and Turpin's trail, which is the order in which the page has them (`FEATURED`). After them the page has the walk round the veteran trees (`ROUND`), whose panel names no place, as its line is in its own file. `walks.json` has its own order, on which the walks' colours rest, and a panel names its place in that (`data-n`). How many are on the card is counted by the build and written there as a word (`walks-here`). What each card says there is to see on its walk is in `ABOUT`, and what the map calls each stop of a walk whose route it shows, in 18 characters at most, in `SHORT`, both beside it in the script. The build
fails when a walk is missing from the data, when a stop has no short name or too long a one, and when a short name is of a stop that the walk no longer has. A station has none. The number of walks on the page is that of all of them. Each walk's colour
on its panel (`--walk`) is the one the forest draws it in, read from `COLOURS` in
`places-map/src/story/walk-lines.js`: run the script again when that list changes.
`test/home-story.test.js` fails when any of them is stale. Tree ages are the
app's own estimate (`estimateTreeAgeFromGirth` in `js/app.js`), reckoned for the
year in `towns.json` `agesIn`: a check keeps that year, and only a write moves it
on. Each walk's badge is fixed by walk id in `BADGE_CELLS`, its place in the row of them in
`walk-badges.webp` (six of them, 192px each, drawn from `data/icons/walk-badges/`, 53 KB). The weekly Ledger job
(`weekly-ledger.yml`) commits the story files with the other count changes.

**No line goes through a pond.** The forest draws small ponds larger than they are, to be seen, so a walk beside one
would lie across it. The script takes every line that the forest draws (the walks, the ways to them and to the cows) round
the ponds as they are drawn (`places-map/data/water.json`), 22 m off the shore, wherever it is within 12 m of one. Only the
line moves: lengths and minutes are those of the real route. `test/walks-off-the-water.test.js` holds all of them to it.

The veteran trees that the page introduces are those of the app's own “Veteran tree walk” (`veteran-tree-walk`,
`data/walks.json`, `ROUND`), all eight, in its order. They are in the script by their tags only (`MEET`), some
with what is said of their girth, and the build fails when the walk has others. A tree's species, place, girth, age and age group are the register's
(`data/trees`), and are written into the card between `story:veterans:start` and `:end`, with whether the card tells of it
(`data-told`). The build
fails, by the tag, when one is not in the register any more, is not alive or has no girth, when a tag is
there twice, and when what is said is not true any more. It is held against the living trees of its kind
that have a tag and a girth, and says so (“tagged”, “on our record”): wider ones with no tag do not count.
The walk's line goes into `assets/home/story/veteran-walk.json`, round the ponds as the other walks' lines do.

## 5. Homepage structure

Copy stays brief: no introductory filler. The sign-up form has no introduction: two short points lead straight into the form. The beta waiting list consent line under the form reads “We’ll email you about the beta. Unsubscribe from any email.” It is byte-identical to `BETA_CONSENT_WORDING` in `netlify/functions/lib/mailing-lists.js`. FAQ answers match their JSON-LD wording.

`/` is plain static HTML. **All copy is present without JavaScript** — a share
target that needs JS to say what it is, isn't one. JS enhances the sign-up form
(`assets/home/home.js`) and the story (`assets/home/story.js`, `story.css`); it
never gates content or a link.

The page is a scroll story followed by the reference sections. Each stop of the
story is a `<section>` with a card of real figures and real links, over a
picture of the forest that stays behind the cards. Where the device can draw it,
the app's 3D forest takes the picture's place, one swipe brings the next beat of
the story, and the map does the rest by itself.

### The story's stops, in order

| Stop | What the card holds | Button goes to |
| --- | --- | --- |
| Hero | Headline (§3.1), sub-line (§3.2), a “Scroll to explore” cue and, with the 3D and movement wanted, a “Play” button and a small one that stops what moves in the forest, over the whole forest with its towns' names. No button into the map (owner's decision, 25 Dec 2026): the header has “The Ledger” | none |
| Nature | Veteran trees, ponds and streams, with a tile for each | `/nearby/nature/` |
| Food | Places for food and drink, the same ones as the page its button opens: restaurants, cafés, pubs and bars, shops | `/nearby/food/` |
| History | Historic sites, plaques, monuments, wartime | `/nearby/history/` |
| Train | “21 minutes from London” (Liverpool Street to Woodford, TfL's Central line timetable, `api.tfl.gov.uk/Line/central/Timetable/940GZZLULVT/to/940GZZLUWOF`, read 30 December 2026), the four stations into the forest, with the 3D the next stop's name beside the Central line's roundel (red ring, blue bar, `assets/home/story/roundel.svg`), which also marks that station on the line, and the painted London that the train comes from | `/nearby/underground/` The card also names the forest by the line, each with the walk from its station by the app’s own route: Hollow Ponds from Leytonstone and Knighton Wood from Buckhurst Hill (the data has no shape for the wood, so Knighton Lake in it stands for it). As the train goes past, each has a sign on the map with its walk: Hollow Ponds on the way to Leytonstone and there, Knighton Wood on the ride to and from the cows (owner, 2 Jan 2027). Neither adds to the time of the stop. |
| Leytonstone | “Real buses and trains”: the station's next departures, live, and without them the Tube, rail and bus stop counts (below), with “Bus positions are worked out from arrival times. Powered by TfL Open Data” | `/nearby/transport/` |
| Woodford | The town's pubs, cafés, restaurants, notable trees, shops and history sites, the same six figures as on the town's own page (`notableTrees` in `js/towns.js` sums the trees), and two landmarks, each with its picture, a fact and how long the walk to it takes (below) | `/places/` and `/places/woodford/` |
| Loughton | “Want to find the cows?”, a search for them, and one of the map's painted longhorns on the card's edge (below). Without the 3D the collared-longhorn photograph (§7) in place of both. Nothing else (owner, 28 Dec 2026). A visually hidden sentence says what the search does. The cows come before the tree (owner, 30 Dec 2026: “It is strange how it goes straight into looking for a tree before you've even walked. Maybe we should show the cows first”) | `/nearby/cows/`, and beside it `/places/loughton/` |
| The tagged tree | “Verify a tree to earn a coin” (owner, 31 Dec 2026: “The text should say verify a tree to earn a coin”), then “15,000 trees all over the forest have a tag. Look one up by its number.”, from the register, rounded down to a thousand as the app's counts are (`taggedTrees` in `scripts/build-home-story.js`). A look-up of the tree that stands beside the herd: species, girth, estimated age, and a coin for verifying it (Beta). How far it is from the station is not said again: the way there is on the cows' card. The monarch's box says whole what it is about: “Queen Victoria was on the throne when this tree took root”, and under it the year by its girth and that a pollard can be far older. The same facts, with the tag's number, are in a visually hidden sentence | `/nearby/search`, the app's search, which finds a tree by its tag number |
| Walks (Beta) | “How about a walk?”, then how many there are to explore, and “Here are five.” (owner, 30 Dec 2026: “How about a walk should be the top title”). A rail of cards, one for each: Save the forest, A royal hunting forest, the Loughton pub trail, Turpin's trail and the Veteran tree walk, each with its badge at the left, its own name and one line on what there is to see on it beside that, and its length, number of stops and what it earns below (owner, 30 Dec 2026: “In the box, that should be the name of the walk … A little description about it”). They ask nothing. The cards are 10.5rem high, so that the map has the rest of the screen. Only the last is told in full, at the next stop (owner, 28 and 29 Dec 2026). Without the forest: the five, one under another, with the same words | `#signup` (join the beta) |
| Veteran trees | The app's own walk by eight veteran trees: its badge, “Veteran tree walk”, its length and that it is a round, how many trees, a coin for each, and Beta. Under it a line with a mark for each tree, and a box with one of three of them: its species, its tag, what is said of its girth, how far round it is and about how old. Under that the check of a tree with a coin for it. Then “Join the beta to walk it”, and beside a wide forest “See the trees on the map”. Without the forest, with no movement wanted, or once the movement is stopped, all eight are in a list with their facts | `#signup`, `/nearby/trees/` |
| What are you here for? | A total and a tile for each filter group, for the whole forest or for one town (below) | `/nearby`, the chosen group's `/nearby/<group>/`, or with a town chosen `/places/<town>/`, whatever group is chosen |
| Waiting list | The sign-up (§9, `id="signup"`), then “No need to wait for the map”, with a small link under its button, “Notice something wrong with the map?” | `/nearby`, `/feedback` |

**Eight beats.** With the 3D forest the thirteen stops are eight beats, and each beat
between the hero and the waiting list is one screen of scrolling, but for the one
from Leytonstone to Loughton, which has a screen for each of its three stops (`data-each`). So
the whole story is about twelve screens long. Nature, food and history share one
card, and so do Leytonstone, Woodford and Loughton. A row of tabs across the top of the
first of these cards, and the train's line across the top of the other (below),
names what is on it, and one of them is on at a time. The tabs of nature, food and history have
the picture that their kind has on the filters card, and so have the headings of the
three where every stop has a card of its own. A card taller than the screen scrolls past
whole. Without the 3D every stop keeps a card of its own, one under another. On a phone with reduced motion the towns' card scrolls past whole too where the cookie
banner, while it is asked, leaves too little room for it under the journey's buttons (360 and 320px wide), so that each of its
tabs and buttons can be scrolled to where it can be pressed.

**The pictures on the cards.** Nature, food, history, Woodford and Loughton have a
small painted piece of the forest standing on the top edge of their card, Loughton one of its cows. The train,
the veteran trees, the tagged tree and the walks have none, as their
stop shows the thing itself on the map, and neither have Leytonstone and the filters stop.

**The kinds' pictures** on the tiles, on the filters and on the forest's signs are copies of the app's own icons, in
`assets/home/map-icons/`, 132px at most. When an icon of the app changes, its copy here does too: put the new master from
`image-originals/data/icons/` (or the icon itself, where it has none) in its place and run `scripts/optimise_images.py`.
`test/forest-finds.test.js` holds each to the app's. The leaves on the signs (`leaf-beech.webp`, `leaf-hornbeam.webp`,
`leaf-oak.webp`, `leaf-holly.webp`) are the app's `data/icons/trees/` with the pale rim, and are drawn anew with them.

### The 3D forest

**Without it** (no JavaScript, data saving on, a slow connection, less than 4 GB of memory, no WebGL2, software drawing, or
an engine that fails to load or stops working) the same cards sit over a still
picture of the forest, `/data/places-map/still/forest-{phone,tall,wide}-{light,dark}.webp`,
chosen by the screen's shape and colour scheme with `<picture>`. Tiles are links
(nature, food, history, filter groups) or plain figures (towns, tree types and
ages), the tag look-up is shown already filled in, and the walks card is a short list
of the five, with their stops there for a screen reader. A failure after the 3D has started removes it and
returns the page to this state, on the cards as they are laid out by then.
Nothing on them is held back or faded any more, and nothing marks where the map
was: the next station, the line and the stop of a walk, the line under a tab. The keyboard's focus goes to the
link that takes a button's place, or to the heading of its stop. Without JavaScript, or if `story.js` does not
load, the walks card is that list too. Until `story.js` has run, a card that stops share
shows the first of them, and the walks card the list of all five. An error while it starts leaves
the plain page, with a card for every stop.

**On a slow line** (owner, 30 Dec 2026) the 3D is waited for only so long: 8 seconds from when the page is
there (`SLOW_LINE_MS` in `story.js`). Not every browser tells of its connection (Safari does not), so the
head's check alone does not find them all. Only the time counts in which the forest's script or one of the pictures that it cannot stand
without is still on its way (`onItsWay()`, `keepTime()`), so a slow device that has all of them and is still
drawing gets its forest. After that nothing more of it is fetched, what is under way is stopped, and the page is
the homepage of a device without the 3D, element for element (`doWithout()`): the still map, a card for every stop one under another, no tabs,
no Play and none of the journey's buttons. What the reader has before them stays where it is on the screen, at the top or
at a card that the address led to as well. A reader who is on the page's own way to a stop just then is at the heading of that stop at once, with the keyboard. The 3D does not come any more on that visit. A browser that
says its connection is slower than 4g, that data saving is on or that the device has less than 4 GB of memory gets that page from the start, as the app keeps its flat map there
(`placesMapAffordable`, `js/places-town-still.js`; owner, 30 Dec 2026). What a browser does not say counts as good enough.

**The still before the 3D.** The page opens on the whole forest, standing, on
every device: the same picture where the 3D is going to come. As it arrives it
grows up from its foot with a light spring in about half a second (CSS only, not
with reduced motion). It is the first picture asked for. `story.css` puts it in
the room that `clear(0)` in `story.js` gives the opening. The flat `land-*`
pictures in the same folder are the app's, and this page never shows them.

**When it starts.** The page's head checks the device as the app's 3D map does
(`supported()` in `index.html`: no data saving, no connection that says it is slower than 4g, no device that says it has less than 4 GB of memory, WebGL 2, no software drawing),
makes room for the camera before the first paint, and asks for `forest-3d.js` at
once, at low priority. `story.js` starts it as soon as the page has been
painted, without waiting for the page to finish loading, and asks for the
painted ground, the trees and the cows meanwhile. The forest is shown once all
that stands in the still is there. The lists of the later stops (`grid.json`,
`towns.json`, `walks.json`) and the tagged oak's painting come after that, and
nothing waits for them: a stop has its signs or figures as soon as its list is
there, and one that does not come is asked for again at the next stop that wants it, once at each. The
walks reach the forest whenever their list comes. The streets round the next
stops are made ahead only once the reader has gone past the opening, and while
the story is more than a quarter of a screen away the forest is not drawn (`unseen()`).

**It takes over unseen, and wakes.** The first 3D frame has the land exactly
where the still has it (`asStill()` in `story.js`) and fades in over it in 0.3
seconds. Then the forest wakes up, once, in about a second and a half
(`places-map/src/story/wave.js`): each town hops a little, its trees ripple and its
name comes out, and the trains set off. **“You” sets that off** (owner, 29 Dec 2026:
“could the you dot hitting the epping forest map be the trigger for the animate which
shakes the places as the map first loads”): as the bubble hits the map the shake runs out from there over all of it, the
nearest town and landmark first, and is at the farthest 0.85 seconds later. All of it only hops or sways where it stands.

| The reader at the opening | What sets it off |
| --- | --- |
| Has allowed their location before, and it may still come (`until`) | “You” landing, about 1.1 seconds after the forest is up. It is waited for no longer than 1.2 seconds, unless it is on its way down by then |
| No location, not asked yet, a refusal, too far off, or no “You” within that time | Nothing: from the south to the north, as soon as the forest is up or that is known |
| A “You” that lands on a forest that is awake, as after **Show me** | A smaller wave of its own (0.45 of the first) from there, with all names staying up |
| Presses Pause or scrolls on while the forest fades in, or while “You” is waited for or is on its way down | Nothing: no shake any more, and all the names are there at once |
| Has scrolled on, or is at another stop | “You” sets off nothing there (`stirs`), nor does the one at Loughton station for the cows |

There is never more than one wave from “You”. On a wide
screen the camera turns meanwhile to where the opening rests. There is none of it
with reduced motion, or for a reader who has scrolled on: the camera takes them
from the still's view to their stop. What can be seen of a card then stays as it
is until it has been off the screen, on a card that is still coming up too, or until they go to another tab: the
tagged tree's record is typed in only when they come to it again, and Woodford's
card keeps its two landmarks. On a phone the map then leaves them to the card.

**The keyboard.** With the 3D up, Down, Space and Page Down go to the next
stage, and Up, Shift with Space and Page Up to the one before. The stages are
the stops in their order. The page glides to where the stage's card waits in 1.1
seconds, gently at both ends (`glide()` in `story.js`; at once with reduced motion), and where stops share a card its tab is picked as
well. Any other key, a touch or a turn of the wheel ends the glide where it is. A press on the way goes one further, and a key that is held down goes on a
stage every 0.7 seconds. From between two stages the card that is on comes into
view first, and a card taller than the screen is read to its end before the next
stage. From the sign-up on the keys are the browser's own, and Up from just
below it comes back to it, or goes up it as in any page where it is taller than
the screen. The keys are left alone with Ctrl, Alt or Meta, in a field, a
select, an open dialog or the cookie banner; all of them on a page that is
pinched larger; and Space on a button, a link or a summary. On the walks' rail they go on
as from anywhere else: only Left and Right are its own. “Scroll to explore” is a link to the first stage that
does the same, 44px to press, and without the script a plain link down the page.
Focus that is in the card that goes moves to the new stage's heading, with a
ring for the keyboard only, and is what reads it out. Anywhere else, as in the
sign-up's field, it stays where it is, and the status line gives the heading.

**The camera goes by itself.** A beat is reached when its top has come above a
line 70% down the screen where the card is under the forest, and 55% down where
it is beside it. The camera then flies there in about 1.5 seconds, however the
reader scrolls on or stops. Before that, scrolling towards a beat only leans the
camera that way, by up to 12% of the way. A card that has been read fades out as
the next beat is reached, so that no card covers the forest while the camera
moves; a card still to come is never hidden. A beat is reached in the same way
before the 3D has started and after it has failed, only without the camera.

**The roundel on the train's line is whole** at every station it stands at. “The London Underground logo for
Leytonstone is getting cut off slightly at the top” (the owner, 30 Dec 2026): it stands a little higher than the
stations' own marks, and the window that the line goes along in has room over them for it.

**The land makes way first.** "The map should move up first before the panel
scrolls over it. We don't want the panel scrolling over it." (the owner,
30 Dec 2026). Where the cards come up under the forest, the land goes up, and to
its size, ahead of the first card. The page's own scrolling moves it, so it goes
back down in the same way under a finger, and its foot is above the card at every
place in between. The towns' names, the cue and Play go as soon as the page sets
out, unless the keyboard is on one of them, and are back at the top, and the journey's buttons come once the headline
has gone. The sign-up, the only other card that rises over the forest, has the
land go up ahead of it too, and out at the top. With reduced motion the land is
up in its place in one step, before the first card would touch it. The still
picture goes up in the same way until the 3D has its place, and where the 3D
never comes it leaves at the top ahead of the first card.

A card that has been read does not go up over the land either: its own way up
from its place of rest fades it. For the first 12px it stays whole, which take
its head no further than the land's foot, and by 64px it is out of sight and
takes no taps. It is there again in the same way for a finger that goes back,
and with reduced motion too. The journey's card stays from station to station. A
card with the keyboard's focus in it stays in sight, and one taller than the
screen is still read at its foot, so it fades as the next beat is reached. Beside
the forest and without the 3D the cards go as before.

**What plays there** starts once the camera is nearly there and goes by the clock,
not by scrolling, and it plays again when the reader comes back:

| Beat | By itself |
| --- | --- |
| Nature | About 7 seconds (owner, 30 Dec 2026: “I'm not sure it needs to go through each of the different tree types. Just showing the icons for the different trees would probably be sufficient”, “I like how it shows the ages of the trees. … It's nice to show we've got that depth of knowledge”): 2.4 with all of nature on the map and the types of the trees on the card, each with its number, and then the ages alone on the map, 1.1 seconds each: under 100, 100 to 149, 150 to 199 and 200 or more (`AGES` in `story.js`; below). A type is on the map once it is pressed. The signs of each type have its own leaf: beech, oak, hornbeam and, for the others, holly, the commonest of them (`LEAF_OF`; `leaf-*.webp` are the app's `data/icons/trees/` with a pale rim, which shows them on the dark signs). By age they have a tree |
| Food, history | 6 seconds each, and each lights its kind on the map |
| Train | The train comes out from behind London. As the camera flies to the south end of the land, London's landmarks (St Paul's, the Shard, the Gherkin, Big Ben and Tower Bridge, solid) come up from their foot in 0.7 s in front of where the line comes onto the land, so they stand there before the camera rests, clear of the card and the buttons. Nothing of the train is to be seen at first. It then comes out over St Paul's, carriage after carriage and up the line, for about a second and a half. Once the last carriage is clear they go down into their foot in half a second, the front ones first, and only then the camera rides with the train to Leytonstone in one move, and stands there. All of it takes 5.5 seconds: the train journey is not what the page is about, only how easy it is to get here (owner, 2 Jan 2027: “it feels like it spends too much time on the train and bus info”). It is so by the clock and from either side, and a reader who comes back to the stop sees it again from its beginning. London is nowhere else on the homepage: a reader who goes on or back while it stands there sees it go down at once, and nothing brings it up at another stop, in the opening or for a tap. It hides a train there, so it does not burst when it is touched. One who stops the movement there keeps it as it stands, and one who comes with the movement stopped, or wants none, has the train half out from behind London (`london` in the stop's look says how far through that is), and from there Play goes on |
| Leytonstone | The train waits for 5 seconds among the real buses on their streets, with the next departures on the card |
| Woodford | The train brings the reader there past Snaresbrook and South Woodford in about 5 seconds. It waits at the station for 17 seconds, and the walk to the landmarks is drawn meanwhile (owner, 27 Dec 2026): from 0.4 to 2.6 seconds from the station to Churchill's statue, which is then shown until 8, and from 9 to 11.4 on to All Saints' Church, which is shown until the end |
| Loughton | The train takes the reader there from Woodford in one ride of about 5 seconds, past Buckhurst Hill, which stays a mark on the line (owner, 30 Dec 2026: “It's going to go straight from Woodford to Loughton”). Its station is seen for a second (`calls`). Then the camera goes back over all of the forest, “cow” is typed into the search, the herds come up with how far each is to walk, the nearest is picked and the way to it drawn as the camera comes in with that, in 7.6 seconds (`hunts`). The camera then goes along the way to the herd in 4.6 (`walks`), and there is about 1.8 to look at it, with the tagged tree beside it. All of it takes about 16 seconds after the arrival (`cows` in `STOPS`) |
| The tagged tree | A short move from the herd to the tree beside it, with its tag on its trunk. Half a second after it the search field is pressed and the number typed in. The record fills in, with a quiet bar in the place of each value until it comes, the check is pressed about 3.2 seconds after the camera is there, and the coin is paid and flies into the score about 2 later. After a second more the journey goes on (`tag` in `STOPS`, `LOOKS`). A reader who goes on in the middle of it leaves it whole, and it is empty again as they come the next time |
| Walks | The five walks go by on their rail in about 17 seconds, and only Save the forest and the Veteran tree walk are taken stop by stop. The three others have their routes on the map too, each drawn whole and quickly (`RAIL.whole`), with no pins and no going round the stops (owner: “when it shows the other walks it should show the routes just not go round each stop”, which replaces 31 Dec 2026, when they had only their names). The order is Save the forest, A royal hunting forest, the Loughton pub trail, Turpin's trail and the Veteran tree walk (`FEATURED` in `scripts/build-home-story.js`, the only place that has it). Their times are `RAIL` in `story.js`. Save the forest is there for about 7 seconds: the camera comes to it calmly, the name of its first stop is up after 1.5 seconds and one more every 2, while its line is drawn from stop to stop, and the finished round is seen for about 1.3 more. The camera then goes back once to the ground of all of the walks (`ALL_WALKS`) and stands still there while the three others go by, the first for 2.4 seconds with the camera's way in it and the others for 1.5 each. As the card of each comes to the middle its route is drawn and its name comes up on the map where it sets out; the route gives way to the next one and the names stay (below, “A walk that is not taken stop by stop”). In one more move the camera goes to the veteran trees, whose brown line is drawn round in 2.5 seconds. That walk is the one that is picked (owner, 28 Dec 2026: “goes thorugh the walks and pics the veteran tree walk”): 4.2 seconds after it has come its card is pressed with a small settled movement, those beside it step back, and the journey goes on to it, where the line and the view stay as they are. No move of the camera takes less than 1.8 seconds (`TO_WALK`). The walks are one stage of the journey, so its buttons and the keys go on from there to the veteran trees. Whoever comes back finds the rail from its first card again |
| Veteran trees | All of the Veteran tree walk is seen from above and collected from there, in 12 seconds (owner, 29 Dec 2026: “im also not sure we need to go round the full veteran tree walk, it can just show in 3d it can just do the same top down view and show collecting the coins”). The camera goes from the walks' own view straight to the one that has all of the round in the clear part of the screen, with the brown line whole all the way, and stays there. The eight trees stand by the line in 3D, larger than life. From 1.9 seconds on one is checked every 1.05 seconds, in the walk's order (`first`, `each` in `STOPS`, `checked()`): a coin comes up out of its crown with leaves and a ring and flies into the score. The card tells of three of them for 3 seconds or more each: a hornbeam (tag 4694), a common beech (20870) and an English oak (20863), the widest tagged one, and the one that it tells of has its tag up on the map. The last coin is the largest, and all the other trees answer it. The card has no train's line. A reader who has stopped the movement before it set out, or wants none, has all eight coins at once |

**The journey goes on by itself** (owner, 26 Dec 2026). The opening waits. Once
the reader has set off, by scrolling, a key, the cue or “Play”, each stop plays and
the page then glides on to the next stage, through to the sign-up, where it ends:
never into the page below. A stop stays for as long as the table says, the tagged
tree until its coin is paid and a second more, and the filters 10 seconds from the
last thing that the reader does with them. Who does nothing with the filters goes on
after about 5 seconds in all (`alone`): to point at the card or at a town on the map,
touch the card, focus something on it or move the page under it counts (`handle()`),
and the line round Pause then begins again with the longer time. A card
with more words has longer: a quarter of a second for each word, and 1.5 seconds
(`time()` in `story.js`). What the map does in its own time is waited for by 4
seconds more at most, or by half of its turn for a longer walk. It holds (`holds()`) while it is paused; with reduced motion,
always; in a hidden tab; while the pointer moves over the card and for 4 seconds
after; while the keyboard is at something on the card (a heading that the page has
put the focus on holds nothing); once a tile or a town in the
filters is picked, until it is put away, “Play” is pressed, which puts away what is
picked in the filters too, or the reader goes on; once the reader has moved the rail of walks, by whatever hand;
with a dialog open, or the pointer or keyboard on the cookie banner; under a finger;
on a page that is pinched larger; and wherever the page is not at rest with the
card whole in view, or, where the card is taller than the screen, before its foot
has been seen, with the words of the tab that is on. After a scroll by hand the stop has all of its time again.
A page that is come back to, loaded anew or as the browser has kept it, waits until
the reader does something, at the stop that the address names (below). Pause in the first half of a glide that goes by itself
takes the page back to the card that was being read, and no further back however often
it is pressed on the way, and after that it comes to the next and stays there. A phone turned or a window resized in the middle of a glide
turns it to where the stage is now. These steps move no focus and are not announced,
but the first time that one is taken the status line says: “This page moves on by
itself. Use the Pause button to stop it.” Tab goes on from the stop that is on, though
the focus is still at the heading of one before.

**The address says where the reader is** (owner, 26 Dec 2026), and nothing else does:
no storage has it. At a stop it ends in the stop's name: `#nature`, `#food`,
`#history`, `#train`, `#leytonstone`, `#woodford`, `#loughton`, `#tag`, `#walks`, `#trees`,
`#filters` and, for the waiting list, `#signup`. `#cows` comes to Loughton too, straight at the search, without the station before it, and `#buckhurst`, a stop that the page had before, to the tagged tree. Neither is written. In the opening it has no name. Below the
story it has that of the card there (`#latest-ledger`, `#offline`, `#faq`, `#index`; `ledger` is the sign-up's box), and a
question that was linked to keeps its own for as long as it is to be seen. It is written in place
(`history.replaceState`, with the search and the history's state as they are) 0.4
seconds after the page has come to rest, so Back leaves the page as it always did.
A load, a refresh, Back from another page, a link and an address that is typed all
bring the page to that stop at once, before the forest is there: with its tab on, the
train already at Loughton where that is the stop, and the stop's time beginning anew.
A card that plays something waits for the forest there, as it does for a reader who comes from the stop before: at the tagged tree the search is
empty until the forest is there, the cows have not been searched for, no veteran tree is checked and no walk is on its way (`await3d()`, `story.js`). If the forest is not there
after 6 seconds, or does not come, the record and the search are whole, but the check of the tagged tree stays as it is printed, with no coin and nothing in the score: nothing has been checked.
When the forest does come, that record stays whole, and once the camera is at the tree the check is made with its celebration and pays, once. So it does for a reader who had scrolled to the record before the forest came.
The veteran trees pay only once the map is there, one after another. With reduced motion, without JavaScript and without the 3D the record and the search are whole from the start.
The browser's own way of putting the scroll back is off meanwhile
(`history.scrollRestoration`), as it knows nothing of the tabs. Cards that are still
finding their height do not move the page off its stop. A name that is not on the page is
ignored. After an address has changed the keyboard's focus goes along as with the keys,
or the status line gives the heading, and on a page that is opened at a stop the first
Tab goes on from its heading. A reader who has scrolled by themselves before `story.js` has come
stays where they are, and the address follows (`__homeScrolled`, set in the page's head). The focus stays on
“Scroll to explore” as the story takes over. Without the 3D, and without JavaScript, the names are the ids of the
stops' sections, so the same address leads to the stop's card, and the browser looks
after the scroll itself.

**The trees on nature's card** (owner, 26 Dec 2026). Under the two tiles, veteran trees and ponds and
streams, the card has how many trees there are by type and, in the same place, by age. It begins
with the types, and then each age is on the map in turn, over the whole forest and with the camera still, and its
figure has a frame and heavier words (`tour` in `STOPS`, `turnLeaf()`). Two buttons over them, “Trees by type” and
“By age”, go to where either begins, and the journey goes on from there. A figure that the reader presses stays on the map, and
holds the journey, until it is pressed again. With reduced motion, or for a reader who comes with the movement
stopped, all of nature stays on the map, the trees are there by type, and the button shows them by age. The ages
have their fine print under them. On a low phone the line over the tiles, and “Pollards are often older.”, are
only for a screen reader. Without the 3D both lists are there one under the other, each with its heading.
Food and history have larger pictures, as the three share one card.

**The tagged tree** is chosen by rule (`lookedUp()`, `LOOK_UP` in `scripts/build-home-story.js`): the widest living English oak with a tag that no other tree has, no more than 1.4 km from
Loughton station, at least 60 m inside the City of London's forest, so that no house stands before it, and rooted by the app's estimate in a reign that the page has a plaque for, at least 10 years from
either end of that. It is tag 18236, a veteran pollard 3.85 m round, 1.8 km from the station. The script writes the
card's figures from the register, and its place as `TAGGED` in `places-map/src/constants.js`; the page's script reads the number
from the card, and `test/home-story.test.js` holds them together. Its picture has a blank tag (`oak.webp`), and the forest draws the number on that, as on the veteran trees'. It is a little larger than the trees round it, which make way in front of it.

**Meeting the veteran trees.** (Owner, 28 Dec 2026: the veteran tree walk is the one walk that is told in full. Owner, 29 Dec 2026: it is not walked round, but seen from above as the coins are collected.) They come straight after the walks, whose last card is this one. Eight real, living trees of the register,
those of the app's own walk, stand in the forest where the register has them, each with the picture of its own kind (`places-map/src/story/veterans.js`). They are there from when the
forest is, a little taller than the trees round them. As the camera comes they grow until none is less than 70 pixels tall on a phone and 96 on a wider screen (`LEAST`), and the one that is told of is a quarter larger again
(`TOLD`), so that each can be made out from above. Each has open ground round it (`room()`, `story.js`), out of which the other trees shrink. The walk's line is brown, as their bark is (`AGED`, `walk-lines.js`), which none of the walks on the rail has, and the trees in its way make room for it as for any walk's.
There is one view (`meets()`, `stops.js`), which has the line and all eight trees at that height in the clear part of the screen, on every size of it. Nothing is loaded for any nearer one. The one that is told of has a tin tag with its number on its trunk, in the manner of
the tagged tree's, that comes and goes softly and is away while its tree answers its check. The colours of the map do not change.
On the card the walk's line has a mark for each tree, a coin that is pale until that tree's own is in the score (the walks' own `walk-line` and `walk-box`), and the box
tells of a tree from a third of a second before it is checked until the next that is told of (`telling()`), with the picture of its kind and its tag
under that. The stamp of each is pressed as it is checked. All three boxes lie over one another, so the card keeps its height. Where nothing moves the list of all eight takes the place of both, and is scrolled within that height: Tab comes to it, and the keys read it to its end before they go on to the next stage. While it is out of sight the keyboard passes it by.
A reader who comes back has them checked from the first again, and is paid for none twice. One who stops on the way has no more of them checked until Play. To a screen reader all eight are a list, and nothing
is announced as they take turns.

**A walk on the map.** The map shows the land and the line of the walk, and on the rail its numbered stops and their names (below). The line ends where the land does, but the narrow gap between two towns, where Connaught Water lies, counts as land. The trees in its way make room for it. With reduced motion, or where the
reader comes to it with the movement stopped, all of it is there at once.
Every line on the land lies under what the page tells of (owner, 29 Dec 2026: “THE LINE SHOULD GO UNDER THE COWS”). It goes as far as their feet and is hidden behind them, from every side and by day and night:
the cows, the veteran trees, the tagged tree and the trains (`overLines()`, `cutouts.js`), Churchill's statue and All Saints' Church as the walk comes to them (`over`, `stops.js`), and You. Behind other houses, buildings and trees
it is still seen, fainter (`THROUGH`, `walks.js`), so that it is not lost there.

The line of a walk is a quiet one (owner, 30 Dec 2026: “maybe the lines could be tighter”): 5 pixels wide in the walk's colour, 8 with its pale edge (`INK`, `EDGE`, `walks.js`), the same on a phone, with no steps along it. What is less than 5 m off the straight in what someone walked is left out of the drawing (`steadied()`, `walk-lines.js`). The ways to the cows and to Woodford's landmarks
keep their dashes.

**A walk that goes by** on the rail has one view of its own (`walkLook()`, `story.js`; `nearest()`, `stops.js`): its whole line and all of its stops, at the slant of the veteran tree walk's view, seen from
whichever way between south-west and south-south-east (`yaw` of `near`) brings it nearest, so that it lies across a wide screen and up a tall one, but not one that has a building of the walk end on and too narrow to be known (`NARROW`, `stops.js`), as Chingford's long station is from the south-west. The last card's is the veteran tree walk's own view. Between two such views the
camera goes straight, never further off than the further of the two, and to the ground of all the walks and from it just as calmly, each time in 1.8 seconds (`TO_WALK`). It stands still from the first stop to the last. The veteran trees' line, which has no names to wait for, sets out once the camera is nearly there (`begins`).
The line and the sign of the walk before go within 0.25 seconds. A line is drawn from stop to stop (`calling()`, `walk-lines.js`): as it comes to one that stop's pin comes up, larger than the others for its turn, with its short name on a sign over it, one name at a time (`posts()`, `walks.js`; the sign is that of the towns and the herds,
`signs.js`). A station has only its pin. The pins stay. The veteran trees have no names here, as the next card tells of them.
The map keeps 96 pixels clear at the top for a walk and its pins, so that a name over the highest of them is under the journey's buttons, 24 at the sides and 16 over the card (`NAMED`, `story.js`), and no name goes nearer than 8 to the edge of the screen or over the card beside the map.
A card that is pressed or swiped to has the camera set out at once. Save the forest and the Veteran tree walk go by once, and the first of them stands there with its pins; for any other the map has the ground of all of them and its name. Pressed again in the middle, or with Enter, it goes by once more. Pause holds the line and the name where they are, and Play goes on from there. With reduced motion, and for a reader who comes to a walk with the movement stopped, all of the line, the pins and every name that has room
are there at once (`all`).
Each stop has the numbered pin that the app has on its walk maps, in the same gold (`stop-pins.js`; a test holds it to `drawWalkPin`, `js/renderer.js`), numbered in the order of the stops on the card; a walk that ends where it begins has that stop
once. A stop that is a building of the map (within 67 m, `stopsOf()`) has that in 3D, large enough to be known, with the pin on its roof: the main
buildings, and the pubs and the station that otherwise only a raised town has. The next walk's are fetched while the one before it is seen, and one that is late comes up when it is there. Where less than 150 pixels are clear, as on a phone of 320 by 568, the pins stand
on the ground and no building is made larger. The way from the station to the walk is not in the picture; the card's list says it.
Until `walks.json` has come the map has all five walks' ground in view (`ALL_WALKS`).

**A walk that is not taken stop by stop** has its line on the map, and no pin and no stop there. While the camera stands over the ground of all the walks, the walk's own name comes up on a sign of the same kind with its badge, over the place that it sets out from (`walk-names.js`): 1.3 seconds after the
camera has set out for that ground, or 0.2 where it is there already. The names of the walks before it on the rail stay. The one whose card is in the middle has the first choice of its place, moves aside for the edge of the screen, and one that would then lie on another is left out, as its card has the
name. With the movement stopped they are there at once. With no movement wanted the card is the list of all five, and the map has Save the forest whole.

**"You" at the walks** does not fall onto the map (owner: “the walks section animates in the you dot - it doesnt need to do that”). A look of a walk is `placed`, and a reader who has shared their place sees the dot simply there.

**Finding the cows.** The search is on the journey's card, under “This stop: Loughton”. It begins over all of the forest, as at nature, with “You” at
Loughton station and no cows to be seen. The card is a search that looks as the app's own does, in
the page's own CSS: a field with its magnifier and clear mark, how many it finds and from which station
they are measured, and rows of cows, each with her picture, name, distance and time on foot, in the app's own words
(`formatDistance` and `walkTimeStr`), and an arrow the way that she lies on the map. “cow” is typed in: the app
finds each cow by that word, and not by “cows”. There are four rows, or three on a phone and on a screen
under 700 pixels high, so that the herd and the tree have their room over the card. The last of them is the nearest that is really there: the nearest cow of `/api/cows`, by the
app's name for her, which goes by the number of her collar, or by where she stands for one that has none (`herdName`, held to the app's `js/cow-names.js` by `test/home-story.test.js`), and with her own distance, which is the one on her herd's sign where that has one, or with no answer from the collars the nearest pasture, “Cow pasture”, which has room beside its distance on one line. Those before it are of the
made-up herd by the tagged tree (below), and the first of them is the one that is picked. With nothing that is really there to show, the last is one more of those. The number of matches is
how many there are before that is cut to the rows there is room for: the five made-up cows, and with them those on the map's pastures, or all that the feed
has where there is no way to any of them. While it is pastures that are found, it is those that count. On the map the collars of each pasture spring up one herd after another, each under a sign with a
cow and the distance and time of its nearest. All are measured from the one station, so that they
can be compared. The rows have their places, still empty, while the word is typed, so the card stays as high.

**The tagged tree's card is in two parts** (owner: “split the tree tags into two parts”): 1, look up a tag number to find its age and the monarch, above the record; 2, verify the tree for its coin, above the check.

**The filters are not the end** (owner: “maybe the beta section should be peeking in slightly so you can see there is something more to come”). The filters stop is 4.5rem short of a screen, so the top of the beta's waiting list is in view under its card.

**A town chosen from the filters' list** (“Figures for”) is zoomed to on the map, as well as changing the figures and the button to go into it (owner: “the figures for drop down doesnt do anything that I can tell - should it zoom into the area?”). Choosing the whole forest goes back. Pointing at a town with a mouse does not zoom, and the way into the app stays on the button, so that choosing from a list never leaves the page.

The nearest is then picked: its tile is marked, its sign turns to the colours of the other time of
day, and the way to it is drawn in the dashes and colours of the app's own route. The camera comes in
with the line, in one move and once only, until it has all of the way and the herd in view with the
town round them, and no nearer; the other signs go as it does. From there it walks to the herd (below), and the tile's arrow turns into a tick as it
comes there. Pause holds it wherever it is, and Play goes on from there. Coming back begins it anew. With reduced motion, or for a reader who comes to it with the
movement stopped, there is no walk: the herd is in view at once, with the tree beside it and the search whole. A sign lies to the right of its herd, so that it hides neither the cows nor “You”, moves
aside for the edge of the screen, and is lifted clear of one below it and of “You”. The made-up herd's sign (below) speaks for the pasture of its own town too, which has none. The tiles are pictures, and are not pressed.

The ways are made by the app's own routing (`js/routing.js` over the local paths and
roads) when the page's data is made, and are in `assets/home/story/cow-routes.json`,
one for each pasture that the 3D land has, after the one to the made-up herd. Each cow is as far as it is
along that way and then over the grass to where her own collar was reported (`places-map/src/story/hunt.js`), and every
one that was reported has a distance. A herd's cows are drawn where there is room for them, twelve at the most, so the line on
the map goes to the one that is drawn nearest to the nearest collar. A herd whose pasture is just off this land is shown on
another field, and is as far as the way to its own pasture is long (`metres`). One that there is no way to has no
distance, only “Last reported near here”, and a sign with the cow alone. With no answer from the
collars, or none in any pasture on this land, the forest has cows of its own on both pastures, and it is a “Cow pasture” that is found. The made-up herd comes before those too, and never stands for them: with no answer the card counts its five cows and the two pastures, “Example: 7 matches”. The count begins with “Example:” whenever made-up cows are listed, on one line with “from Loughton station” (under 380px “from Loughton” is all that is seen of that), and nothing else says so on screen.
Until the ways have come, or where they never do, the herds are found all the same, the made-up one first, as the camera goes there: its cows are “Grazing in the forest”, with no distance, no herd has a sign, and the camera stands at once where the walk to them ends.

**The herd by the tagged tree** (owner, 30 Dec 2026: “It is strange how it goes straight into looking for a tree before you've even walked. I think maybe we should show the cows first. Maybe we need to fake the cows being in the forest. Have some fake cows in the forest. Walk to them. That's where you see the tree.”). The forest has five made-up
cows on open grass 20 to 60 m from tag 18236 (`MADE_HERD`, `places-map/src/constants.js`), off its paths and clear of the tree and its tag, whatever the collars say. They are of the homepage only: the app has none.
`buildCowRoutes()` writes the app's way from Loughton station to them first, so their herd comes first in `api.herds()`, is the nearest of the search and is the one the way is drawn to; its five cows are serials
`made-0` to `made-4`, each as far as that way is long. After the search the camera goes along the way to them, by one number from 0 to 1 that the page hands over (`{ herd: true, along }`, `walked_to` in `stops.js`):
from where the search ended to a view with the herd and the tree together in the clear part of the screen. The tree draws in to its size as the streets of its town come up, and the camera comes nearer with it, for a reader who wants no movement or has stopped it as well, so it ends in the same place whenever they come (`stood` in `stops.js`).
On the card each that has a row has a cow's name (owner, 2 Jan 2027: the first two cows should have names): the one that the app gives a cow with no collar, by where she stands, or where another cow in the list has that one, the next in the app's list (`madeName`, `story.js`). Their distance is the one on their sign. No word on the card says that they are live or were reported, and the
hidden sentence says “In this example the nearest are 1.8km from Loughton station, 21 min on foot.”, then “Others are …”, or “The longhorns’ own pasture is …” where no collar has said that they are there. The herds that were reported come after them in the count, and on the map while it is searched. From there the view of the tagged tree is a short move, with its number easy to read and the herd partly still to be seen.

From the top the card is a picture, the train's line, its title, the search, what that finds and the two ways on, and nothing else.
The picture is a painted longhorn (`stand-cows.webp`, one of the map's own) that stands whole on the card's edge, as the church does at Woodford,
and takes no height. On a phone under 700 pixels high it goes as the camera comes to the herd, which it would stand before. The photograph (§7) is there without the 3D. The search is `aria-hidden`, and is not there without the 3D or on paper. What it
finds is once in the card's visually hidden sentence too, as soon as it is known (above). It is not announced.

**The journey from Leytonstone by Woodford to Loughton.** At Leytonstone the train waits among the buses (below). The view of Woodford has the station
with the waiting train, the statue and the church in it, and “You” at the station. The walk to the
statue draws itself from there along its streets, in the dashes of the other ways from a station, and as it
comes there the camera goes near to the statue. Then it goes back out, the walk goes on to the church (for a stretch
back along the way that it came), and the camera comes near to that (`walks` and `sights` of `woodford` in `STOPS`). The walk is the
app's own walking route, in `assets/home/story/sights.json` (`buildSights()`), and the row and the caption of each landmark
say how long its part takes: “18 min walk from the station”, “17 min further on”. It has gone before the
train leaves. All of it is there at once with reduced motion and for a reader who comes with the movement stopped. Where the card has its two
rows to be seen each is a button, which has the map show the walk as far as its landmark, and pressed again lets go of that. Each landmark grows on
the map until it fills the room over its caption, a small card with its name and
a fact that points at its foot, and is itself again as the camera leaves. It does so with the camera's way to it (owner, 29 Dec 2026; `grows.js` and `RISES` in
`stops.js`): from a twentieth of that until just over half, so that it is at its full size when its caption and its stamp come and the camera, which is a little behind, is still coming to rest.
On a phone, where the two are drawn larger from all of Woodford too, they grow over the last part of the train's ride there and are as large as they get before it stands.
A page that turns back or on in the middle of the way takes each on from the size that it has, never quicker than in 0.45 seconds from its own size to the full one, and with reduced motion it is as
large as it is to be at once. The large painting of the one that comes next is fetched from when the train sets off for Woodford (`shows` of `api.look`). Then
the train leaves by itself, with the camera behind it, and takes the reader past Buckhurst Hill to Loughton. It waits there while the camera goes to the cows. No train goes anywhere by itself after that. No other train of its line comes to stand beside it
while it waits at a station. A reader who scrolls on from Woodford, or
presses another station, sends the train off at once, and scrolling back up, or a station
before, brings them back with it. It goes past the stations between, as from Woodford to Loughton past Buckhurst Hill. In the middle of a ride
it turns round where it is. Who comes from above finds the train at Leytonstone, and who
comes from below at Loughton. Pause holds the train:
with the landmark that is on, or on its way. While it is paused a station goes to its town
at once. Another train that is ahead of it on its track turns back. A card
taller than the screen has only the one screen, and goes by the clock, the stations, the
buttons and the keys. Each of its stops begins at the head of the card (`placeOf()`), however the
reader comes to it: with a button or a key, by itself, from below or by the address.

**The line across the journey's card** (owner, 27 Dec 2026). It is the train stop's own line, stations and roundel, in the same
place, carried on to Loughton (`layLine()` and `track()` in `story.js`, `.line` in `story.css`). It shows four stations, and three on a screen narrower than 360px, from the one that the train is at, so that the next stop is always there to press.
The line goes along with the train: from Snaresbrook on those that are passed go off to the left and the coming ones come in at the right, until Loughton is at its end (`--place`).
It moves as far as it takes to show a station that the keyboard comes to, too. The roundel is where the map's train is. The station that it is at is in heavier letters, and over the line is “Next stop” with the coming one, or “This stop: Loughton” at the end (not on a screen lower than 700px). Leytonstone, Woodford and Loughton
are buttons, 44px to press, in a group called “Stations”; Buckhurst Hill is a name on it that the train goes past, and no button. The line takes no more room at one
stop than at another. With reduced motion it changes without sliding.

**The departures at Leytonstone** (owner, 28 Dec 2026; `tellTimes()` and `calls()` in `story.js`, `.board` in `story.css`). The page itself
says “In the app, buses and trains move with Transport for London's live times.” over the counts of Tube stations, rail stations and
bus stops. While the forest has a true answer from TfL (below) the words are “These buses and times are real, live from TfL. All except
this train, which is just for you.”, and a board comes in the place of the counts: “Leytonstone station”, “Live” with a dot that beats, and the four that leave
soonest (three on a phone held sideways, `--rows`), each with the roundel or the number on a red plate, where it goes to and “2 min” or, under 30 seconds, “Due”. There is a train
and a bus among them where both run: the only one of its kind is in the last row that there is room for. The minutes count down; one that has left makes way, and the next slides in at the foot. With no bus
in the answer the words are “These times are real, live from TfL. Only this train is made up, just for you.” Both have the same room on the card, so
nothing on it moves as one comes for the other. The page's own words and counts are there without JavaScript, without the 3D, with
reduced motion, on paper, with no answer, with one older than two minutes, and once the forest has given up; a count that the keyboard is at stays until
it has gone on. TfL is asked while the train is at the station and as it draws away. Pause stops the dot, and the board stays and counts.
A screen reader has the board as a list, and no change in it is announced. The train that is followed is the story's own, and the card says so.

The names and facts are in the card's own markup as a list, so that they are
there without JavaScript, without the 3D and with reduced motion, as two rows
with a picture of each: of a building that has a 3D shape a picture of that shape, from its front and with nothing round it
(`assets/home/story/sight-<id>.webp`, owner, 28 Dec 2026), so that the card and the map show the same church, and of any other its
painting from `/data/places-map/` (Churchill's statue). The first kind is drawn by `npm run picture:places-map -- sight` with the
map's own code (`places-map/src/portrait.js`). It has a stamp as the still pictures have, so `test/places-map-stills.test.js` fails
once the shape is another. Where the map shows them
itself the list is for screen readers only and the card keeps its height, but a
reader who has stopped the movement before the map shows either has both rows on
the card, and so has one who comes to it before the forest is there, on a screen
at least 600px high; the caption on the map is `aria-hidden`. On a lower screen
the card with both is taller than the screen. It then grows downwards, and its
head stays where it is. On a phone the painting on
the card's edge makes way for the caption. With little room that goes without how far the walk there is, and with next to none it
has the name only. The facts:

- **Sir Winston Churchill**, unveiled in 1959 with him there: Historic England, list
  entry 1430402 (31 October 1959, “among the 5,000 strong crowd was Churchill
  himself”). MP for Woodford 1945 to 1964: Hansard.
- **All Saints' Church**, built in 1874: Historic England, list entry 1358005, and the
  Victoria County History of Essex, volume 6. Churchill was born on 30 November 1874:
  Hansard.

**A town's figures** stand in cells that are as tall as what is in them. On a card
that stops share, the finds' and the journey's, each stop is only as high as its own words (owner,
28 Dec 2026): the card has the room of the tallest from the start, and what a lower one leaves of it is not seen (`trim()`,
`--spare`), from the foot of a card beside the forest and from the head of one under it, whose foot stays where it is.
The map has that room too, asked for once, with the stop. The card goes over from one height to the other as the stops change,
never while one plays.

**The app's own elements** (owner, 29 Dec 2026: “we want to use all the same ui elements we have in the app the idea is that is showing people how to use it. thats the only one to change now but that should be the rule going forward”). The
story shows the app's own elements, taken from its source by the build, and never a drawing of its own in their place. The homepage still loads no CSS or script of the app: `scripts/build-home-story.js` (`APP_ELEMENTS`,
`updateElements()`) takes an element's functions and all rules with its class from the app's files, word for word, with the app's values, light and dark, of the tokens that the homepage has none of its own for, and writes them between
`app element: <name>` and `app element: end` in `story.js` and `story.css`. Nothing there is changed by hand. With `--check`, and in `test/home-story.test.js`, a homepage that is behind the app fails. The first of
them is the visit stamp. Where it stands on a card is the story's own. The build stops where the copy would not be all of the element, or more than it: a rule, class, movement or token that would not come with it, or a rule for the app's own switch of light and dark.

**Visit stamps** (owner, 28 and 29 Dec 2026). Each place that the story goes to gets the app's visit stamp (`visitStampHtml()`, `.visit-stamp`, “Visit stamp” in the design system), round, with “Visits” and the number, as the train or the
camera comes there (`stamped()`, `stamp()`, `arrivals()`): Churchill's statue, All Saints' Church, the tagged tree and each of the eight veteran trees. A town or a station gets none (the owner, 30 Dec 2026: “Woodford shouldn't get a visitor stamp. You don't get visitor stamps for towns”).
Woodford's name has the town's own logo beside it instead (“Could maybe have the Woodford logo next to it”): the app's badge of it (`data/icons/town-woodford-badge.png`) without a frame, as in the app, copied to `assets/home/story/town-woodford.webp`. It is the only card that is headed by a town's name. It lands as it does in the
app, with its ripple and the number rolling in. It is always seen to land (owner, 30 Dec 2026): Churchill's statue and All Saints' Church have their caption on the map first, and the stamp comes down on that once it is up, about a second later (`titled`, `UP_MS`). Where the card alone has them, for want of room on the map, it lands on the row as the walk gets there.
The number is how often the story has come there while the page is open. It is 1 at first, and goes up as the reader comes back later, the old number rolling out: once they have stayed at another stop meanwhile. The first stamp is there at once, and from the second visit on only a page that has stood for a moment counts, and not a stop that is scrolled past (`still`, from `stand()`). A stop that plays again, a station that is
pressed again, a hidden tab and a train that is turned round before it has come anywhere are the same stay. Nothing is stored, and the app's own log of visits is neither read nor written.
It is the app's 56px, beside the field with the tag's number, at the right of a landmark's row and of its caption on the map, and in a tree's box by its name, on the ground of the tree's picture.
It lies over no words and makes no card higher: the first line under a title is let in for it, and its place is there from the start. It is there at once with reduced motion or with the
movement stopped, and is not there without the 3D or on paper. A screen reader has the app's sentence after the place's own words, “Visited once.” or “Visited 2 times.”, and the stamp itself is hidden from it.
“Real buses and trains”, where the train waits at Leytonstone, has none, as it tells of no place to visit (owner, 30 Dec 2026). Neither have Loughton and its cows: the app counts visits to places, veteran trees and ponds, and to no cow. Where a caption on the map has too little room, its stamp goes before any of its words do: the card has it too. With larger letters (`--larger`) all the lines of a landmark's row leave the stamp its room; at the usual size those are as they would be without it.

**Stops that share a card.** A line under the tab or tile that is on fills as its
time runs. The tab, the card's words and the signs change in the same frame, and
the words go out sideways as the next come in, the way that the reader goes, in
280 ms (`--motion-slow`), while the card stands still and the picture on its edge
fades where it is (at once with reduced motion). The words are cut at the card's sides
by themselves as they go (`slide()`): the card has no clip, which in Safari would cut
the picture that stands on it. Large letters
take the tabs to more lines. From a tab that is pressed the journey goes on. A card
that is scrolled down to begins with its first stop. A page scrolled under a mouse
that lies still does not hold the journey up, nor does a mouse left lying on the
card. The clock (`play()` in `story.js`) runs only while something is moving,
the story is on the screen and the 3D is up. Where only the time of a stop runs it
looks up every 100 ms, and the lines go evenly in between.

**The journey's buttons** are one set for all the stops, each 44px to press, on a
cream pill that is always in the same place: “Previous stop”, “Pause” or “Play”, and
“Next stop”. Where the card is under the forest it is at the top right over the
map, and beside it at the foot right, and no name, pin or sign of the map is put
behind it (`clear()`). It is there once the 3D is up. In the opening, where the trains,
the cows and the trees move too, it is one round button without the line, “Pause
movement” or “Play movement”. Where the cards are under the forest it is beside the cue
and “Play” at the foot, so that the header and the title are clean, where the three fit
on one line with 16px at each side, and under the header's link on a narrower screen,
with larger letters, or where there is no room for the cue. Beside the forest it is in
its own place at the foot right with a mouse, and beside the cue and “Play” without
one, where the towns' names are up. On their row it goes up the page with them
(`.in-row`, `settle()`). What is stopped there stays so at the stops. “Play”
beside the cue sets the journey going, and the movement with it. A line round the
middle button, 4px inside the pill all round, fills with the time until the next stop. Previous and next go by
stage, as the arrow keys do, and the last stop has no next (`aria-disabled`, so that
the keyboard keeps its place). Pause (WCAG 2.2.2) stops all that moves by itself, at
every stop: the journey, the train, the camera's own way along a stop and the coin,
and in the forest the trains, the cows and the trees (`stopped()`). The camera still
goes where the reader goes. A stop that is come to meanwhile is at its end, with the
tagged tree's record whole and paid. Play goes on from where it was, and a stop that
was come to at its end plays from its beginning. Where something that is picked holds
the journey the button says “Play”. With reduced motion nothing moves by itself, so
there are only the buttons for the stops before and after. The arrow of “Scroll to
explore” nods three times and rests.

**What a walk earns.** One coin for each veteran tree with a tag by its route, once the
walker has checked it, and nothing for its stops or its end: the app's own rule
(`checkpointEarnsCoin` in `js/walks.js`, over `data/walk-checkpoints.json`), by which
`scripts/build-home-story.js` has the trees of each walk. The `coins` in `data/walks.json` are not paid and never shown. Each
panel has the coin with “+N” beside the walk's length, for a screen reader “N coins for its trees”
(the app's own label for an amount without its “earn”, and what the coins are for), and “Beta” after it. The whole list of the trees is in the page under the stops: to be
seen on paper, and on the screen for a screen reader only.

**Checking a tree** (owner, 26 Dec 2026: each veteran tree that is visited is verified and pays a coin, and that is worth celebrating).
The tagged tree and the veteran trees have the same row at the foot of the card: the check and what is said of it
(`.check`), and “Beta” at the tagged tree (the veteran trees have that beside the walk's name). It says “Verify it”, and “Verified. 1 coin for you” once it is done. “Verified” is the app's own word. Once all eight are done it says “All 8 verified. 8 coins for you”. The row is as high all the time. Without the forest
the veteran trees' card has one row for all of them: “Verify them, a coin for each”, which a reader with reduced motion has until the forest is there. There is one celebration (`cheer()`, `story.js`), at the tagged tree about
2.1 seconds from the press until the coin is in the score:

- the check gives as it is pressed, and its tick is drawn from the left (in the coin's place, where it is small on the coin's edge once that is won);
- at the tagged tree, at 0.26 seconds the tree swings and stretches on a spring for 1.6 seconds (`api.cheer(i)` or `api.cheer("tag")`,
  `places-map/src/story/cheer.js`), three leaves come loose, and its tag spins round;
- at 0.54 the tag is the coin, which leaps out of the trunk past its place and settles, with a ring of light over the ground, one round
  the coin, a glow, a light over its face, ten leaves and seven gold sparks that the air holds back as they sink, and a large “+1”;
- at 1.56 it flies in a bow to the score, with three sparks behind it. The score gives, a ring goes out from it and the number rolls over.

A veteran tree is seen from above, and has a smaller one (`SMALL`) of 1.2 seconds until its coin is in the score, with no “+1” of its own: the tree swings, the coin leaps out of its crown, large enough to be seen from up there, with a ring, five leaves and four
sparks. One begins before the one before it is quite over. The check on the card is pressed for the three that are told of. The last (`FINAL`) has nothing after it: a larger coin that stands longer, twice as many leaves and sparks, and
one after another all the other trees swing with it. The shapes, tones and beats are the app's (`js/points-hud.js`), taken over in the page's own tokens: nothing of the app is loaded. One celebration is
36 pieces of the page at most, moves by `transform` and `opacity` only, and leaves nothing behind. What is strewn is cut off at the card's edge, so none of
it is over the words. A reader who goes on in the middle, or stops the movement, has the coin at once. Where the 3D stops working in the middle, all that is in the air goes at once with
it, and the plain page has its checks as they are printed. With reduced motion, or
the movement stopped, the tick, the coin and the counted score are there from the start. What plays by itself is not announced.

**The coins and the score.** What a coin is for is said once, in the tagged tree's heading, and everywhere else a coin is only an amount. The walks on the rail pay none on this page: they only say what they earn. The score is a coin and a number
beside the journey's buttons (`.score`), at the top of a phone and at the foot of a wider screen. It is one score for the visit to the page: the
tagged tree's coin is its first, then come those of the eight veteran trees, once each. It counts as each coin lands, and
is there from when the first coin is on its way until the veteran trees are over: at the walks between them it stays as it is, and the last of them is still seen in it for about a second. From the filters on it is gone. It is not kept for another visit.
A reader who has set out for another stop before the camera is at the tagged tree is paid nothing for it until they come back. A reader who goes on while a coin is in the air, or stops the movement, has it at once. With reduced motion, or with the
movement stopped, no coin flies and the number is right at once. It is `aria-hidden`: the lists say what each walk earns.

**How each walk is come to** is one line over its stops (`.walk-from`), to be seen on paper and, on the screen, for a screen reader. For one that does not set out from a station it is the walk from
Loughton station, with the distance of the app's own routing and the time in the app's own words (`WALK_WAYS` in `scripts/build-home-story.js`): Turpin's trail, Save the forest and the Veteran tree walk. A royal hunting forest
has “By train to Chingford station, London Overground” (`WALK_TRAINS`), with no journey time, as none is in the data. The Loughton pub trail sets out from Loughton station itself and has none.

**The rail of walks** (owner, 27 Dec 2026). Each walk is a card in its own colour, as large as the room allows, with its badge, what it asks and a line that answers, its name, length, number of stops
and coins. One is in the middle and the next peeks in from the side, so that it is plain that there are more. What it asks starts at the same height on every card, and spare room
goes under it. Five small marks in the corner (`.walk-turns`) say which it is. The four that are only shown open nothing: the cards are the options of a list named “Walks” (`role="listbox"`), and the one in the middle is the selected one. One at the side comes to the middle when it is pressed, with its walk on the map,
and to press the one in the middle only keeps it there. The Veteran tree walk's is the one that goes somewhere: pressed, or with Enter while it is in the middle, it takes the reader to that walk at once (`pickCard()`). A swipe, a drag with the mouse and the left and right arrow keys go one card along, not past the ends. The list has one place in the order of Tab, and its ring is on the card in the middle. A finger, a pen or a mouse button that is down on the rail holds it for as long as it is there, and lets go of it wherever it is let go. After any of these the rail stays
where it is until “Play”, which goes on from that card with the time that is left, to the last and on to its walk. The card has one height for every walk (`--rail-high`). Its sizes go by the room in the card (container queries),
with plain ones in front for browsers without them (Safari 15).

`#chingford`, which had a stop of its own before, comes to the walks with A royal hunting forest in the middle, and the rail waits there until “Play”, which goes on from it. It is not written into the address any more.

The whole of each walk stays in the page: the way there, its stops, what there is to tell of each and its trees. The Veteran tree walk has only the way there, as its trees are the next card. **On paper** all
five walks are printed whole, with all of that. **On the screen** without the forest, without a script and with reduced motion there is no
rail but a short list: the five one under another, each with its name, what there is to see on it, and its length, stops and coins. All
the rest is there for a screen reader. With reduced motion over the forest on a phone, or on a screen less than 800 pixels high, what there is to see is for a screen reader too, so that the walk on the map keeps its room. With reduced motion the map has the first walk by itself with its stops, or A royal hunting forest at `#chingford`. On a phone of 664px height that is all in view. On a phone held sideways, and where the cookie banner leaves too little room while it is asked, it scrolls past whole as any taller card does.
To a screen reader the walks card's heading is “How about a walk?”, each walk's name is a
heading over its list, and nothing is announced as they go by.

The lines are written by hand from the facts, at most 80 characters each, in
`scripts/home-walk-lines.json`, beside the fact that each is written from. A legend is
told as one. A fact of 80 characters or fewer needs none: it is shown as its own line,
also when it has just changed. When a longer fact changes its line is gone from the
page until it is written anew, and `test/home-story.test.js` names it. A pub is what the
map has as one, and on a walk of pubs any place for food and drink that it stops at.

**What changes with it.** Tiles that can show their kind become toggle buttons.
Every box of figures has the same hairlines, whether its tiles can be pressed or
not. The one that is pressed has a tint and a line along its foot, and only its
kind is lit. The tree types and ages pull the camera back over the whole forest.
What is pressed on a card that is still coming up is for its own stop: the page
goes there first.
Signs say
what is where. The longhorns are placed where the cow feed (`/api/cows`) last
reported them, or on the engine's own pastures.

**A town's figures.** The filters stop gives the figures of the town that a mouse
points at, for as long as it does, or of the one chosen from the list “Figures
for” over the tiles, by mouse, keyboard or touch. The button goes into a town only
when it was chosen from the list: a mouse on its way to the button has left the
town that it pointed at. A press on the town itself goes into it as well. The
sentence over the list counts what the tiles count. With nothing pressed it goes
on to say how many street and park trees the town has besides, or “street, park
and protected trees” where it has some of those too. With Nature, where they come
after the veteran trees, they are “other trees”. The town's own
page counts all of them as its notable trees, and they are in none of the whole
forest's figures. A town with neither has the plain sentence. The status line says
the same words. They are a little smaller than on the other cards, so that at
360px they never take more than two lines, in fonts 8% wider than ours too.

**The towns' names.** With a mouse, pointing at a town shows its name wherever
the whole forest is in view, on a window of any size: in the opening, with
nature, food and history, with a kind of tree picked, on the filters stop and at
the sign-up. The name stays from nature to food, and goes as the camera
leaves. With nothing to point with the names are up by themselves, so they are only in
the opening, and only where there is room for them: all twelve from a tablet up, and on a phone those that have a clean place beside the land, seven to nine of them.
They may stand beside the headline as well, from the header down to the cue, but never over its words (`roomForNames()`, `story.js`). A town that has no clean place near enough goes without its name (`few`),
except Epping, which has one whatever it takes (`first`, `places-map/src/story/story.js`; owner, 31 Dec 2026: “Epping is missing a label at the start”). Where the camera is near
there are no names, and the map does not answer to pointing.
Names that are up by themselves come out once, as the forest wakes, and stay where they came: they are given their places for the view that the
forest opens with (with nothing to point with, in a stacked opening, that of the still picture), asked of the page again as they are given them (`settled`),
since its words and fonts may have moved the picture's room since the forest was first told of it.

**Leaving for the map.** An ordinary left click on a link to another page starts
a short move in: the cards fade and the page changes after 450ms (600 into a town, below), timed by the
clock so that a stalled forest never holds the reader. Modified or middle
clicks, links with a `target`, reduced motion and the page without 3D navigate
at once. On the way to `/places/` or `/places/<town>/` the camera ends, as the
page changes, on the view that the app's own 3D map begins with, in what the
app's panel leaves clear (`lands()`): 404px on the right from 768px wide, and as
much on the left for the whole forest where what is left between them is at least
0.55 times as wide as the screen is high (`PLACES_MAP_FOREST_SHAPE`, `js/places-map.js`);
below 768px 217px at the foot, or half the height and 96px for a town. The land
is then in the same place on both pages. The engine works that view out for both
of them (`whole`, `places-map/src/map.js`; the look `{ app: slug }`, which sees a town
from as much lower down as the app has it raised), but the
panel's sizes are copied from the app, so a change of those there needs one here
(the story's tests measure them in the app). On the homepage the other towns
still stand round the one that was chosen, and in the app it stands by itself. So
on the way into a town the last of the homepage is the first of the app: after
300ms, as the camera comes to its place, the town's still picture on its flat tone
comes up over the whole forest in 280ms (`--motion-slow`, `.town-alone`), so that the
rest of the forest falls away from the town, and the page changes after 600ms
instead of 450. It lies where the app begins with it (`pictureBox()`), by the
app's own numbers, which `scripts/build-home-story.js` copies from
`js/places-town-still.js` into `assets/home/story/stills.json` (asked for again with
the next town, whichever it is, where it did not come), and in the colours
chosen in the app's Settings. The header fades with the cards. Where the picture is
not here after those 300ms, or 3D view is off in the app, the page changes after
450ms with no picture. That is so for `/places/` too: the app begins there with
its panel and the flat land, not with the forest's picture. For any other page
the camera only starts on its way down. Coming back from the browser's own page
cache restores the page as it was, without the town's picture, and where no page
comes the cards are back after six seconds. A reader who goes from the
3D forest to `/places/` or `/places/<town>/`, by a link or by a tap on the town,
leaves the town's slug (empty for `/places/`) in `sessionStorage` as
`ff-from-forest`, with reduced motion too. It tells the app that this device
draws the forest and had it on the screen, so that the app can begin with its
own 3D map and not with the flat one. Leaving for any other page takes it away.
Next to it `ff-from-forest-still` has the still picture that the app begins the
town with, as JSON: `src`, its address in the app (`data/places-map/still/…`), and
`data`, the file as a `data:` URL. The page has fetched it ahead (`pictureAhead()`);
where it is not there yet, or storage has no room for it, there is no such key.

**The one exception to “marketing never imports app code”** (owner approved):
the homepage may use `/data/places-map/**` (the 3D forest's pictures and land
files, and its still pictures) and `assets/home/forest-3d.js`, a bundle of its
own made from the same source as the app's 3D map. It runs nothing under `/js/`
or `/css/`, though the source of that bundle takes in one of the app's files (“The real buses at Leytonstone station”, below). The 3D files are never asked for with data saving, on a slow connection, with less than 4 GB of memory, without WebGL2 or
on software drawing.
`forest-3d.js` is built, never edited by hand.

**The app's 3D shapes at the stops** (owner, 28 Dec 2026; `places-map/src/story/near.js`). The homepage has what the app
has on a raised town, by rule from the engine's own lists and never by a list of its own: a new shape,
platform, pub or fountain is there once the bundle is built, with nothing done for the homepage.

- Loughton station and Bancroft's School, which stand over the whole forest in the app (`standsOverForest`), are their 3D shapes at every stop, and with all of the forest in view
  the only ones. The school is the widest building there, by the owner's own scale for it, and its picture is 9 KB. With all of the forest in view both are what they are in the app
  from there: the school is its gatehouse, whose ranges round the yard come out as the camera comes in (`detailAt`, `map.js`), and the station stands clear of its line as the app has it. The still picture
  has the same two, so the forest waits for their pictures (19 KB, no longer than 1.5 seconds) before it takes over from that. One that is later than that, or does not come, stands as its painting until its shape is here, and is never away in between. At a stop the school is all there and the station also clears the larger waiting train. A landmark that a card tells of (`told`, from the card's own `data-sight` rows) is its shape at every stop that has it in view, whatever
  its size there (owner, 28 Dec 2026). Its small picture is asked for before all others, before the forest has covered the still picture,
  and on a slow connection too. Until it is there the landmark does not come up, or stays as small as it was, as a painting that then
  changes is worse than a moment's wait. After 4 seconds, or if the picture fails, its painting is made large and stays for that stop. Any other main building is its shape at a stop where it is at least 26px tall (46px on a wide screen) from
  where the camera comes to rest or goes by, and its painting from far off. A landmark that is told of is framed by all of its
  shape's own ground and height.
- A platform stands as its shape where it is at least 15px long (30px). A station has one on both sides of its line, as in the app.
- The station that the train waits at (Leytonstone, Woodford, Loughton) stands there itself, however far off the
  camera is. The homepage's waiting train and its tracks are drawn larger than the app's, so the building stands as much further
  off, on its own side of the line, and never over the train (`wider`, `places-map/src/beside.js`). It may stand up to a third
  behind a main building.
- Some of the town's other pubs, churches and stations stand there too, as large as in the app: the largest and nearest to the
  middle of what is clear of the card, at least 20px tall (34px), no more than 5 (8) and 150 KB (300 KB) of pictures a stop with the
  station. Fountains cost nothing. None stands before the train, the real buses' streets, a way that is drawn on the ground, a main
  building or a landmark that is told of. They have no names or signs. A station where the train does not wait keeps to the app's
  rule and is left out while its line is drawn over its place.
- A shape's angle is its own, as in the app.
- **Half-size pictures.** The shapes' and platforms' pictures are the homepage's own copies, half as tall and wide as the app's, in
  `assets/home/shapes/`: `python3 scripts/build_home_shapes.py` makes them from `data/places-map/shaped` and `platforms`. Run it after
  any of those is added, changed or removed: `test/image-budget.test.js` fails when a copy is missing, left over, or made from an older
  picture. A landmark that fills the screen has the app's full one. All of a visit's shapes, platforms and
  other buildings come to about 470 KB on a phone and 630 KB on a wide screen (limits: 700 KB and 1.2 MB).
- The pictures of a stop come as the page sets off for it or while the one before is read, and those of stops long gone are given back:
  by `near.js` alone, which the map hands the ones it is done with, so that a stop come back to has its shapes at once.
  What stands there is chosen for the room that the stop's own card leaves.
  What comes next is the page's own order: the next card, or on the journey the next station (`next` of `api.look`), never a list here.
  A painting turns into its shape only while the camera flies, or where it is off the screen or tiny. One that comes
  too late, or not at all, stays as it is for that stop. A pub or church may still come up in the first 2.5 seconds. With no movement wanted
  they are there as soon as their pictures are. But for a landmark that a card tells of, nothing of this is asked for with data saving or on a slow connection.

**Made-up trains** (owner, 28 Dec 2026). Every train on the homepage's railway is a made-up one, at every
stop: a real one could run into the one that the story follows. The page asks TfL for no train to put
on the map. The others keep clear of the followed one (`leader` in `places-map/src/story/story.js`):
one ahead of it that goes its way turns back, on either branch of the Central line where both run on the
same tracks, and none comes to stand with it at a station. From the first stop that the followed train is at to the last
(owner, 30 Dec 2026: “Too many trains at Loughton. We don't need any in the sidings, just a single train that you're on.”) it
is the only train in the picture, the Overground's line included (no train stands in the yards, here or in the app). A train that is out of the picture is put away, one that is in it drives on out of it without a stop (from
over the whole forest, where it is only a mark on the land, it fades), and they
come back where nobody sees them come, or from over the whole forest by fading in. With no movement wanted they are gone at once.

**The train goes cleanly through** (owner, 30 Dec 2026: “The train bursts through the tunnel slightly as it goes through.”,
“The train's getting cut off by the tunnel.”). The homepage draws its train large, so it has no level road bridge
(`LEVEL_BRIDGES`, `story/story.js`): there the road is the painted one and the train goes over it. Before Leytonstone the
Overground's arches are open over the Central line (`spec-data-rendering.md`), and the followed train stops a little past the
station's own place, clear of them.

**The real buses at Leytonstone station** (owner, 28 Dec 2026). `api.station({ onBoard, good })`
(`places-map/src/story/station.js`) gives `start()` and `stop()`. While it is started it asks TfL
for the arrivals at the Underground station, at the station's own bus stops and at one stop 700 m to
1.2 km down each way out, which lists a bus until it is there, puts those buses on the map, and gives the page the next departures for its board.
Its routes are all day routes that call at the station, both ways, on the land about 2 km round it:
`places-map/data/station-buses.json`, written by `node scripts/build-places-buses.js --station`. The
homepage's bundle has that file in place of the app's `bus-routes.json`.

- One small request for each stop, 17 in all and about 11 KB together by day, and all of them once more 30 seconds later
  for a reader who is still there. Whole lines would be 33 KB early on a bank holiday, and more by day.
- Only real ones: with no answer, an answer over two minutes old or no service there is no bus and
  the board is told so (`onBoard(null)`). Nothing is asked with data saving, a slow connection, a
  hidden page or reduced motion, and in an automated browser only where a test sets `__ffLiveBusesOn`.
- TfL gives times, not places, so each bus is as far before its stop as it goes in that time. One
  that has called there drives on; one that has not set out is not drawn; and one that would stand in
  another waits a little behind it.
- Where a street runs along the railway, which is drawn wider than life, a bus keeps beside the tracks.
- One that is past the station is never drawn before it, however slow TfL reckons its way.
- The camera has the land about 900 m round the station in view, and the buses come up one after
  the other once it is nearly there.
- For a reader who has stopped the movement they are there at once at full size and stand still, go
  on from there with Play, and go at once when the answer is over two minutes old.
- Beside the waiting train they keep clear of it, its platforms and the ground that it hides.
- They are 1.8 times as large as beside other trains, so that they read as London buses on a phone.
- The waiting train is the story's own, so the page must not call that one real.

**A head start for the app.** Once the 3D is up and the reader has gone past the
opening, `story.js` fetches the app's own 3D engine for the browser's cache, so
that a reader who goes into a town does not wait for it there. It reads the
release in `/js/app-cache-version.js` and fetches `/js/places-map-3d.js?v=<release>`,
the address that the app asks for (about 390 KB compressed). It does so once,
when the page is idle, with low priority, and not with data saving or on a
connection that the browser calls slower than 4g. If it fails nothing is said,
and the app fetches the engine itself. The still picture that the app begins a
town with (40 to 60 KB, for this width and colour scheme) is fetched in the same
way for the towns that the card on the screen links to, and for one that is pointed
at, chosen from the list or pressed, each once and with the same limits. Neither script runs on the homepage, and
`test/home-boundaries.test.js` allows these two in `story.js`, by name, and no
others.

### Accessibility and motion in the story

Headings run h1, then an h2 per stop. Controls are at least 44px. A polite live
line speaks only after the reader presses something, and once each to say that the page
moves on by itself, to put the question where the reader is, and to tell where they are, with a press or
without: “You are on the map.” as their mark comes, or how far they are from the forest (“You’re about 12 miles
from the forest”); nothing else that goes by itself is announced. A walk that the reader goes to is announced by its name. The
tabs of a shared card, and the stations of the train's line, are buttons with `aria-pressed` in a named group. The stops that are not on, and the lists of the walks
that are not, are only out of sight: a screen reader reads all of them, as
on the plain page, and keyboard focus that moves into one of them turns the card
to it. A card that has been read is shown again while the keyboard is in it.
With reduced motion the camera jumps between stops, each stop is at its end at
once, the journey does not go on by itself (the tabs, tiles and badges still work), the
coin does not fly and nothing pulses or slides.

**On paper** every stop is printed whole, one under another and in the light
colours, wherever the reader is and whatever has played: the tagged tree's whole
number too, and the words that a phone has no room for, as a sheet of A4 is as
narrow as one held sideways. There is neither the forest, nor a mark of where it
was, nor the tabs and round buttons.

**Motion** elsewhere stays subtle. Below the story, the cards fade up about 16px as they scroll into view, the second of a row 90ms
after the first; `assets/home/home.js` adds the hidden state
only when IntersectionObserver exists, so without JavaScript everything is
simply shown. Buttons nudge up on hover (pointer devices
only) and press down on click. `prefers-reduced-motion: reduce` turns all of it off.

**Where the reader is** (owner, 26 Dec 2026). The forest can show the reader, with the
app's own blue “You” (`places-map/src/you.js`). The answer is the app's, under its key
(`ff-location-v1`, and the older `ff-track-v1` = `1` read as a yes), and its rules are kept (spec.md “Permissions and Consent”), so
nobody is asked twice; no script of the app's is loaded for it.

| Answer so far | What the homepage does |
| --- | --- |
| None | A small card at the opening's foot, where the cookie banner is, once that has been answered and the forest is up: “Show where you are on the map?”, “Your position stays on this device.”, **Not now** and **Show me**. The browser's own question follows only the press on **Show me**. A reader who sets off without an answer is asked no more on that visit, and again on the next |
| `granted`, or the browser's permission already granted with no answer here | With no card, the position is asked for while the forest is still loading, and used as soon as that is up. Where the browser would still ask the reader itself (or does not say), only once the forest is up |
| `declined`, or blocked in the browser | Nothing |

The card makes room as the cookie banner does (`--consent-space`), so it covers neither
the cue nor Play, and where a low screen has not the room for all of them it is not shown. It is then
put up again only once the screen has another size, as when a phone is turned, or on the next visit. It is
only in the opening, and never with no 3D (so not with data saving) or no location in the browser.
“You” falls onto the map (owner, 27 Dec 2026; `places-map/src/story/drop.js`, which the app's own map has
none of), by itself, with no scroll or press, and wakes the forest as it lands (above). Where the forest has not waited for it, it waits until that has woken up. Its place has to be in the part of the screen that is clear and the camera at
rest, at whichever stop that is, but no longer than 1.2 seconds for a camera that only creeps or a place up to 40 pixels outside of what is clear. It plays once per opening of the page. A soft shadow gathers on the ground for
0.3 seconds, the bubble falls onto it from above the top of the screen in 0.6, larger than it is and speeding up, and the
landing is over 1.2 seconds later: the bubble is squashed and springs back with its point on the spot, the dot
comes out, three blue rings run out over the land, some leaves fly up, and the trees and buildings near it are
pushed and spring back. How large it is at the landing and how far the rings run go by the screen's shorter side. It passes
behind the page's words and the towns' names. The word “You” is on the bubble from the start of its fall, and fades
0.5 seconds after the landing, over 0.6: the bubble goes, and with it the stem that holds it up over whatever stands in front,
so that only the blue dot is left. With reduced motion, or with the movement stopped, it is simply there, word and all.
On the land “You” stands wherever the camera goes. During the search at Loughton the story has its own
“You” at the station, and the reader's makes way for it: there is only ever one. That one drops in too, once, in under 0.7 seconds and with one ring,
while the search is being typed, and is simply there once the way is being drawn. Further
off than the engine puts “You” beside the land (`far` in `places-map/src/story/story.js`), and
still in the opening, a line at its foot says “You’re about 12 miles from the forest” for 6
seconds: to the mile under 20, then to 5, 10 and 100, and “less than a mile” under one. A refusal
is kept as `declined`, and ends it. A position that fails or is slow is asked for again, three times in all (with 10, 20 and 30 seconds to come in),
and one rougher than 5 km once more; one that the browser has known for up to 10 minutes will do. Nothing is shown or said of any of that.
One place is enough for a visit. It stays in the page's memory, and is in no
request, address, storage or analytics.

**The opening** is set as the approved prototype has it. The header (the brand
mark and name, and “The Ledger” → `/reports/`) lies over the top of the story,
each link at least 44px high. On wide screens the words are at the left, the
forest has the rest, and “Scroll to explore” looks like plain bold text at the foot. On
a phone the headline is all that is seen of the words, and the forest begins
right under it and goes down to the cue, which is a pill there.

### The rest of the page, in order

The page goes on below the story as if by the same hand: its cards (`.rest-card`) have the
story's paper, corners, type, left edge and width, a picture stands on each card's edge, and
the forest fades into the plain ground under them. They come two by two on a wide screen
and one under another below 900px.

1. **The Epping Forest Ledger**: one line on what it holds, the newest edition's date and
   three of its items, a button to that edition and “All editions” → `/reports/`. The
   items are read from the newest report listed at `/reports/`: its first local find, visit
   update and event, and then second ones, so that a week without one of the three still
   has three items. Each shows its category, title, date or status and place, and the whole
   cell is the link. The preview ships `hidden` and is shown only once a real edition has
   been read, so that without JavaScript, or when the edition cannot load, the card is
   its line and its links, and the button leads to the index.
2. **Works without a signal**: the three offline steps in a line each (open it once, let
   the map download, walk out of range), and that fresh cattle locations need a
   connection and offline positions may be out of date.
3. **Good to know**: the questions, as closed `<details>` rows with a hairline between, with
   `FAQPage` JSON-LD in the same words (§6.3). They cover signal, cost and account, the tree tags,
   tree data, how a tree's age is estimated, corrections, cattle positions and coverage.
   The tree-data answer credits the City of London, acknowledges possible
   inaccuracies, and explains that we are working to understand and improve the
   data and report findings back to the City of London. It also states that Epping Forest
   Finds is not associated with the City of London and that the City of London has not
   confirmed it will update its own data from our updates. No battery-use question.
   Each question has its own stable fragment: `#faq-offline`, `#faq-free`, `#faq-tags`,
   `#faq-tree-data`, `#faq-tree-age`, `#faq-correct`, `#faq-cattle` and `#faq-coverage`. A link
   to one opens it, with room above it and a tint, and without JavaScript too in browsers
   that know `::details-content`; in others the row is tinted and stays closed.
4. **Find your way**: links to the twelve towns' pages, to `/places/`, and to every
   `/nearby/<slug>/` page in the map's six filter groups, without counts: Cows are with Nature,
   and Events, which the map has as a group of its own, with Locations. A category that
   has nothing in it is `hidden`, which `scripts/sync-homepage-counts.js` sets. Every link is
   44px high below 900px.
5. **Footer** — "Created and curated by AI with oversight from Simon McManus"
   (linking to `simonmcmanus.com`), an "AI can make mistakes, please report
   them here" GitHub issues link, and links to `/contribute` and `/terms.html`. The homepage
   footer also links to [How Epping Forest Finds was built](https://simonmcmanus.com/posts/building-epping-forest-finds/), Simon's personal engineering case study, beside the other footer links. No separate
   dataset-attribution paragraph; source explanations remain in the FAQ. The
   reports index (`scripts/generate-reports-index.js`) uses the same credit copy. Its closing note reads “The map is free for everyone. Want the weekly Ledger by email? Tick the box when you sign up below.” above a “Get updates →” link to `/#signup`.

### 5.1 Page weight and assets

The homepage's favicon (`assets/home/favicon.png`, oak on a rounded gold tile)
and Apple touch icon (`assets/home/apple-touch-icon.png`, oak-on-gold) are copies of the app's icons,
written by `scripts/generate-app-icon.py`, and `apple-mobile-web-app-title`
names a saved homepage "Epping Forest Finds".

The email, Ledger, FAQ and offline illustrations use transparent PNGs
with gentle shading and forest-green contours. “Good to know” uses a question-mark
speech bubble (`faq.png`); “Works without a signal” uses a phone showing a
saved map (`offline.png`). They and the newspaper (`ledger.png`) stand on the edge of their cards. Their masters and prompts live in
`assets/home/icon-sources/`. The reports index reuses the Ledger PNG.

The `/contribute` explainer's two-people, register, reviewed place, tag number and
standing-by-a-tree card icons use the same illustrated style. Each is a
192px transparent PNG rendered by `node scripts/render-home-icons.js` from an
SVG master in `assets/home/icon-sources/` (then shrunk to its display size by
`scripts/optimise_images.py`); the tag-number card reuses
`tree-tag.png`. They sit in the existing 48px tiles with the `.icon-art` class giving the artwork less padding,
and carry empty alt text because the card heading already names them.
The seven rank tiles on `/contribute` (Seedling 0, Sapling 25, Woodward 60, Warden 120,
Verderer 250, Conservator 500, Master of the Forest 1000 coins) show the level coins
as the app does, but from the page's own copies, `assets/home/coins/<id>.webp` (176px
transparent lossless WebP files resized from the app's level coin art, shown at 88px
with a gold glow on a faint gold-tinted card; the page never loads `data/icons/`). Their
names and thresholds
must match `COMMUNITY_RANKS`. They stay `.info-card`s, so the page keeps exactly 12.
`coins/coin-simple.png` (96px, from the app's front coin) sits as a decorative 22px icon
before each value in the points list.

The `/contribute` closing "Ready to help?" panel is the only `.cta-panel` with decorative art: it adds `.cta-panel-art`, which scopes the coin picture and the badge (a decorative `aria-hidden` span with a CSS background image, shown from 760px, so no hidden lazy `<img>` exists on mobile), and below 760px pads the heading so the coin never overlaps text (checked at 320px, 200% text).

The `/contribute` hero carries a `.coin-fan` of the seven rank coins (empty alt,
slightly overlapping, wrapping and shrinking on phones with no horizontal overflow; the overlap is the same before and after the script turns them into buttons).

**Level coins** (`assets/home/coin-levels.js`, loaded by `/contribute` only). Without
JavaScript the fan and rank coins are plain pictures and the targets are card text. With it,
each of the 14 coins (fan and cards) becomes a button named "<level>, <n> coins" that
shimmers; the fan is a group named "Level coins". Tapping, clicking or keyboard-activating a
coin shows, in a polite live line under the fan, the level name, its target, how far that is
above the previous level ("Everyone starts here" for Seedling) and a one-line flavour; the
level's card is outlined and shows the same step under its target, without moving anything or
covering it (from 760px to 899px, where the step wraps, the cards hold room for two lines). Before a tap the
line reads "Seven coins, seven levels.", and its room is held from first paint wherever
scripts run. The page knows no score, so there is no progress or "to go" text. Names and
targets are read from the cards.

Each level answers with its own moment: Seedling sprouts a stem, Sapling sways in a gust and
sheds leaves, Woodward spreads growth rings, Warden brings dusk, a lantern glow and
fireflies, Verderer slams down like a court seal and shakes the page, Conservator turns among
butterflies, and Master of the Forest takes centre stage while a forest grows. Effects take
no taps, remove themselves, use no random numbers and never stack: a new tap is told at once
but plays no effect for 0.9s (3.4s after the finale), then replaces the previous one. With
reduced motion there is no shimmer or effect; the information still shows.

Below
Coins and ranks, a Badges section (`#badges-heading`) says badges are earned on the
device for milestones and award no coins, then lists the ten badges (First check, Ten
checks, Fifty checks, Second opinion, Tree finder, Place spotter, Week streak, Loughton
plaque hunter, Epping plaque hunter, Plaque completist) as `.badge-card`s (not
`.info-card`): an 80px lazy-loaded image with empty alt, the name and a one-line how-earned.
The grid is 2 columns on phones, 4 from 640px and 5 from 1000px. Badge PNGs are
160px copies in `assets/home/badges/<id>.png`. The closing call-to-action panel is flanked
by a coin and (from 760px) a badge. No animation is added.

**What the story costs** (compressed, as a host sends it): the first paint needs
the still picture (about 85 KB), the fonts and the styles. Until the 3D shows it is
2.7 MB on a phone and 3.0 MB on a wide screen, of which `forest-3d.js` is 380 KB,
the painted ground 340 or 600 KB and the twenty-six buildings 1.2 MB. The lists of
the later stops (26 KB) and the tagged oak (189 KB) come after. Every
picture below the opening is `loading="lazy"`, and the walk badge sheet is a
background fetched for its stop.

- Homepage CSS, JavaScript and images live together in `assets/home/`.
  `index.html` references only that directory for local runtime assets, apart from
  the still pictures and 3D files of the approved exception above. Brand
  and map icons are independent copies, so the homepage does not import app
  code; when the illustrated icon style changes, review and update these
  copies in the same change, preserving transparent backgrounds and readable
  small-size silhouettes.
- **The homepage with no signal.** After one visit `/` opens offline. The
  root-scoped service worker (`sw.js`) keeps the homepage's own files (`/`,
  `/assets/home/**` and `/cookie-consent.js`) in a cache of their own,
  `forest-finds-home`, never the app's, and serves them cache first (network
  first locally and on deploy previews). Opening the homepage asks behind for
  every saved file again, and the new set is kept aside and taken up whole the
  next time the homepage is opened: where any one file fails to come, the saved
  homepage stays as it was, so a page never pairs one release's HTML with
  another's scripts. A file that the site no longer has is dropped with the set
  (never one of the shell's). A file asked for by another page is refreshed by
  itself. A marketing release therefore needs no app cache bump: a returning
  visitor sees it from their second load after it. Only a real file is kept,
  never an error, a redirect or a sign-in page.
  - As a worker installs it saves the homepage's shell (`HOME_SHELL`); a file
    that does not come does not fail the app's install.
  - `assets/home/home.js` registers the worker once the page has loaded and is
    idle, not while saving data or on a connection slower than 4G. When it is
    ready, and again as the reader leaves, it names what the visit has loaded and
    every picture on the page, and those are saved (`FILL_HOME`). Where the device
    draws the 3D forest, `forest-3d.js`, the story's lists, the painted ground and
    the towns' files are saved too (`HOME_FOREST`). The buildings of a later stop
    are saved when first seen, so one never reached is missing with no signal.
  - The pictures under `/data/places-map/` go in the data cache, where the app
    finds them. Someone who has only been to the homepage is not sent the app's
    map data by a later release.
  - The worker installs only where `/app.html` answers as itself, so while the
    alpha gate is on a visitor without access has nothing saved, and only
    `app.html` is asked for.
- Dataset counts remain a read-only checked dependency. Data changes that alter
  counts require a coordinated marketing update, not imports of app code.

- The homepage must **not** load `css/base.css` or any other app stylesheet.
  It gets its own small stylesheet that redeclares only the brand tokens it
  needs (`terms.html` sets this precedent).
- It must **not** load any `js/*.js` from the app.
- It must **not** link `manifest.webmanifest`. If it did, visitors would
  install the *marketing page* as a PWA instead of the app. The manifest stays
  on `app.html` only.
- It registers the service worker only for the above, after the page has loaded.
- The hero is text over the still forest picture, which is the largest paint and
  is fetched with high priority. A quiet ground behind the headline keeps its
  contrast independent of the picture. No photograph or 3D file is needed first.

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
the FAQ and story stops cover these because they are the honest answers.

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
  `operatingSystem`, `offers` priced 0 GBP. Its `url` is the homepage, not the gated app.
- `FAQPage` — the §5 FAQ entries. This is the cheapest available route to a
  rich result on the long-tail queries above.

Publisher/author is **Simon McManus**, contact `mcmanus.simon@gmail.com`.

### 6.4 Internal linking

The homepage and the weekly ledger currently do not link to each other. They
should: the homepage surfaces the latest edition (§5), and every
generated report links back to the homepage. This is what lifts both.

The homepage's “Find your way” card (§5) links to the twelve `/places/<slug>/` pages, to `/places/` and to every
`/nearby/<slug>/` page, so that they have an inbound link from the site's strongest page. It uses
`assets/home/home.css` only: no app CSS, script or icon. Test: `test/home-town-links.test.js`, which makes the pages and looks for a link to each.

### 6.5 Sitemap and robots

`scripts/generate-sitemap.js` changes:

- `/` stays priority 1.0 — now with content actually behind it.
- The app's five screen paths (`/nearby`, `/nearby/search`, `/nearby/filter`, `/settings`,
  `/feedback`) are **not** listed, and are added to `DISALLOWED_PATHS` for the
  duration of the alpha. A gated path that serves crawlers a landing page or a
  403 is a soft-404 signal with no upside. `/app` itself is a bare redirect
  with no content, so it needs no entry either way.
- `/reports/` and `/terms.html` are unchanged.
- The private tool pages (`admin.html`, `nuke.html`, `dev/palette-lab.html`) carry `<meta name="robots" content="noindex">`.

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
  below), Open Graph `title`/`description`/`url` (app.html's own `og:image`,
  the card of section 10, is left as-is), and an inserted `CollectionPage`/`ItemList` JSON-LD block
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
  for a visitor who has already answered the cookie question. A first
  visit gets the same non-blocking card for whichever of location and cookies
  is still unanswered; boot does not wait for an answer. The list is trees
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
`slug`, `id` and `name` per plaque, one plaque per line. The page details (`blue`, `subject`,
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
  same as `/nearby/<slug>/`, so a first-time visit is a landing-page arrival,
  not a first run: any unanswered location or cookie question is asked in the
  non-blocking card, answering it does not mark onboarding as seen, and boot
  reaches the selection step above without waiting for an answer.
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

**Walk pages (`/walks/<id>/`): none.** Walks are a beta feature (owner decision: all walks behind the beta flag, none in search). One exception, which the owner asked for on 25 December 2026: the walks stop of the homepage's story (§5) shows five walks, marked “Beta”, each with its name, length and stops, a line about each stop and its way on the 3D map, and asks the reader to join the beta to walk it. It links to no walk, and what follows still holds everywhere else. The build writes no walk page (`removeStaleWalkPages` in `scripts/generate-find-pages.js` deletes any an earlier build left), no walk is in the sitemap, no generated public page links to `/walks`, and nothing more of a walk (its facts, sources and check-ins) is readable without the beta. `netlify.toml` rewrites `/walks/:id` to the app shell, where the beta guard sends a non-beta visitor to Nearby; robots.txt Disallows `/walks/` and `X-Robots-Tag: noindex` covers `/walks/*`. Tests: `test/walk-pages.test.js`, `test/netlify-toml-walks.test.js`, `test/e2e/80-walks-beta.spec.js`.

**Town Nearby page (`/places/<slug>/nearby/`).** A generated page per town (`generateTownNearbyPages`, `scripts/generate-find-pages.js`), the same renderer family as the category pages: h1 "Places in <Town>", of which only the town's name is seen, in the town's own header (its icon, tagline and the back pill to the whole forest) as the live tab has it, the tab strip with Nearby current, up to 60 places nearest the centre first (no addresses), with a line after the last of them that says how many there are in all, a unique title and description, a self canonical, CollectionPage JSON-LD, and an entry in the sitemap. The `netlify.toml` rewrite to `/app.html` is only the fallback when no file exists. Section headings on town pages are h2 (h1 then h2). The beta walks list (`/walks`) and the town walks tab (`/places/*/walks/`) stay in robots.txt Disallow and carry `X-Robots-Tag: noindex` (`netlify.toml`); a walk's own URL (`/walks/<id>`) is the same: app shell, Disallowed and noindex.

Every v1 town in `data/towns.json` has public address kinds, all of them the **app page itself** (the real
`app.html`, like `/nearby/<slug>/` and `/find/<slug>/`): the hub `/places/<slug>/`, a category page
`/places/<slug>/<category>/` and the Nearby page `/places/<slug>/nearby/`, plus the forest-wide `/places/`. Walks are a beta: no static `/places/<slug>/walks/` page is generated (`removeStaleTownWalksPages` deletes any left by an earlier build), the route is answered by the app, stays in robots.txt Disallow and carries `X-Robots-Tag: noindex`, and is not in the sitemap. There is no standalone town page, stylesheet or
generator any more. `scripts/generate-find-pages.js` (run in `npm run build` before `generate-sitemap.js`; the output is
gitignored and the e2e `global-setup.js` generates it once) writes each one with the town's content as static markup in
the inspector for search engines and the moment before boot, and the live app takes over at boot (the town panel, which
reads the town from the path). The hub's static markup is the live About tab, built by the same `townAboutMarkup` (`js/towns.js`): the shared tab strip (Places current, Nearby; the beta's Walks tab and walk count are live-only), "About <Town>", the sourced story, the facts line (the town's count per category) the neighbouring places, an "Explore the forest" link to `/places/` and, last of all, the story's sources. The header matches the live town sheet too (the town's icon, its name and the tagline; no Explore button there, no "Places in <Town>" category list), so the handoff to the booted app changes nothing on screen (`test/e2e/64-town-category-pages.spec.js`). The category pages, transport lists and other towns are reached from Nearby, the sitemap and `/places/`, not from the hub. Every link stays inside the app. The pages are public and indexable
(`alpha-gate.js` guards exact app paths only) with a unique title of at most 60 characters ("<Town>: places and history | Epping Forest Finds"; a category page title reads "15 history sites in Epping | Epping Forest Finds"), exactly one `<h1>` (the panel title `#inspectorTitle`, which the live app keeps), a description built from the page's own counts (a town with many categories names the first few and "more", so Buckhurst Hill and Leytonstone read differently from every other page; the generic wording is only a last resort), a
canonical, Open Graph tags (`og:image` is the shared 1200x630 card of section 10) and a `WebPage` JSON-LD block with every `<` escaped. The reusable build libraries stay (`scripts/lib/town-categories.js`, `town-map.js`,
`town-transport.js`, `category-slug.js`).

Tests: `test/town-category-pages.test.js` (the category pages: which pairs exist, who is listed, order and distance
from the centre, addresses, counts equal to the town page's facts line, the way back, unique head tags, the sitemap, the
shared `js/towns.js` in a browser context), `test/e2e/64-town-category-pages.spec.js` (the live list equals the
static one, breadcrumb, sub-filter chip, empty state) and `test/town-hub-pages.test.js` (the hub is the app page, head tags, in-app links, the sitemap list) and the `snapshot: town-hub-loughton`
Playwright test in `test/e2e/31-public-snapshots.spec.js` (the booted town hub, Loughton).

## 7. The longhorn photograph

The supplied photograph of GPS-collared English Longhorns is shown in the
longhorns stop and separately cropped as the social card. The collar is the
detail that makes the live-cattle feature possible and tells the product's best
story without a caption.

Requirements:

- Readable at 320px wide (16:9 crop, without the 3D) and as the banner of the card on a wide screen (5:2, or 3:1 under 800 pixels high), with all of the face and the collar in it.
- Served as responsive WebP (480 to 1600px, `srcset`/`sizes`) with the JPEG
  fallback, loaded lazily: it is well below the first screen.
- Part of the static page, not added by JavaScript.
- A 1200×630 crop of the same image serves as the social card (section 10), so
  the composition needs to survive that aspect ratio with copy beside it.
- Meaningful `alt` text describing the animal, not the file.

The 1600×1200 JPEG and 1200×630 social JPEG live in `assets/home/`. The hero's
own picture is the forest still (§5).

## 8. The call to action

The map is open to everyone. The hero has no button at all (owner's decision,
25 Dec 2026): the Ledger is in the header, and the sign-up at the end of the
story (`#signup`). Every later stop has a button into the map, and the
story ends with “No need to wait for the map”, “It’s free, and open to everyone
today.” and “Open the map” → `/nearby`, and under that a small link for whoever
has seen a mistake, “Notice something wrong with the map?” → `/feedback`.

No marketing page describes the app as invite-only, on trial or closed. The
waiting list is for the beta of what is coming (walks, coins for verifying trees),
not for the map.

**Sign-up copy.** The heading is “Join the beta waiting list”. Two points under it say
what the beta has: how many walks there are to explore, and coins for verifying trees. The form follows
with no introduction, and its button is “Join the waiting list”. A box that is not ticked,
“I’d also like to receive weekly ledger updates about the forest”, adds the Ledger list (section 9); nothing
else on the page says that signing up brings the Ledger. The confirmation heading is “You’re signed up”; with
the box ticked it says “You’re on the list, and you’ll get the weekly Epping Forest Ledger too.”; otherwise it
says “You’re on the list. We’ll be in touch soon.”
On the dark green card the box is a row of its own under the consent line, 44px high over the
whole width, and the tick is in the card's gold. The example's link has 44px to press as well.

**Cookie banner on the homepage.** Its text says “To see how people use this website. If you accept, the map will still ask you separately.” The app asks one combined usage-analytics question (`terms.html` §8): a homepage Decline carries over (`js/tracker.js` honours it, so the app's analytics stay off), but a homepage Accept covers the website only and the map asks its own question. On phones (max-width 480px) the banner is compact (no logo,
side-by-side buttons at least 44px tall and 12px apart, `role="region"` with focus handled as in §12) so the hero's headline and the forest stay visible above it on first load.

## 9. Mailing list

### 9.1 Provider

**Brevo**, called server-side from a Netlify function (create-contact endpoint
`POST /v3/contacts`, single opt-in). Brevo is a French company. Its data-residency
position is **to verify** before the privacy wording relies on it. It provides the compliant unsubscribe that is the
actual requirement. There are two lists: the **beta waiting list**, which
every sign-up joins, and the **Ledger list**, joined only by ticking the box. The Ledger is sent to the
Ledger list by `.github/workflows/ledger-email.yml` (see `spec-weekly-report.md`,
"Ledger email").

Configuration: `BREVO_API_KEY` (secret), `BREVO_BETA_LIST_ID` (beta waiting list), `BREVO_LIST_ID` (Ledger list).
Brevo needs the contact attributes `BETA_CONSENT_WORDING`, `BETA_CONSENT_AT`, `CONSENT_WORDING` and `CONSENT_AT`.

The API key lives in a Netlify environment variable and is documented in
`.env.example` alongside the existing `ADMIN_PASSWORD`. **It is never exposed
to the client** — the browser posts to our own endpoint, which calls the
provider. The form never posts directly to a third-party endpoint.

### 9.2 Endpoint

`POST /api/subscribe` → `netlify/functions/subscribe.js`, routed in
`netlify.toml` alongside the existing `/api/*` redirects.

Accepts an email address, a consent flag and an optional `ledger` flag (JSON `true`; a posted form sends `yes` or
`on`), false by default. Returns a neutral success response
whether or not the address was already subscribed — an endpoint that reveals
which addresses are on the list is an enumeration oracle.

### 9.3 Consent and compliance

- **Also joined from the beta invite page** (`spec-community.md` "Beta page"): a ticked box there adds the verified
  sign-in address to the beta waiting list, through the same code and consent record (`lib/mailing-lists.js`). It is the
  one way onto a list without the homepage form.

- The dedicated email signup uses an explicit **“Join the waiting list”** button for the beta waiting list. The
  nearby consent statement explains the sender and mailing scope, and is associated with the button via
  aria-describedby. Only submitting the form sends the affirmative consent flag to the endpoint.
- The Ledger list is a separate choice: a checkbox labelled “I’d also like to receive weekly ledger updates about the forest”, unchecked by
  default. It is a single row under the email field, the button and the consent line, with no help text: the label is
  the whole ask. Directly under the label, a “See an example Ledger” link opens the newest edition in the same tab
  (the editions index `/reports/` without JavaScript or if the index cannot be loaded). The Ledger consent wording is recorded only for a ticked sign-up.
- Single opt-in. A visitor who submits the form is added straight away; no confirmation email is sent. The endpoint
  makes one Brevo create-contact call with `listIds` (the beta list, plus the Ledger list when ticked), each list's
  consent attributes and `updateEnabled: false`, so the create call never overwrites an existing contact's consent
  record. A created contact (Brevo 201) gets 200 `{ok: true}`. An existing contact (Brevo 400 with code
  `duplicate_parameter`) may not be on our lists, so the endpoint then adds it to each wanted list in turn, beta first
  (`POST /v3/contacts/lists/{listId}/contacts/add`, the address only). Success, or a 400 (Brevo's answer when the
  contact is already on the list), gets the same neutral 200, so the response does not reveal whether the address is
  already listed; any other status or a network failure gets the "temporarily unavailable" 502. When an add succeeds,
  the endpoint records that list's consent wording and time on the contact (`PUT /v3/contacts/{email}`, those two
  attributes only, given up after 3 seconds); if only that call fails or times out the person is on the list, so the
  answer is still the neutral 200 and only the failure is logged (the status, or a fixed message). When the add answers
  400 the stored consent attributes are left as they are. The beta list records `BETA_CONSENT_WORDING` /
  `BETA_CONSENT_AT` and the Ledger list `CONSENT_WORDING` / `CONSENT_AT`, so one never replaces the other.
  Unsubscribe state is never changed. **UNVERIFIED:** Brevo's real response for an existing contact, and its behaviour
  with `updateEnabled: false`, are not confirmed; the mapping must be checked against a live account.
- While sending, the form stays visible with a disabled submit button and busy
  state; repeated submissions are ignored. Errors preserve the address and restore
  the button so the visitor can retry. An address that Brevo itself
  refuses (a 400 `invalid_parameter` answer, for example one that passes the loose local
  check but is not a deliverable address) gets a 400 reading "We could not add
  that address. Please check it and try again."; a refusal for any other reason
  (a rate limit, a service fault) gets the "temporarily unavailable" message
  as a 502. A missing or invalid server configuration (key or list id) is our
  fault rather than an upstream one, so it gets the same message as a 500.
- A browser that posts the form itself (JavaScript off, or not yet run) sends
  `application/x-www-form-urlencoded`; the button's `name="consent" value="yes"`
  carries the consent and every check above applies. The answer is a small
  `noindex` HTML page with the same status code: **“You’re signed up”** and the
  confirmation text for the choice made, or “Join the beta waiting list” with the same error message, each with a
  “Back to the homepage” link (to `/#signup` after an error). The address is not
  repeated. JSON requests are answered with JSON; base64-encoded bodies are decoded.
- On success with JavaScript, the entire signup heading and form are hidden and replaced by
  a dedicated panel: an envelope illustration, the heading **“You’re signed
  up”**, and the confirmation text for the choice made (section 8). There are no further steps and no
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
- Consent wording in the form and server-side record must match exactly.
  Beta waiting list: “We’ll email you about the beta. Unsubscribe from any email.”
  Ledger list: “I’d also like to receive weekly ledger updates about the forest. We’ll email you about the beta. Unsubscribe from any email.” (the box’s label, then the
  consent line, as the form shows them).
  Nothing else is sent to either list without fresh consent.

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
- Per-IP rate limiting in the function: 20 sign-ups per network in a clock hour. Only a request that would reach
  Brevo counts (not a validation failure or a honeypot submission). Over it the answer is `429` "Too many tries. Try
  again in an hour.", as JSON to the script and as the readable page to a posted form. The check has two seconds. If it
  is still running then and one of the network's slots has already come back taken (a burst trying one after another),
  the answer is the same `429`, even if a slot may still have been free, and that try takes no further slot. Otherwise
  it fails open: with no client address, or a store that cannot be opened, listed or written or does not answer within
  the two seconds, the sign-up goes through. The cap holds for requests sent together: each sign-up takes one of the network's 20 create-only keys for
  the hour (`ips/subscribe-try-…`, named with an HMAC of the address, the hour and the day, holding only the time) in
  the community store, which is branch-scoped so deploy previews never share production's. The daily counter tidy-up
  deletes them once their day is before yesterday (UTC), so within about two days.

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

The same card, with its width, height, alt and `twitter:image` fields, is the share image of the app page and every page
templated from it (place, town, plaque and Nearby pages), the Ledger index and editions, the terms and contribute pages.
The square app icon is not a share image; it remains the Ledger's JSON-LD publisher logo.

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
| `--tree-deep` | `#1d4a2f` | Emphasised figures, the Beta label |
| `--bark` | `#9c6b34` | Offline-step accent |

The story's own colours are the `--story-*` tokens (cards, cells, sky, rail,
plaque) and the `--join-*` tokens (the waiting-list panel) at the top of
`assets/home/story.css`, each light value with its dark one. In the dark scheme
the still picture is the night one, and a change of scheme while the page is open
reaches the still and the 3D forest.

**Dark scheme.** The homepage (`/` only, `<html class="home">`) follows the visitor's
`prefers-color-scheme` in CSS alone, with no script and no toggle: a dark token set in
`assets/home/home.css` replaces the page, card, text, line and accent colours, sets
`color-scheme: dark` for form controls and scrollbars, and restyles the first-visit cookie
banner to match. Green still marks actions and links, gold the waiting-list button and focus on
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

No new colours beyond the dark-scheme, story and join token sets. If the design appears to need one, the answer is a different
weight or opacity of an existing token. The one known exception, kept until a palette
decision retires it: the `/contribute` rank tiles.

## 12. Testing

Per the project's completion checklist:

- **Unit** — email validation, the consent record shape, and the build-time
  counts step (including that it fails rather than emitting a blank count).
- **Boundary checks** — `test/home-boundaries.test.js` verifies that marketing
  assets bypass app caches and the app entry point does not import marketing
  assets. Homepage browser tests verify local assets load only from
  `assets/home/`, with no requests for app code or data, on desktop and mobile
  (the exceptions are §5's: `/data/places-map/**`, and the two files that the
  story fetches ahead for the app, which its own spec watches).
  Parallel worktrees select different local ports via `PLAYWRIGHT_BASE_URL`;
  each test run starts its own server and refuses an already occupied port.
- **E2E** — a spec covering: the homepage renders its copy with JavaScript
  disabled; the sign-up button sends affirmative consent; success replaces the
  form with a focused "You’re signed up" panel (no inbox guidance) in both
  motion modes; sending blocks duplicate
  requests and failures preserve the form for retry;
  the honeypot rejects silently; the map links open the map.
  `test/e2e/18-homepage-story.spec.js` covers the story: the stops without
  JavaScript, the still picture, the beats and what plays there, the turns, the
  tiles, the walks and the links.
- **Story data** — `test/home-story.test.js` (§4).
- **Screenshot** — `test/e2e/31-public-snapshots.spec.js` covers the homepage on
  desktop and mobile, while `test/e2e/32-public-nojs-snapshots.spec.js` covers
  its desktop no-JavaScript render. The story spec has a `snapshot:` for each stop and for the cards that stops share with the 3D, `18-homepage.spec.js` adds `snapshot: homepage hero with access links` and `29-cookie-consent.spec.js` adds `snapshot: homepage hero on first visit with cookie banner`. The sign-up success panel has its own
  `snapshot: homepage sign-up, beta waiting list confirmation` test in `test/e2e/18-homepage.spec.js`. Baselines live in the flat
  `test/e2e/__screenshots__/` directory and are generated by the Linux CI
  visual-snapshot job.
- **Sitemap** — `test/sitemap.test.js` updated for the five screen paths'
  disallow.
- **Focus rings** — keyboard focus draws an opaque 3px ring at least 3:1 against what it sits on: the ink
  colour on the light page and footer, gold inside the dark green waiting-list and call-to-action panels.
- **Accessibility** — a "Skip to content" link is the first focusable element
  in `<body>`, hidden off-screen until focused and jumping to `<main id="main"
  tabindex="-1">` so keyboard users can bypass the header. Heading order runs
  h1 → h2 (section headings) → h3 (the Ledger's items, the groups of “Find your way”) with no level
  skipped. Body text colours (`--muted` on `--paper`, and the light
  green on the waiting-list panel) meet WCAG AA contrast (~7:1). The sign-up honeypot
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


## Community checks: the homepage and the explainer

- **Homepage**: the question below and the footer's “Help keep the map right”, both linking to `/contribute`.
- **FAQ**: a "Can I correct something that's wrong?" question (`#faq-correct`) with matching JSON-LD wording and a link to the explainer.
- **Explainer** `/contribute` (`contribute/index.html`): a static public page, linked from the homepage and from the Community screen's "How it works" link. It covers the short version, checking a tree, adding a missing tree (tag number and an accurate close location are required), checking a place (a person reviews every change), what happens to reports (daily comparison, the City of London export), points and ranks, and privacy. Marketing surface: independent styles, no app imports. Listed in the sitemap. It must be updated whenever the community rules in `spec-community.md` change.
