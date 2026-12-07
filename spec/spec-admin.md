# Epping Forest Finds — Admin Specification

## Overview

An analytics dashboard at `/admin`, behind Auth0 sign-in and an allowlist, that shows where users are walking, what they are tapping, and how busy different parts of the forest are. Data is collected only from users who have given consent via the in-app privacy modal.

## Access

| Environment | URL | Backend |
|---|---|---|
| `node server.js` | `http://localhost:8080/admin` | `server.js` serves `admin.html`; data at `GET /api/admin/tracks` |
| `netlify dev` | `http://localhost:8888/admin` | Netlify function via redirect; falls back to local NDJSON if no linked site |
| Deployed | `https://<site>/admin` | Netlify pretty-URL resolves `admin.html`; data via `/.netlify/functions/track` |

The dashboard signs in with **Auth0**, the same provider as community sign-in, restricted by an allowlist. Env `ADMIN_SUBJECTS` is a comma-separated list of Auth0 subject ids (`sub`, for example `auth0|abc123` or `google-oauth2|123`); entries are trimmed, blanks ignored, and matching is exact (no case folding or prefixes). Unset or empty means nobody can sign in with Auth0 (fail closed). The Auth0 settings (`AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`) and `AUTH_SECRET` (32+ characters) are shared with community sign-in; the callback URL is the existing `/api/auth/callback`. See "Setting up admin sign-in" in `docs/admin-sign-in.md`.

**Flow.** The login card's link goes to `GET /api/auth/login?admin=1`. The admin intent is sealed into the signed state cookie (`admin: true`), the return path is forced to `/admin`, and `/authorize` gets `prompt=login` and `max_age=0`, so Auth0 always asks for a fresh sign-in. There is no second callback: `auth-callback.js` sees `admin` in the state, reads the userinfo `sub` and checks it against `ADMIN_SUBJECTS`. A listed subject gets a new signed `ff_admin` cookie (`{sub, name, exp}`, 8 hours, signed with `AUTH_SECRET`; `HttpOnly`, `SameSite=Strict`, `Secure` over https, `Path=/`) and is redirected to `/admin`. The community `ff_session` is neither created nor changed. An unlisted subject gets no cookie and is redirected to `/admin?signin=denied` (the subject id is never put in the URL); any other failure goes to `/admin?signin=failed`. Email is never read, logged or stored.

**What the endpoints accept** (`lib/admin-auth.js`, one check shared by every admin endpoint):
- `Authorization: Bearer <ADMIN_PASSWORD>` for scripts, compared in constant time. This still needs `ADMIN_PASSWORD` set and needs no extra header. A `?pw=` query parameter is refused (a password in a URL ends up in history and logs). `POST /api/community/delete` accepts only this, never the cookie.
- A valid, unexpired `ff_admin` cookie whose `sub` is **still** in `ADMIN_SUBJECTS` at request time, so removing someone revokes them at once. This works with `ADMIN_PASSWORD` unset. Because a cookie is sent automatically, a cookie-authenticated request (every method, including GET) is accepted only when it carries `X-Requested-With: admin`; a page on another site cannot add that header without a preflight, and no CORS is granted. A missing, expired, tampered, wrongly signed or no-longer-listed cookie is a 401.

**Cookie hardening.** `ff_admin` is signed with a key derived from `AUTH_SECRET` (HMAC of `ff-admin-cookie`) and carries `typ: "admin"`, checked on every request, so a community `ff_session` or sign-in state cookie (signed with `AUTH_SECRET` itself, no `typ`) copied into `ff_admin` is refused even for a listed admin.

**Unconfigured deploy.** If Auth0 is not configured, `/api/auth/login?admin=1` redirects (302) to `/admin?signin=unavailable`, and the card reads "Admin sign-in isn't set up on this site yet. The site owner needs to configure Auth0 and ADMIN_SUBJECTS." (Community login keeps its plain-text 503.)

The old password-for-token exchange (`POST /api/admin/session`, the session token and its `sessionStorage` copy) is gone. On load, the page still removes any password copy an earlier version left in browser storage.

## Pages / Views

### Login screen
- **Tab and home-screen icon.** `admin.html` uses its own favicon and Apple touch icon (`admin-favicon.png`, `admin-apple-touch-icon.png`): the app's oak leaf on a teal tile instead of gold (the leaf's dark outline stays clearly visible at 16 px), so the admin tab and an admin shortcut added to an iOS home screen are clearly different from the app's. The in-page brand marks keep the app icons. See `spec-icons.md`, "Generated app icon assets".
- Full-page card on white (local app icon as a brand mark, title "Admin Access", subtitle) with one link-button, "Sign in" (`#loginBtn`, an `<a href="/api/auth/login?admin=1" aria-describedby="loginError">`, keyboard focusable with the dark focus ring for light surfaces). There is no password field.
- Until sign-in the dashboard (`#adminApp`) is not rendered at all (`.admin-app[hidden]` is `display: none`), so no dashboard control sits behind the login screen in the tab order or the accessibility tree
- **No flash after sign-in.** While `js/admin.js` is asking who is signed in (`GET /api/admin/me`) and loading the first data, neither the card nor the dashboard is shown, only a quiet "Checking your sign-in…" note, so a signed-in admin coming back from Auth0 never sees the sign-in link. The card appears only on a real outcome: 401, denied, failed or a failed check. Mechanism: a tiny inline script in `admin.html`'s head (admin.html already carries the inline analytics snippet) adds the class `admin-checking` to `<html>` before first paint; CSS hides the card and shows the note under that class; `admin.js` removes the class when the check resolves. Without JavaScript the script never runs, so the card is simply shown (progressive enhancement). If JavaScript runs but `admin.js` never starts, the same script removes the class after 10 seconds so the page is never blank forever (`admin.js` cancels that timer only when the check resolves, never at the start of boot, so a hung check or an error before it still ends in the card). The first data load (`/api/admin/tracks`) is aborted after 20 seconds (one budget shared across the 7- and 1-day fallback attempts) and ends in "Could not reach the server. Check your connection, then reload the page."; if the safety timer fires while a check is still pending, the card's message reads "Still checking your sign-in… If this stays, reload the page." until the check ends. The "Checking your sign-in…" note is plain visible text without `role="status"` (a live region that is only shown for a moment cannot be announced reliably, and the page is otherwise blank, so it is simply read as content). The `/api/admin/me` call is aborted after 8 seconds and treated as a failed check ("Could not check your sign-in. Reload the page, then sign in."), and an error thrown anywhere in boot shows the card with the same text. A CSS-only fallback was rejected because the reduced-motion rule disables animations and the page would stay hidden.
- On load the page calls `GET /api/admin/me` with `X-Requested-With: admin`: 200 loads tracking data for the current window (see Data API) and shows Overview (or the view named by the hash); 401 shows the card. A reload or Refresh therefore stays signed in for as long as the `ff_admin` cookie lasts (8 hours); nothing is kept in `sessionStorage` or `localStorage`. The name in the `/api/admin/me` answer is shown at the foot of the navigation ("Signed in as …", `#adminSignedIn`, hidden when there is none).
- If the `/api/admin/me` check or the first data load fails for a reason other than 401 (a 5xx or no connection), the card reads "Could not check your sign-in. Reload the page, then sign in." (or "Could not reach the server. Check your connection, then reload the page." when there was no answer at all). There is no Try again button: the Sign in link stays available and a reload re-runs the check. Raw server text is never shown.
- A 401 from any admin request mid-session returns to the card with "Admin session expired. Sign in again."
- **Log out** calls `POST /api/admin/logout` (clears `ff_admin`; needs the CSRF header), then shows the card and focuses the sign-in link. If the call fails (network or server error) the admin is still signed in, so the dashboard stays and `#adminRefreshStatus` says "Could not log out. Check your connection and try again." It does not end the Auth0 session or the community sign-in.
- `#loginError` is styled in the danger colour and marked `role="alert"`. Coming back from Auth0 with `?signin=denied` reads "This account isn't on the admin list. Ask an existing admin to add it, or sign in with a different account."; `?signin=failed` reads "Sign-in didn't finish. Try again."; the address is then cleaned to `/admin` (`history.replaceState`), so a reload does not repeat the message. Server errors never show a status line or raw body (they go to the console). A network failure never shows the browser's raw "Failed to fetch". If Auth0 is not configured, the link redirects back to `/admin?signin=unavailable` and the card says admin sign-in isn't set up (see "Unconfigured deploy").

### Map view (canvas)

The map canvas fills the remainder of the page of the content area below the filters bar. It renders:

- **Base map** — the same local forest context as the user map, using the forest/buffer land, environment, roads, and paths GeoJSON layers
- **Calm base map** — the map is deliberately quiet so the data (routes, place bubbles, heat) is the brightest thing on it: forest land a soft green tint, the forest edge fainter, water and water lines a soft blue-grey, railways a thin dashed grey, with light 1px outlines. The land and environment fills are drawn at reduced opacity (`BASE_MAP_OPACITY`).
- **Roads and paths on top** — drawn above the soft context, outside its reduced opacity, in light neutral greys (about `#b3b7bc` for a motorway down to `#dde0e1` for an alley) with a very light white casing (no dark casing); the hierarchy is kept by width and a little by tone: motorway > trunk > primary > secondary > tertiary > residential > service > alley. Paths are one faint dashed grey-green hairline (about 0.9px, alpha 0.5); the kinds (bridleway, byway, permissive, waymarked trail, ordinary trail) differ by dash pattern only. Routes, pings and place bubbles are drawn over them. The painted base map is cached offscreen and copied on each frame (it is repainted only when the view, size or a layer changes), so a replay stays smooth.
- **Layers load independently** — the five GeoJSON layers (forest, forest edge, water and railways, roads, paths) are fetched separately and each paints as soon as it arrives, whether or not the forest and forest edge have settled (until the forest arrives the rough outline stands in for it); the large roads file never blocks the forest, environment or tracks. A status note on the map (a polite live region that is always in the page and only visually hidden when idle) says "Loading <layer names>..." with the friendly names (forest, forest edge, water and railways, roads, paths; "map layers" when more than two are arriving). This replaces the old canvas text "Loading map context...". Its text is rewritten only when the message changes, so a load is announced once. The canvas has the accessible name "Admin map" (`aria-label`, set from JS) and is described by the note (`aria-describedby`). The note and its status line are created empty at init, before the first message, so the first announcement is not missed. Each layer request has a 30 second timeout (`ADMIN_LAYER_TIMEOUT_MS`); one that never answers becomes a failed layer.
- **The view is fitted once** — only the framing waits: the map frames the forest and forest edge once both have settled. Until then it uses the fallback bounds and draws the layers that have already arrived, so if the forest's real extent differs the view shifts once, at that fit (the single accepted shift); a later Retry of the forest or edge never moves the user's view. If forest and edge both fail, the fit happens once, on the first later Retry that succeeds for either of them.
- **Roads and paths draw in order** — roads are sorted once at load from minor (alley, service) to major (motorway) and paths by kind, then drawn in two passes (all casings, then all strokes), so a minor road's casing never cuts a major road's stroke at a crossing. Service roads and alleys are thinner. Paths are the softest line (see above). They sit under routes, pings and place bubbles without turning the map into a mesh.
- **Layer failures are visible** — if a layer answers with an error, is cut off, times out or returns broken data, that layer draws nothing and the status note names it in plain words ("Couldn't load the roads layer.") with a **Retry** button (at least 44 by 44 px) that refetches only the failed layers; after a Retry succeeds the status briefly reads "Roads loaded." (friendly names, capitalised, e.g. "Roads and paths loaded.") so screen readers hear it, then clears itself after about 4 seconds (`ADMIN_LAYER_RECOVERED_MS`; no motion). While a retry is in flight, for any layer, the note reads "Loading <layer>..." and the button stays in place as "Retrying..." (aria-disabled), so keyboard focus is never lost; if Retry disappears while focused, focus moves to the map. A partial retry (one layer fixed, another still failed) shows only the remaining failure. The note and button are not rebuilt while the message is unchanged (other layers finishing does not touch them). If the forest itself failed, the rough forest outline stays drawn so the map still shows where the forest is. The failure is also logged with `console.warn`. The note sits under the map controls, clear of the legend and zoom buttons, and on a phone an open track or tap sheet stops short of it so the note and Retry stay usable.
- **Route lines** — one coloured polyline per walk, connecting location pings in timestamp order. The line uses the person's colour darkened to half brightness (`mapInk`), opaque, so every palette colour keeps at least 3:1 contrast against the pale map surface (the list dots use the palette colour itself on the dark panel).
- **Direction arrows** — small filled triangles on routes every 5 pings, oriented by the recorded `heading`
- **Last-position dots** — filled circle at each user's most recent ping; larger when that user is selected
- **Place bubbles** — one circle per place (taps merged by the click target key `<itemType>:<itemId or itemName>`, positioned at the mean of their target positions, falling back to user position or the nearest location ping when older records lack target coordinates; `aggregatePlaces`, unit-tested). Area follows taps: radius `5 + 17 * sqrt(taps / busiestTaps)` px at zoom 1 (so about 5 to 22 px), growing about 12% per doubling of zoom (`bubbleRadius`, unit-tested). Style: semi-transparent amber fill, a 2px white ring and a thin dark outer edge so the bubble keeps 3:1 against the pale map. The busiest six places in view carry their name as a label (white halo, dark text); a label that would overlap an earlier one is skipped. Bubbles are drawn in both Tracks and Heatmap, over routes, and respect the chosen user and the time range. A click or tap within the bubble's radius plus 6 px opens the tap details; bubbles win over a route underneath.
- **Track start and stop markers** — for the chosen user (Users list) and for the track whose details are open: a green circle at the first ping and a red square at the last, white-outlined and drawn over the last-position dot (shapes differ, so colour is not the only cue). The legend names both. Tracks view only; the heatmap shows neither.

#### Admin map controls

The admin map supports:
- `+` zoom-in button
- `-` zoom-out button
- **Reset** button to restore default zoom and pan
- mouse/touch drag panning
- wheel zoom around the pointer
- redraws while dragging or pinching are coalesced to one per animation frame, and the canvas backing store is resized only when its size or the device pixel ratio changes
- two-finger **pinch** zoom and pan: pointer events on the canvas (`touch-action: none`), zoom anchored at the midpoint of the two fingers and the map following the midpoint as it moves. Pure maths in `pinchViewport` (`js/admin-tools.js`, unit-tested), clamped to the same zoom limits as the buttons. A pinch never counts as a tap (no track or tap details open when the fingers lift), lifting one finger carries on as a one-finger pan from where the other finger is (no jump), a third finger is ignored, and a cancelled or lost pointer ends the gesture so no drag is left stuck. The result is saved like any other change.

- **Place reports** toggle (`#reportsToggleBtn`, in its own glass "Map layers" group under the In view card at the top right, so the zoom and Reset row never grows; `aria-pressed`, a check mark (decorative, empty alt) when on): the Reports layer, off by default (not remembered). The first time it is switched on the page fetches `GET /api/admin/reports` (with the cookie and `X-Requested-With: admin`; never with the tracking data), aborted after `ADMIN_LAYER_TIMEOUT_MS` like a map layer, and again when switched on after a failure or after five minutes. One marker per place with reports, drawn above tap markers; colour and shape both carry the outcome: orange diamond accepted, blue square waiting, purple triangle conflicting, with three legend rows (Accepted, Waiting, Conflicting, each under its own swatch) while it is on. `#adminReportsNote` (`role="status"`, in the layers group under the toggle) says "Loading place reports…", "N places with reports shown." plus "M other places have reports but no known position." (the unplaced count), "M places have reports but no known position, so none are shown." when nothing can be pinned, "No place reports yet.", "Showing the most recent N; K older not shown." when capped, or on failure "Couldn't load place reports." with a **Retry** button that stays in place (`aria-disabled`, its label unchanged; the note alone says "Retrying…", so it is announced once) while it retries so focus is never lost, and hands focus to the toggle if it disappears; the raw answer is never shown. **Place list:** when pins are loaded a native `<details>` "Place list (N)" in the note holds one button per pin (rows are built when it is first opened and kept current while open; touch targets are at least `--tap` tall); it opens the same sheet as a tap on the map, so the layer is usable by keyboard and screen reader. Switching it off hides the pins and closes their details (an answer still in flight is ignored); a 401 returns to sign-in; sign-out resets it to off. Sharing the community report rate limit is accepted: the admin fetch is a read and does not touch it, but place reports now count against the same hourly caps as tree reports. The group is `role="group"` named "Map layers", and the Key inside the In view card is a group named "Map key"; each outcome row carries a visually hidden "Report " prefix so "Accepted", "Waiting" and "Conflicting" read as report outcomes. **Phones:** the right column (legend, layers group, note, list) is at most 150 px wide; the sheet's maximum height is worked out from the measured bottom of that column and of any showing layer-failure note (`syncSheetClearance`, `--admin-sheet-top`), so on a phone at least 640 px tall the sheet, legend, layers group and layer note never overlap. Opening the list on a phone puts an open sheet away (and opening a sheet from the list folds the list), so the two never share the screen; closing a sheet opened from a folded list focuses the list summary. On a very short phone (about 568 px) the column cannot always clear the sheet: the sheet then scrolls, may sit over the map's right column, and stays dismissable (close button on top, Escape) with nothing unreachable.

The current admin viewport is stored in `localStorage` under `ff-admin-map-viewport` as `{ zoom, panX, panY }`. Refreshing the admin page restores the same zoom and pan for that browser/device. Reset also persists the reset state. Buttons, wheel, drag and pinch all share this one state.

#### Coordinate system
Admin rendering uses a Mercator projection with a fallback Epping Forest bounding box:
```
minLat: 51.595, maxLat: 51.730, minLng: -0.110, maxLng: 0.155
```
When base-map GeoJSON layers are available, their projected bounds replace the fallback box.

### Tracks view
Route lines and direction arrows are drawn per user. Selected user's line is thicker (2.5 px vs 1.5 px). All users shown when none is selected. Only the pings in the chosen time frame and beta filter are drawn.

**Track details.** Clicking or tapping a route line (within 8 css px for a mouse, 12 px for touch or pen; the nearest line wins) opens the track details sheet (`#adminTrackDetails`, a sibling of the tap details with the same `.admin-click-details` look: a `role="region"` named by its heading (`aria-labelledby` pointing at the `h2` `#adminTrackDetailsTitle`, "Track details", not a separate `aria-label`), close button "Close track details (Esc)", focus moved to the close button on open). A user's pings are split into **walks** wherever there is a gap of more than 30 minutes (`splitWalks`, pure, unit-tested), so a window of many days is never one long journey. Each walk is drawn as its own line (the path breaks at the same 30-minute gaps, so no false straight line joins one walk's end to the next walk's start) and the hit test uses those same lines, so the empty ground between two walks is not a hit. A click shows the walk under it; the Track details button shows the user's most recent walk. The sheet shows the short user ID, a persistent live region `#adminTrackWalkStatus` ("Walk 2 of 5", updated in place so it is announced) and **Previous walk** and **Next walk** buttons (persistent elements, hidden when there is only one walk; `aria-disabled` at either end so focus stays on the pressed button), then **duration**, **pings** and **walked** distance for that walk as figures, then **Start** and **Stop** rows each with the time and the place: the first and last ping of that walk (time frame, beta filter and user filter applied). The start and stop markers are drawn for the shown walk (a chosen user with no sheet open shows their most recent walk). The place is the nearest named road or path within 80 m from the base map layers, with the coordinates (5 decimal places) always shown; with no named road close by it is the coordinates alone. Distance is the sum of straight-line hops between consecutive pings, skipping any hop of more than 3 minutes (the navigation rules). The sheet ends with an **Open person page** link to `#people/<uid>`. A place bubble under the pointer wins over a line (the tap details open instead); the two sheets never show together. Escape or the close button hides it and returns focus to the map (or to the Track details control when it was opened from there). The open walk is identified by its time span (start and end), not its position: after a refresh, time frame change or beta toggle it is found again by overlap (a rolling window that trims its first pings still matches it, and the span follows the walk). If it has left the window the latest walk is shown and the status adds "That walk is no longer in this window. Showing the latest."; the notice clears as soon as the walk is back in the window (for example after choosing the wider time frame again), and that walk is then shown normally. If focus is on Previous or Next when a refresh leaves fewer than two walks (the buttons are hidden), focus moves to the sheet's Close button. On opening, the status is written after the sheet is shown and forced (cleared, then set) so it is announced. The delayed write is a single timer that closing the sheet cancels, so closing in the same tick as opening never leaves a stale "Walk N of M" behind. Closing the sheet (including by sign-out or an expired session, which close it too) hides it, empties the status and forgets the remembered walk, so the next open starts from the latest walk. The heading "Track details" comes before the status and buttons in reading order. A walk of a single ping is drawn as a small dot (it is what a tap on it hits) and shows only the green start circle, with no stop square on top of it. The sheet redraws on those changes and closes when its user has no pings left. The footnote reads "A new walk starts after a 30-minute break. Distance is measured between recorded points, ignoring breaks over 3 minutes." The pure summary is `summariseTrack` and the hit test `nearestTrackAt` in `js/admin-tools.js`. None of this is offered on the heatmap view.

**Keyboard route.** Canvas hits are not keyboard reachable, so choosing a user in the Users list shows a **Track details** button (`.admin-track-btn`, `aria-label` "Track details for xxxxxxxx", `aria-controls`, `aria-expanded`) next to that user's row on the Tracks view. It opens the same sheet.

### Heatmap view
A smooth glowing density of the location pings (of the chosen user and time range), drawn over the calm base map. Each ping is added to a low-resolution grid (one cell is 4 css px) as a radial falloff whose radius scales with zoom (about 8 to 40 css px); the grid is normalised to its busiest cell and coloured with one sequential hue: transparent, then the accent green, then a deep teal (no rainbow; `heatRamp`), then scaled up with smoothing so it glows rather than blocks. The density is cached per (data, user, time range, viewport) and recomputed only when one of those changes (coalesced by `scheduleRender`); while a finger or mouse is moving the map the cached picture just follows the pan, and it is recomputed on release. The legend shows a small gradient bar "Fewer ... More visits" while the heatmap is showing. Useful for identifying popular areas and blank spots. Place bubbles still draw over it.

### Timeline and replay

A glass strip (`#adminTimeline`, a `region` named "Timeline and replay") runs along the bottom of the map on both Tracks and Heatmap; it is hidden when there is no data and on every non-map page. Open sheets sit above it on a desktop (`--admin-tl` is the strip's measured height) and cover it on a phone.

- **Activity histogram** — one bar per day across the loaded window (the first to the last day of any ping or tap, at local midnights; at most 120 bars), for the chosen user. It is a canvas with `role="img"` and an `aria-label` summary ("Activity per day from Tue 3 Mar to Thu 12 Mar: 240 location pings, busiest Sat 7 Mar with 60."). Pure maths: `histogram` in `js/admin-tools.js`.
- **Range** — two native `input type="range"` handles ("Range start", "Range end"; each has an `aria-valuetext` in dates) stacked over the chart, operable by keyboard (arrows move one step: one day over a window longer than three days, otherwise one hour; Home/End/PageUp/PageDown as native). The range filters everything the map draws: routes (a break in the range breaks the line), place bubbles and their labels, the heatmap, hover and click hit-testing, and the In view panel. The clock label shows the range ("Tue 3 Mar to Thu 5 Mar") or "Whole window". **Clear** (shown only while a range or playhead is set) resets to the whole window, stops playback and removes the playhead; if it had focus it hands focus to Play. A range follows the data on a reload, clipped to the new window (cleared when it no longer overlaps).
- **Mode: Timeline | One day** (`aria-pressed` buttons) — Timeline is real dates. One day folds every walk onto one 24 hour clock (time of day, local time; `timeOfDayMs`, `foldedTime`, unit-tested), so a replay shows the forest filling up and emptying across a day; the histogram becomes activity by half hour and the range handles step in half hours. Switching mode clears the range and playhead and stops playback; the clock label then reads "All day, every day".
- **Replay** — **Play** / **Pause** (a toggle; its `aria-label` says which) moves a playhead from the start of the range (or the whole window) to its end at the **speed** chosen in a select (1 day / s, 1 hour / s, 10 min / s; One day mode starts at 1 hour / s). Each walk under way at the playhead shows as a dot (the person's colour, white ring) moving along its route, interpolated between the pings either side (`positionAt`, no allocation per frame) with a trail of the pings of the last 10 minutes fading out behind it (`trailRange`); the routes fade back to about 30% while a playhead is set and the last-position dots and start/stop markers are put away. A clock label shows the playhead ("Thu 5 Mar, 14:05", or "14:05" in One day mode) and a white marker shows it on the chart; clicking the chart puts the playhead there (snapped to the nearest step). Per-walk typed time arrays are built once per data load (`buildWalkTimes`), and the base map is drawn from its offscreen copy, so a frame is cheap. `requestAnimationFrame` runs only while playing; playback stops at the end, when the page is hidden (`visibilitychange`, `pagehide`), when leaving the map for another page, on sign-out and on a mode change.
- **Reduced motion** — with `prefers-reduced-motion: reduce` nothing plays by itself and no animation frame loop runs: the button reads **Step** (the speed labels read "1 day per step" and so on) and each press moves the playhead one step on (back to the start after the end), a discrete jump the user chooses.
- **From a profile** — "Show on map" on a person's walk narrows the range to that walk's day (and opens the track sheet).
- Not offered: scrubbing the playhead by keyboard (Play, Pause and Step are the keyboard route; the chart click is a pointer shortcut).

### In view panel

Top right, a compact glass card (`#adminInView`, still `.admin-legend`) titled **In view**: one summary line "3 people · 5 walks · 42 taps" counting what is inside the visible map and the current time range (a walk counts when it has a ping in view and in range; taps are those of the place bubbles in view), then the **top three places in view** as buttons (name and taps; each opens that place's tap details sheet, which links to the place page). It is recomputed at most every 150 ms after a pan, zoom, range, user or data change (keyed on those, so a replay frame does not recompute it). The summary line is the only `aria-live="polite"` text and is written only when its words change. A native **Key** `details` inside it (open on a desktop, folded on a phone) names the place bubble (size = taps), the report pins while the Place reports layer is on, the heat ramp ("Fewer ... More visits", heatmap only) and the track start and stop markers (tracks only).

### Hover

With a mouse (not touch, not while dragging) a small tooltip (`#adminMapTip`, `role="tooltip"`, throttled to one hit-test per frame) follows the pointer over a place bubble (name, taps, people) or, on the Tracks view, a route (the person's short id, the walk's day, its duration), and the cursor becomes a pointer. Clicking either opens the same sheets as before.

## Sidebar

Lists every user who has at least one location ping or tap event, sorted by most recently seen. Each row shows:

The Users list is the map's user filter: it is shown on the Map view only (Tracks and Heatmap), never beside a page. A user chosen on the map stays chosen (`selectedUid`) and still narrows the Navigation page, whose subtitle then names the user and says "Choose another user, or all users, on the Map."; the People and Places work replaces that route with focus chips.
- Coloured user dot (deterministic colour from palette, assigned in order of first seen)
- Truncated anonymous ID (first 8 chars of the UUID)
- Ping count and tap count
- Tooltip with last-seen timestamp

Clicking a row filters the map to that user only and draws that user's start and stop markers; a **Track details** button then appears beside the row (see Tracks view). Clicking again (or the "All users" row) clears the filter. With the beta filter on, the row reads "All beta users" and only beta members are listed; a selected user the filter (or a new time frame) leaves with no data is deselected. The "All users" row's figure is labelled with its unit ("8 users", "1 user"), not a bare number.

After a row is activated the list is redrawn and focus returns to the same row (the "All users" row included). Rows are real `<button>` elements (class `.admin-user-item`, `.selected` for the current filter) with
`aria-pressed` reflecting whether it is the current filter, so Tab, Enter and Space work natively. The selected row has an accent edge.

On phones (720 px wide and under) the sidebar becomes a horizontally scrolling strip of user chips above the map, so the map gets the full width; the "Users" heading is then visually hidden. Choosing a chip scrolls it fully into the strip (nearest edge, smooth unless the user prefers reduced motion; a chip already in view does not move), and redrawing the strip keeps its scroll position instead of snapping back to the start. While more chips (or, in the phone tab row, more links) are scrolled out of view at an edge, that edge of the strip and of the phone nav row fades out as a scroll cue(a CSS mask on the scroller, so it never intercepts a tap or hides the focus ring, which is drawn inside the chips and buttons). The cue follows scrolling and resizing and is absent when everything fits and on wide screens.

## Shell and navigation

`#adminApp` is a two-part shell: the navigation (`<nav aria-label="Admin">`, class `.admin-rail`) and `.admin-main`, which holds the refresh strip, the filters bar and `.admin-body` (the map area, its Users list and the pages). Refresh and Log out sit in the rail, so they are always reachable.

**Rail (wider than 720 px).** A dark rail about 232 px wide (200 px below 1100 px): the brand mark, "Epping Forest Finds", a small "Insights" eyebrow and the environment badge (`#adminEnvBadge`) at the top; then the links, grouped under small-caps headings (each group is `role="group"` named by its heading); at the foot the signed-in name, **Refresh** (`#refreshBtn`) and **Log out** (`#logoutBtn`). Each link is an `<a href="#…">` with a small inline icon (decorative) and a label; the current one carries `aria-current="page"`, is lit (accent tint) and has a bar on its edge, so colour is not the only cue. Links, in tab order:

| Group | Link (id) | Hash |
|---|---|---|
| Understand | Overview (`#overviewBtn`) | `#overview` (default) |
| Understand | People (`#peopleBtn`) | `#people` |
| Understand | Places (`#placesBtn`) | `#places` |
| Understand | Navigation (`#navigationBtn`) | `#navigation` |
| Explore | Map (`#mapBtn`) | `#tracks` or `#heatmap` (the Map link goes back to whichever map view was last used) |
| Manage | Community (`#communityBtn`) | `#community` |
| Manage | Beta (`#betaBtn`) | `#beta` |

The Tracks / Heatmap segmented control (`#tracksBtn`, `#heatmapBtn`, `role="group"` "Map view", `aria-pressed`) is a floating glass control at the top left of the map, above the zoom controls; it is the only place it appears. People and Places are pages (`#adminPeople`, `#adminPlaces`, each with an `<h2 tabindex="-1">`) that hold the People and Places lists and profiles (see People, Person profile, Places and Place profile), drawn into `#adminPeopleBody` and `#adminPlacesBody`.

**Phones (720 px wide and under).** The rail becomes a compact top bar (brand mark, environment badge, Refresh and Log out; the title text is read out but not drawn) above one horizontally scrolling row of the same links (group headings become visually hidden). The row keeps the edge fade as a scroll cue (CSS mask, never intercepting taps), `scroll-padding-inline: 28px`, and brings a focused or current link into view with `scrollIntoView` (nearest edge). Links and buttons are at least 44 px tall; nothing scrolls the page sideways at 320 or 390 px. The filters bar is one row (the "Time frame" label stays for screen readers only). Touch targets are 44 px on every coarse-pointer device whatever its width; fine-pointer desktops keep 34 px controls.

**Filters bar.** `#adminToolbar` (`role="group"` "Data filters", `aria-busy`) is a strip above the content that does not scroll with the pages. It holds no title of its own (the page's `<h2>` is the heading, so it is not repeated here), only the Time frame select, the Everyone / Beta users only pair, a focus-chip area (`#adminFocusChips`, empty except on a profile; see Focus chips) and the two notes. It is shown on Overview, People, Places, Navigation and the map, and hidden on Community and Beta, which do not use these filters.
- **Time frame** (`#adminWindowSelect`, labelled "Time frame"): 24 hours, 7 days, 30 days (default), 90 days, All. Choosing one re-fetches `GET /api/admin/tracks?days=N` (24 hours is `days=1`, All is `days=all`). The choice is kept in the address as `?days=7` (left out for the 30-day default), so a reload or shared link opens the same window; there is no other storage. Refresh and the 5-minute auto-refresh use the chosen window. Subtitles say what was loaded ("the last 24 hours", "the last 7 days", "all history"). While a change loads the bar has `aria-busy="true"` and `#adminWindowNote` (`role="status"`) says "Loading …". Only the newest request lands.
- **Failures.** A 5xx still falls back to 7 and then 1 days (never to a longer window than asked) and the control then **shows the window that actually loaded**, with the note "Showing the last 7 days: the last 30 days was too much to load."; Refresh asks for the chosen window again. A failed Refresh that overtook a time frame change reverts the control and address too, with ONE note: the refresh strip says which window could not be loaded and which is still shown. A failed change (network or other error) keeps the previous data on screen, puts the control back to the window still shown and says "Could not load the last 90 days. Still showing the last 30 days." A 401 signs out as everywhere else.
- **Beta users filter** (`#adminAudienceAll` "Everyone" and `#adminAudienceBeta` "Beta users only", `aria-pressed`): narrows locations, taps and navigation events to those marked beta (see Data API "Beta marker"), so Overview, the map, the Users list and Navigation follow. It filters what was already loaded (no new request) and is kept in the address as `?beta=1`. Live-region texts are only written when their text changes, so an auto-refresh never re-announces them. All failure messages use the "Could not …" form. While it is on, `#adminFilterNote` (`role="status"`) reads "Beta users only: activity from before beta users were marked isn't counted here."; with nothing left it reads "No beta user activity in this window yet. Activity from before beta users were marked isn't counted here.", and the Overview and Navigation empty states say the same. The pressed option carries a check mark as well as the accent fill.

Disabled controls (Community buttons while an action runs, Refresh while refreshing, the Beta controls while a request runs) show no hover or press change and the not-allowed cursor.

**Look.** Content pages sit on a calm light surface (`--paper`) with white cards (14 px radius, soft shadow), figures use tabular numerals, and the type is an Inter-first system stack. Hover and route changes use 150 ms transitions (a page fades in), all switched off under `prefers-reduced-motion`. Colours, radii, spacing, type sizes and shadows are tokens in `:root` of `css/admin.css`; muted text on the dark rail is at least 4.5:1.

**Tap details overlay.** The tap details (`#adminClickDetails`) and the track details (see Tracks view) are the only overlays, one at a time: a bottom-left sheet over the map (full width on phones) with a labelled `role="region"` and a close button named "Close tap details (Esc)" (`title` "Esc closes", `aria-keyshortcuts="Escape"`, a small "Esc" cue on mouse-and-keyboard screens). Opening it moves focus to the close button; Escape or the close button hides it and returns focus to the map. Opening any page, logging out or an expired session closes it and empties it.

**Routing.** One parser reads `#<view>`, `#<view>/<param>` or `#<view>?query` (`parseRoute()` in `js/admin.js`; the param is URL-decoded and kept in `routeParam`; `#people?seg=new|returning|active` keeps `routeSeg`, `#places?sort=taps` sorts Places by taps). Views: `overview`, `people`, `places`, `navigation`, `tracks`, `heatmap`, `community`, `beta`. An empty or unknown hash opens **Overview**, and the retired `#stats` is an alias that opens Overview and rewrites the address to `#overview` (`history.replaceState`). `goToView(name, param)` applies a view and sets the hash, so Back and Forward step through views, restoring the view and its `aria-current` state; a `hashchange` applies the route (also when only the param changes). The route is read when the dashboard appears: opening `/admin#navigation` signed in lands on Navigation. Overview links to `#people/<uid>` and `#places/<encodeURIComponent(key)>`; the People and Places pages read the param (a person's uid, a place key) and show that profile, or an empty state when it has no data. A normal click on any in-page `#…` link goes through `goToView`.

**Pages.** Overview, People, Places, Navigation, Community and Beta are page-level views, siblings of the map area inside `.admin-body`, taking the remaining width and scrolling on their own. Choosing one hides the whole map area, sets the hash and moves focus to the page's `<h2 tabindex="-1">` heading; this includes the first view after sign-in (Overview, so its heading is focused on load). Leaving a page for the map hands focus to the Tracks or Heatmap button. Community and Beta load their data each time they are entered (not when the already-active link is pressed again). Logging out or an expired session resets to Overview, clears the hash and empties the Community and Beta pages.

**Refresh failure.** Refresh and the 5-minute auto-refresh share one path. If it fails (a server error or no connection) the data stays on screen and `#adminRefreshStatus` (`role="status"`, a thin warning strip above the filters bar, zero height while empty) says "Could not refresh — showing data from HH:MM." with the time of the last successful load; the next success clears it. While a refresh runs the button reads "Refreshing…" (disabled, `aria-busy="true"`). A repeated failure adds the time of the latest attempt, "Could not refresh — showing data from HH:MM. Tried again at HH:MM.", and writes the live region again so it is announced again. Logging out during a refresh resets the button, so it is enabled after the next sign-in whatever the old request does. A 401 still forgets the session and returns to sign-in with "Admin session expired. Sign in again."

Auto-refresh runs every 5 minutes while the tab is visible; it is skipped while the tab is hidden, and returning to a tab whose data is 5 minutes old or more refreshes once.

## Overview page

`#adminOverview` (hash `#overview`, the default view) is the landing page. Heading `<h2 id="adminOverviewTitle" tabindex="-1">Overview</h2>`; subtitle `#adminOverviewSub`: "How people used the app over the last 30 days. Changes compare the latest 15 days with the 15 days before." (the window phrase follows the time frame; the beta filter adds ", for beta users"). It ignores the map's user selection and is redrawn on load, Refresh, time frame change and the beta toggle. All figures come from `js/admin-insights.js` (see "Insights (pure metrics)"), computed in the browser from the loaded data with `now` read at render time. Journeys are the Navigation page's `combineNavJourneys` result (explicit over derived), unfiltered by user. Taps include derived navigation taps, like the map's tap markers.

Top to bottom:
1. **What stands out**: up to four `headlineInsights` sentences with a small decorative icon in a highlighted card; hidden when there are none.
2. **KPI tiles** (an 8-column grid: 4 tiles then 3 centred from 1100 px, 3 per row with a full-width last tile up to 1099 px, 2 per row on phones; each tile is a link with a visible "→" chevron and a hover lift): Active people, New people, Returning (a percentage), Walks, Taps, Journeys completed, Median walk. Each shows the label, a one-line plain definition (e.g. "Share who had been active on an earlier day", "First seen in this period (within the loaded data)", "Separate outings, split after 30 min breaks"), a large figure, a change badge against the previous period and an inline sparkline (single series, 2 px line, `aria-hidden`; the tile's text has a screen-reader sentence with the daily peak). The badge reads "▲ 23%", "▼ 8%", "No change", "New" (previous 0, now above 0), "was N" (a count whose previous value was 1 or 2: neutral, never a percentage, so 2 falling to 0 is not an alarming "▼100%") or "—" (no comparison), with the full wording for screen readers ("up 23% on the previous 15 days"), so direction is never colour alone. The periods are the latest half of the window against the half before it (30 days: 15 and 15; All history: 30 and 30). Drilling: Active, New and Returning go to `#people?seg=active|new|returning` (the People table limited to that group, see People), Walks and Median walk to `#tracks`, Taps to `#places?sort=taps`, Journeys completed to `#navigation`.
3. **People by day**: stacked bars per day, returning people at the base and new people above (green `--chart-new`, blue `--chart-returning`, both at least 3:1 on white and different in lightness), a 2 px gap between the segments, flat on the baseline and rounded (4 px) at the top, one y axis, recessive gridlines. A legend above the chart carries the totals. `role="img"` with a summarising `aria-label`; each day has a hover/focus `<title>` ("2026-10-20: 1 new person, 1 returning person"); the text alternative is a daily table in a focusable scrolling `role="region"` (the Navigation charts' helpers and conventions).
4. Two panels side by side from 1100 px, top-aligned so a short card does not stretch (stacked below): **When people use it**, the 7 × 24 punchcard as one-hue sequential rectangles (light to dark green, empty cells a neutral tint, a `<title>` per cell such as "Tuesday noon: 2 people", weekday labels Mon–Sun, an hour label every 3 hours; each cell counts the different people active in that weekday and hour across the whole window, a person once per slot however many weeks; it is drawn at 1:1 inside a focusable scroll region with a "Scroll for more →" hint on phones, so its text stays readable), a caption naming the busiest slot and a table of the top 5 slots as the text alternative; and **From opening to arriving**, the engagement funnel as horizontal bars with people and share of those who opened the app as text.
5. Two panels: **Most tapped places** (top 6: name, type, taps, people, a decorative bar and a chevron; each row links to `#places/<encodeURIComponent(key)>`) and **Most active people** (top 6 by active days, then walks, then taps: a short uid chip in the person's map colour, active days, walks, taps and "Last seen 2 days ago"; each row links to `#people/<uid>`).
6. **Empty window** (no pings, taps or navigation events): a friendly card "No activity in this window yet. Try a longer time frame." with a button "Show 90 days" (the next longer option; absent for All history) that changes the time frame. With the beta filter on, the card shows the beta empty wording instead.
7. A **partial read** adds "Partial: too much data for one read, newest shown (back to <day>[, that day only in part])." at the top.

**Charts** (People by day and the profile charts) are drawn at the width they are shown at (`ovChartWidth`, redrawn after a resize, debounced), so axis text keeps its 12px CSS size on a phone; narrow widths use fewer date labels and a taller plot. Dates read "23 Sep" on axes, titles and tables alike. People by day says: "New: first day we saw them in the loaded data. Returning: seen on an earlier day." Returning means one thing everywhere: seen on an earlier day. The returning series colour is `--chart-returning` (slate blue).

Polish rules for this page: "Returning" (a share) and "Median walk" show "—" with no comparison, never "New", when the previous period has no value ("New" is only for count tiles). Every relative time reads in sentence case ("Last seen 5 hours ago"; no CSS text-transform). The People by day table and the punchcard's top-slots table are each in a `<details>` folded by default ("Show daily figures" / "Show busiest times"); the chart's `aria-label` still describes the trend. The Most tapped places and Most active people panels have a "See all places →" / "See all people →" link in their header to `#places` / `#people`.

Page headings (`h2[tabindex="-1"]`, every page) take programmatic focus on route changes for screen readers but draw no box: no outline unless `:focus-visible`, which gets a quiet 3 px underline in the focus-ring colour.

The Stats page is retired: its figures live here and `#stats` is an alias for Overview.

## People page

`#adminPeople` (`#people`, heading "People", subtitle `#adminPeopleSub`). Reads the same loaded data as Overview, so it follows the time frame and the beta filter. Built from `AdminInsights.peopleTable`.
- Three summary chips: People, Median active days, and "Active on 2+ days" (share of people with more than one active day).
- **Segment preset**: `#people?seg=new|returning|active` limits the table to the latest comparison period's new people, returning people or active people (the Overview tile definitions), with a removable chip ("New in the last 15 days ×", the × is a link to `#people`, at least 44 px on phones) and the count beside it ("2 people"). Search placeholder: "Search by id (first characters)". An empty search shows "No people match “x”." with a **Clear search** button (same on Places); the table's scroll region shows "Scroll for more →" and an edge fade on phones; sort buttons are at least 44 px tall on touch/phones.
- A search box "Find a person" (`#adminPeopleSearch`) filters by the start of the id; "No people match “…”." when nothing does. Typing redraws only the table, so the box keeps focus.
- A table (`#adminPeopleTable`): Person (colour dot in the person's map colour plus the first 8 characters, a link to `#people/<uid>`), Last seen (relative, sentence case, "Just now", "2 days ago"), Active days, Walks, Time in app (summed walk minutes, "45 min", "1 h 20 min"), Distance (km, 1 decimal), Taps, Journeys ("started / arrived"; read out as "2 started, 1 arrived") and a Beta badge. Every header is a `<button>` inside a `<th aria-sort>` (`ascending`, `descending` or `none`); the default is Last seen, newest first. A first press sorts numbers largest first and Person A to Z, a second press flips; focus stays on the header. Ties fall back to the id. A click anywhere on a row follows its link.
- Phones: the table scrolls horizontally inside its own focusable `role="region"` ("People, scrollable", `tabindex="0"`) with the Person column sticky, so the page never scrolls sideways (no horizontal page scroll at 320 px). Screen-reader-only cell text is clipped with the table.
- Empty window: the Overview empty card ("No activity in this window yet. Try a longer time frame.") with a "Show 90 days" style button (`#adminPeopleLonger`).

## Person profile

`#people/<uid>` (same page, `#adminPeopleBody`; the `<h2>` stays "People"; the subtitle is hidden). From `AdminInsights.personProfile`.
- Header: a back link "← All people", the person's dot and short id as an `<h3 class="pp-name">`, a Beta badge when any of their events is beta, "First seen <date time>. Last seen <relative>." and the full id in small type labelled "Anonymous id".
- KPI tiles (not links): Active days, Walks, Time in app, Distance, Taps, "Journeys arrived / started".
- **Activity by day**: one bar series of location updates per day (zero-filled days, one y axis, a `<title>` on each day, `role="img"` with a summarising label); taps are not charted (no dual axis) and appear in the table alternative ("Show daily figures", a collapsed `<details>`: Day, Location updates, Taps).
- **Walks**, newest first: date and time, duration, distance, location updates, and a link-style "Show on map" button (`data-show-walk`, named "Show the walk on <date time> on the map"). It selects that person in the map's user filter, goes to `#tracks` and opens the Track details sheet on that walk (matched by its start and end span, as the sheet identifies walks).
- **Places they tapped**: each links to `#places/<key>` with taps and last tapped.
- **Journeys** (only when there are some), newest first: destination, started, "Arrived" or "Did not arrive" and the time to arrive.
- A uid with no data in the window (unknown, or hidden by the time frame or beta filter): "This person has no activity in this time frame." with a "All people" link and button.

## Places page

`#adminPlaces` (`#places`, heading "Places", subtitle `#adminPlacesSub`). Built from `AdminInsights.topPlaces` with no limit, over all taps and journeys in the window.
- Summary chips: Places tapped, Taps, Types. A search box "Find a place" (`#adminPlacesSearch`, name contains) and a "Type" select (`#adminPlacesType`, "All types" plus each type present; a type that disappears resets to all).
- A table (`#adminPlacesTable`) with the same sortable headers and scrolling region as People: Place (link to `#places/<encodeURIComponent(key)>`), Type, Taps (with a decorative `aria-hidden` bar relative to the most tapped place), People, Directions started, Arrived, Last tapped. Default: Taps, most first.
- Empty window: "No places tapped in this time frame yet. Try a longer time frame."

## Place profile

`#places/<key>` (same page). From `AdminInsights.placeProfile`.
- Header: "← All places", the name as `<h3 class="pp-name">`, "<Type>. Last tapped <relative>." and a **Show on map** button (`data-show-place`), absent when the place has no coordinates. It clears the user filter, goes to `#tracks` and opens the existing Tap details for the place's click key.
- KPI tiles: Taps, People, Directions started, Arrived, Completion (arrived over started as a percentage, "—" when none started).
- **Taps by day**: one series, same chart as Activity by day, with a collapsed "Show daily figures" table (Day, Taps, People).
- **Who tapped it** (a link per person to `#people/<uid>`, taps and last tapped) and **Recent taps** (newest 20: person, source, date and time) side by side from 1100 px.
- An unknown key: "This place has no taps in this time frame." with a way back.

## Focus chips

On a person or place profile `renderFocusChips()` puts a chip in `#adminFocusChips` ("Person 3f2a9c1d" or "Place: Oak") with a "×" button (named "Clear person, back to all people" / "Clear place, back to all places") that sets the hash back to `#people` / `#places`. Chips only reflect the route (`focus.uid`, `focus.placeKey`, set in `applyView`); they never filter other pages. The area is empty on every other route.

## Navigation journeys

The Navigation page summarises walks to a navigation target. They are derived in the browser by `js/navigation-metrics.js` (pure functions, no DOM) from the loaded location pings, so a user chosen on the map narrows them too. Nothing new is sent or stored.

- Pings with non-finite coordinates are ignored. Pings are grouped by user and read in time order.
- A journey starts at the first ping whose `navTarget` has finite target coordinates. It continues while later pings carry the same target (matched by id when present, otherwise by coordinates).
- A journey ends when the target is cleared or changes, when the next ping is more than 3 minutes after the previous one (a later ping with a target then starts a new journey), on arrival, or when the data runs out.
- Every location ping is a fresh fix, so arrival is the first journey ping, including the start ping, within 30 m of the target. The walk ends there.
- After a journey arrives, further pings with the same target (same id, else same coordinates) do not start another journey: the walker lingering at the place is one journey. A new journey for that target needs the target to change or clear, or a gap of more than 3 minutes between pings.
- Distance walked is the sum of straight-line distances between consecutive pings in the journey, skipping any pair more than 3 minutes apart. For a journey that did not arrive, the remaining distance is the distance from its last ping to the target.
- Time to arrive is arrival time minus start time, bucketed as under 5 minutes, 5 up to (not including) 15, 15 to 30 inclusive, and over 30.
- The Navigation page shows journeys started, arrived and the completion rate, the time buckets, total distance walked, and the abandoned count with the median remaining distance (n/a when none).

**Explicit journeys.** The app also sends `navigation_start`, `navigation_arrive` and `navigation_end` events (see `POST /api/track`). `buildExplicitJourneys()` pairs them per user and `navId`: a start opens a journey; an arrive marks arrival; an end closes it (an end with `reason: "arrived"` also counts as arrival) and supplies the remaining distance; a newer start by the same user closes the previous journey as abandoned; arrive or end events with no open journey are ignored. Distance walked is the client's `walkedM`, taken from the arrive or end event.

**Explicit wins over derived.** `combineNavJourneys()` uses every explicit journey, and keeps a journey derived from pings only when no explicit journey of the same user covers it. A derived journey is covered when its time span overlaps an explicit journey's start to end plus 3 minutes (the ping gap), so the same walk is never counted twice, while older data and users on older app versions still show their derived journeys.

**Detour ratio.** For completed (arrived) journeys with both `routeM` (shortest walking route from the start fix) and `walkedM`, ratio = `walkedM / routeM`. The summary reports the median ratio and how many journeys had one (`medianDetourRatio` is null and `detourCount` 0 when none, and the Detour line is hidden). Derived journeys never have a ratio. With no navigation events the block behaves exactly as derived-only.

## Tap / Click Details

Clicking a place bubble opens an overlay panel in the admin map. The selected bubble is highlighted (stronger fill and a dark edge) while the panel is open. The panel ends with an **Open place page** link to `#places/<key>` (the place profile); following it closes the sheet.

The panel aggregates all click records with the same target key:
```
<itemType>:<itemId or itemName>
```

For the selected target, the panel shows:
- item name
- item type
- item ID when available
- total tap/click count
- unique user count
- explicit tap count
- navigation-selection count
- last-click timestamp
- recent tap list with short user ID, source, and timestamp

Example: an oak tree clicked four times by three users should show `4 taps` and `3 users`.

Click detail records can come from two sources:
- Explicit `click` events stored in the `clicks` array
- Derived navigation-click events produced by admin from `location.navTarget` changes when location pings include `navTarget.targetLat` and `navTarget.targetLng`

Admin suppresses duplicate derived navigation-click events when a matching explicit click exists for the same user/target near the same time.

## Place report details

Tapping a Reports pin (within about 14 px, 20 on touch) opens `#adminReportDetails` (same sheet style as tap details; one sheet at a time; Escape or the close button closes it and returns focus to the list button that opened it, or to the map when it was opened from a pin). It is headed "Place report: <status>", where the status is one of 'Questioned'; 'Verified'; 'New place'; 'New place, confirmed'; 'Conflicting reports'; 'Reported', with the report type ('Closed'; 'Moved'; 'Name changed'; 'Wrong details'; 'Wrong type'; 'Confirmed open'; 'Missing place'), the outcome ('Accepted'; 'Waiting for more reports'; 'Conflicting, held for review'), reporters nearby, the last-reported time and the Place ID (the place key). Never a person, note or photo. The unplaced count is in the layer note, not the sheet.

## Navigation page

**Page, not overlay.** `#adminNavigation` (like `#adminOverview`, `#adminCommunity` and `#adminBeta`, see "Shell and navigation") is a page-level view: a sibling of the map area inside `.admin-body`, taking the remaining width and scrolling on its own. It never sits on top of the map. While it is shown the whole map area is hidden (`hidden`): the canvas, map controls and legend are not rendered, and the tap details are closed. The canvas does not draw while hidden (a zero-size canvas is skipped); returning to a map view refits the map and the panel inset and redraws.

**Heading.** The page has a heading `<h2 id="adminNavigationTitle" tabindex="-1">Navigation</h2>` and a subtitle (`#adminNavigationSub`) saying what it reflects: "Navigation journeys over the last 30 days (or the chosen time frame, or all history), for all users (or beta users, or user xxxxxxxx). Choose another user, or all users, on the Map." (the last sentence only while a user is selected). The heading and subtitle are outside the re-rendered body, so a refresh does not move focus. Choosing the Navigation link (or arriving by Back/Forward) moves focus to the heading. The subtitle names a selected user with the same short ID as the sidebar chip. Leaving the page for the map hands focus to the Tracks or Heatmap button instead of dropping it to the page body. Clicking the already-active link adds no history entry. An empty window shows "No navigation journeys in this window" (adding "for the selected user" when filtered) in a dashed empty-state card; with the beta filter on and no user selected it reads "No beta user navigation journeys in this window yet. Activity from before beta users were marked isn't counted here." 

**Routing.** See "Shell and navigation" (Routing). Escape closes the open tap or track details only.

**Polish in this sweep.** Page padding is 24 px (12 px on phones); the page title and subtitle give the page a clear hierarchy; on phones the seven summary cards no longer leave an orphan card beside an empty cell (the last card spans both columns). Card labels wrap rather than clip (no horizontal clipping at 320 or 390 px). **Refresh** keeps keyboard focus: the button is disabled while it runs, so focus is handed back to it when the refresh finishes.

## Navigation page content

The **Navigation** link in the rail opens a page (`#adminNavigation`) that shows how navigation journeys trend over time. It uses the same loaded tracking data, the same time-window and beta filters as Overview (and the map's selected user), and the same explicit-over-derived journey rule as the navigation block (see "Navigation journeys").

- **Summary cards:** a row of equal-height cards, each with the figure large and a short one-line label beneath: Started, Completed, Completion rate, Median arrival (median time to arrive), Distance walked, Median detour (ratio) and Detour sample (journeys that have a detour ratio). Each card keeps the full meaning in a screen-reader-only span and in its `title` attribute. Under the cards a visible note says "Started and completed count journeys, not people. Distance includes abandoned walks."
- **Layout:** each chart sits in its own panel with a heading, a left-aligned legend above the chart, the chart and its daily table. On windows at least 1100 px wide the first panel (started, completed and completion rate) spans the full width and the other two sit side by side; below 1100 px the panels stack in one column. The content is centred and capped at 1400 px wide so chart text stays readable.
- **Top destinations, last 7 days:** the first panel, full width, with the visible note "Counted back from now, within the loaded data and selected user." under its heading. Destinations are the navigation targets of journeys that started in the last 7 days, counted back from the current time, within the loaded data and the selected user. Journeys are grouped by destination (the navigation id when present, otherwise the target coordinates rounded to 5 decimal places); up to 5 are shown, ordered by journeys started (most first), ties broken by completed, then name. Each row shows the destination name (taken from the journey's target name; "Unnamed place" when it has none), started, completed, completion rate, and the median time to arrive over completed journeys only ("n/a" when none). A small horizontal bar under the name is scaled to the top destination's started count; it is decorative (`aria-hidden`) and the numbers are the text. With no journeys in that 7-day period the panel shows "No navigation journeys in the last 7 days." The pure function is `topDestinationsThisWeek(journeys, { now, days = 7, limit = 5 })` in `js/navigation-metrics.js`.
- **Started, completed and completion rate by day:** bars for started and completed journeys and a line with a point per day for the completion rate on a 0-100% right axis.
- **Time to arrive by day:** stacked bars for the four buckets (under 5, 5-15, 15-30 and over 30 minutes), with a legend and the visible note "Completed journeys only." (it keeps the two side-by-side charts aligned with the detour panel, which also has a note).
- **Median detour by day:** a line with a point per day and a dashed reference at 1.0, labelled "shortest route". A visible sentence under the heading explains the number using the current median (for example "1.25x means the walk was 25% longer than the shortest route."), or says "No completed walks with a route yet." when there is none.
- **Marks carry text:** every bar and point has an SVG `<title>` with its day and values (for example "2026-10-22: 4 started, 3 completed, 75%"), so a value can be read on hover without reading the table.
- **Daily tables:** the same figures as each chart as real HTML (right-aligned tabular numbers, light rules in the `--line` colour, first column sticky when the table scrolls; each scrollable wrapper is a keyboard-focusable `role="region"` with an `aria-label` such as "Daily figures, scrollable"), so every chart has a text alternative. Each chart is an SVG with `role="img"` and an `aria-label` that summarises the trend. Charts use light gridlines, 12 px axis labels in canvas units, and no animation. Chart marks (rate line and dots, bars) are at least 3:1 against white, and the four time buckets and three trend marks are each distinct.

Days are grouped by the local calendar day on which each journey started, oldest first. A day with only abandoned journeys shows a completion rate of 0% and no median. Days without journeys are not drawn, and an empty window shows a plain sentence instead of empty axes. The trend chart draws on an 840-unit canvas and the other two on a 420-unit canvas, each filling its panel, so labels keep a readable size on desktop; the dashboard is a desk tool, but on a phone the view takes the full width without horizontal page scroll. Cards have a soft shadow and the view keeps bottom padding so the last panel clears the screen edge.

## Data API

### `POST /api/track`
Receives a batch of events from the client. No authentication required.

Location pings report the **raw GPS fix** (`state.rawUserLocation`), not `state.userLocation`. The latter is low-passed and glided for the camera's benefit (see "Camera-facing GPS smoothing" in `spec-data-rendering.md`); the two differ by only a couple of metres, but a heat-map of real visits is built from the readings the device actually gave. `trackedLocation()` in `js/tracker.js` picks the raw fix and falls back to `state.userLocation` when there is none. Each fix is stamped with its arrival time, and a ping repeats it only while it is fresh: a fix more than two location intervals (two minutes) old is not sent again. So once GPS stops delivering fixes the pings stop, instead of repeating the last position with a new timestamp and showing a stationary walker; the next fresh fix is sent at the next minute.

**Request body:**
```json
{
  "events": [
    { "type": "location", "uid": "...", "ts": "ISO8601", "lat": 51.65, "lng": 0.04, "heading": 180, "navTarget": { "id": "T123", "name": "Oak", "type": "tree", "targetLat": 51.66, "targetLng": 0.05 } },
    { "type": "click",    "uid": "...", "ts": "ISO8601", "userLat": 51.65, "userLng": 0.04, "targetLat": 51.66, "targetLng": 0.05, "itemType": "tree", "itemId": "T123", "itemName": "Oak", "source": "map" },
    { "type": "navigation_start", "uid": "...", "ts": "ISO8601", "navId": "T123", "navName": "Oak", "navType": "tree", "targetLat": 51.66, "targetLng": 0.05, "userLat": 51.65, "userLng": 0.04, "routeM": 1200 },
    { "type": "navigation_arrive", "uid": "...", "ts": "ISO8601", "navId": "T123", "targetLat": 51.66, "targetLng": 0.05, "userLat": 51.66, "userLng": 0.05, "walkedM": 1500 },
    { "type": "navigation_end", "uid": "...", "ts": "ISO8601", "navId": "T123", "reason": "arrived", "userLat": 51.66, "userLng": 0.05, "remainingM": 10, "walkedM": 1500 }
  ]
}
```

**Navigation events.** `navigation_start` (a route begins), `navigation_arrive` (the user reaches the target) and `navigation_end` (the route is over, `reason` being `arrived`, `cleared`, `changed` or another short string, at most 30 characters). `routeM` is the shortest walking route from the start fix to the target, `walkedM` the metres walked so far (summed by the client), `remainingM` the metres from the last fix to the target; each is a number of metres or `null` when unknown. A start or arrive without valid target coordinates, and any navigation event without a valid `uid` or `ts`, is dropped; a distance that is negative, not finite or over 1,000,000 m becomes `null`. Events with the same timestamp are read in a fixed order, arrive then end then start, so an end that replaces a journey is never read after the next journey's start. Other fields follow the same rules as the other events.

**Response:** `{ "ok": true, "received": <count>, "stored": <count> }`

**Client batching.** `js/tracker.js` queues events in `localStorage` (newest 500 kept) and sends them together, not one request each: once 20 have built up, every 5 minutes, when the page is hidden (`visibilitychange`) or closed (`pagehide`), and when the device comes back online. A request carries at most 150 events (about 40 KB, inside the 64 KB a `keepalive` request may send); a longer queue goes up as several. A 5xx, 408 or 429 (or no response at all) puts the batch back at the front of the queue, unless consent was withdrawn while it was in flight, when the batch is discarded; any other refusal drops it, since it can never succeed. After a failed upload nothing is sent again until a wait has passed: 30 seconds, doubling with each further failure up to ten minutes. Every trigger above (the count, the timer, hiding or closing the page, coming back online) waits out that time, and the events stay queued meanwhile. A successful upload clears the wait. Withdrawing consent (Settings → Privacy, `setTrackingConsent(false)`) discards the queue, and a flush without consent sends nothing and drops whatever is queued, so events recorded before the withdrawal are never uploaded after it. The location ping itself still samples once a minute, so the dashboard's resolution is unchanged; what moves is when it arrives — a walker's latest position reaches the dashboard up to five minutes late.

**Limits.** The function refuses a body over 256 KB or more than 500 events (413; 500 is what an older client's whole offline queue could hold). Each event is reduced to the fields above — strings truncated, coordinates range-checked and rounded to 5 decimal places (~1 m), anything else dropped — and events dated more than a day ahead or more than 90 days old are discarded. Each client IP may send 600 requests an hour (`TRACK_LIMIT_PER_IP`); beyond that it gets 429 with `Retry-After`. The counters live in 64 small documents (`track-rate/<shard>`, chosen by a hash of the address) so no one document grows with the number of visitors. A phone on the current app sends about 12 requests an hour, so many people can share one carrier or Wi-Fi address before it applies; a refused batch stays in the phone's queue. The cost: every accepted POST also reads and rewrites one small counter document. At launch scale (about 500 phones at once) that is under two POSTs a second spread over 64 documents, so each document is touched about every 30 seconds. Updates are read-modify-write, not atomic, so two simultaneous requests can overwrite each other's increment and the limit undercounts slightly. It is a brake on a script hammering the endpoint, not an exact meter. Even with these counter writes, the store does far fewer writes per walker than the old one-request-per-event client, which batching replaced.

**Beta tagging.** When the request carries a valid community `ff_session` cookie whose account is a current beta member (`betaMember` in `lib/beta-access.js`, spec-community.md "Beta access"), the server marks every event in that batch beta. Rules: the mark is a flag only (no account id, `sub`, email or cookie value is ever stored in tracking data); it is set by the server after sanitising, so a `beta` field in a client's event body is dropped like any unknown field and a client cannot tag itself; it is per event, not per `uid`, because a device can become beta later; anonymous requests, cookies that are invalid or expired, signed-in non-members, revoked members and an unreadable community store all store the events untagged exactly as before (the check never fails or delays the POST). Cost: no cookie means no reads; a signed-in request adds about four to five small community-store reads (account, grant, code, revoke), cached for that request only, and runs after the rate limit so a throttled request skips it. At launch scale that is about 27,000 community-store reads an hour for 500 signed-in phones (500 phones x about 12 requests an hour x about 4.5 reads). If that ever matters, the first lever is a short in-memory membership cache per function instance (a minute or so), which would cut it to about one set of reads per signed-in account a minute at worst. The check is bounded to about 1 second: if the community store stalls, that request's events are stored untagged (one lost tag) and the POST still completes. Cross-origin native requests (the Capacitor apps) send no cookie, so their events are never beta.

### `GET /api/admin/me`
Who is signed in to the dashboard. Needs the `ff_admin` cookie and the `X-Requested-With: admin` header. **200** `{ "signedIn": true, "name": "<display name>" }`; **401** `{ "error": "Unauthorized" }` otherwise. Other methods get 405. Never returns the subject id.

### `POST /api/admin/logout`
Clears the `ff_admin` cookie (`Max-Age=0`). Needs the `X-Requested-With: admin` header (401 without it) so another site cannot sign an admin out. 200 `{ "ok": true }`. The community `ff_session` is untouched. Other methods get 405.

### `GET /api/admin/reports`
Admin only (Bearer password, or the `ff_admin` cookie with `X-Requested-With: admin`; 401 `{error}` otherwise, 405 for other methods, 503 on a store failure), `Cache-Control: no-store`. Answers `{ generatedAt, pins: [{ key, lat, lon, status, st, outcome, n, t }], unplaced, truncated }`: one pin per place target (`place:*`, `new:place:*`; trees are never pinned) from the `admin-reports` blob each snapshot rebuild stores (`adminReportsBlob`, `lib/community-computed.js`; the ledger is not read, and a missing blob is rebuilt once like `admin-stats`). `status` is questioned, verified, new, new-confirmed, conflict or reported (one unresolved report); `st` the report type; `outcome` accepted, pending or conflicting; `n` reporters near the place (the ones the outcome is decided by); `t` last report in ms. The position is the place's own: the target position most reporters saw (a tie goes to the earliest report), so it never depends on read order. A missing place's pin is the reporter's own GPS fix (admin-only; the earliest report's). `null`, empty and out-of-range positions are not accepted (`validateReport` refuses latitude beyond 90 and longitude beyond 180); places the snapshot has no position for are counted in `unplaced`. The blob holds at most 2,000 pins, most recent first, and `truncated` counts the rest. Response: `{ generatedAt, pins, unplaced, truncated }`. Fields are copied by name: no device, account, session, note, photo or report id.

### `GET /api/admin/tracks`
Returns stored events from a recent time window. Requires admin access: the password Bearer, or the `ff_admin` cookie with the CSRF header (see Authentication above).

**Query params:**
- `days` — size of the window in days, counted back from now as a rolling window of `days` x 24 hours (`days=1` is the last 24 hours, not just today's UTC date). Defaults to **30** (the dashboard always sends it: `days=1`, `7`, `30`, `90` or `all`, from the Time frame control). `days=all` reads back to the retention period (a year by default). With `TRACKING_RETENTION_DAYS=0` nothing is deleted, but `days=all` still reads back only a year, so one dashboard request stays bounded.

**Response:** events are packed to fit about six times as many into the response — one table of uids (and of navigation targets) and one short array per event. `js/admin.js` `unpackTrackingEvents()` turns them back into the event objects above (the `navigation` table too, and the `beta` index into `event.beta = true`; a response without it, as from an older server, simply has no marked events); a plain array of events (an older server, a test fixture) is used as it is.
```json
{
  "format": 2,
  "locations": { "v": 2, "type": "location", "uids": ["..."], "targets": [{ "id": "T123", "name": "Oak", "type": "tree", "targetLat": 51.66, "targetLng": 0.05 }],
                 "rows": [[0, 1761562800000, 51.65, 0.04, 180, 0]] },
  "clicks":    { "v": 2, "type": "click", "uids": ["..."],
                 "rows": [[0, 1761562800000, 51.65, 0.04, 51.66, 0.05, "tree", "T123", "Oak", "map"]] },
  "navigation": { "v": 2, "type": "navigation", "uids": ["..."],
                  "rows": [[0, 1761562800000, "T123", "Oak", "tree", 51.66, 0.05, 51.65, 0.04, 1200, null, null, null, "start"]] },
  "meta": { "storeName": "...", "context": "...", "windowDays": 30 }
}
```
**Beta marker.** A packed table (`locations`, `clicks` or `navigation`) carries an optional `"beta": [row indexes]`: the positions in that table's `rows` of events posted by a beta member. The key is left out when no row is beta, so old responses and old admin clients (which ignore it) are unchanged. Unpacking sets `event.beta = true` on those rows and leaves `beta` unset on the rest, so a client filters with `event.beta === true`. Example: `"clicks": { "v": 2, "type": "click", "uids": ["..."], "rows": [[...], [...]], "beta": [1] }` marks the second click only. Stored raw batches hold `"beta": true` on the event; daily files and the admin response use the index table; compaction (merge and repack) and the local NDJSON files keep the mark; events stored before this existed simply have none.

A navigation row is `[uid index, time ms, navId, navName, navType, targetLat, targetLng, userLat, userLng, routeM, walkedM, remainingM, reason, kind]`, where `kind` is `start`, `arrive` or `end` (the event type is `navigation_<kind>`). A location row is `[uid index, time ms, lat, lng, heading, target index or -1]`; a click row is `[uid index, time ms, userLat, userLng, targetLat, targetLng, itemType, itemId, itemName, source]`.

The read goes newest day first, three days at a time, and stops when the window ends (a window of N days reads N+1 UTC days: the oldest is read only to reach its events inside the last N x 24 hours, and events older than that are dropped, so the extra day costs one more day of reads per request; `days=all` reads the retention period untrimmed), after about 7 seconds, or at about 4.5 MB of packed events (Netlify refuses a function response over 6 MB). When it stops early it returns what it has (running out of time before the boundary day is read is still early, because that day holds the end of the window; `partial` is false only when every one of the N+1 days was read), newest first, with `meta.partial: true`, `meta.oldestDay` (the earliest UTC day it reached, which can be that extra boundary day) and `meta.oldestDayIncomplete` (true when it stopped inside that day, by time or size, so only that day's newest events are included); the Overview page then says "Partial … (back to <day>)", adding ", that day only in part" when it is incomplete. On a busy deployment a 30-day request can therefore show fewer than 30 days. If the full-window request still fails with a 5xx, the dashboard retries with `days=7`, then `days=1` (only windows shorter than the one asked for), and the Time frame control shows the window it ended up with; if every attempt fails the login error includes the server's status and message. `meta.windowDays` is `null` when `days=all` was requested. Overview names the active window in its subtitle.

## Storage

The `netlify/functions/track.js` function tries Netlify Blobs first, and automatically falls back to local NDJSON files if Blobs context is unavailable. This means all three run modes use the same function code:

| Run mode | Storage used |
|---|---|
| `node server.js` | `data/tracking/*.ndjson` (server.js runs the same function, which falls back with no Blobs context) |
| `netlify dev` (no linked site) | `data/tracking/*.ndjson` (Blobs fallback in function) |
| `netlify dev` (linked site) | Netlify Blobs, `tracking-<branch>` store |
| Branch deploy / deploy preview | Netlify Blobs, `tracking-<branch>` store |
| Production deploy | Netlify Blobs, `tracking` store |

### Environment isolation

The blob store name is derived from the Netlify `CONTEXT` environment variable, which Netlify sets automatically on every deploy:

| `CONTEXT` value | Store name |
|---|---|
| `production` | `tracking` |
| `deploy-preview` | `tracking-<branch>` |
| `branch-deploy` | `tracking-<branch>` |
| unset (local) | falls back to NDJSON files; the dashboard hides the environment badge (it only names production and previews) |

`<branch>` is the value of the Netlify `BRANCH` env var, lowercased and with non-alphanumeric characters replaced by `-`. This ensures that production data is never mixed with test or preview data, and the production admin dashboard only shows interactions from the production URL.

Users cannot switch environments: the store used is determined entirely by the Netlify deploy context, not by any client-side or user-controlled value.

### Local NDJSON files
Path: `data/tracking/` (gitignored), or `TRACKING_DIR` when set (the local-server test points it at a scratch directory)
- `location.ndjson` — one location event per line
- `click.ndjson` — one click event per line
- `navigation.ndjson` — one navigation event (start, arrive or end) per line

Created automatically on first write.

### Netlify Blobs
The store is laid out by day (`netlify/functions/lib/tracking-store.js`), so a read costs what its window holds, never what the deployment has accumulated:

| Key | Holds |
|---|---|
| `raw/<location\|click\|navigation>/<YYYY-MM-DD>/<ms>_<random>.json` | One POSTed batch, filed under its events' own UTC day (a batch that spans midnight, or an offline queue sent days later, becomes one blob per day). Separate blobs, so concurrent writes never conflict. |
| `daily/<location\|click\|navigation>/<YYYY-MM-DD>.json` | That day's events, packed (same format as the admin response). The `navigation` type holds all three navigation event kinds; events are de-duplicated on merge by type, user, time and `navId`, so a start, arrive and end at the same instant stay separate. |
| `track-rate/<0–63>` | Per-IP request counters for the current hour. |
| `location/<ms>_<random>.json`, `click/…` | The old flat layout (one blob per POST, forever). No longer written; migrated (below). |

An admin read lists only `raw/<type>/<day>/` for the days in its window and reads one daily file per day and type. For each day it lists and reads the raw batches first and the daily file last: compaction writes the daily file before deleting the batches it absorbed, so a run that lands mid-read never drops events from the response. A daily file that fails to read marks that day incomplete (`partial`, `oldestDayIncomplete`) instead of quietly showing only the day's uncompacted batches.

**Compaction.** `netlify/functions/track-compact-scheduled.js` runs every 10 minutes (`netlify.toml`). It lists every raw batch (cheap, since it runs every 10 minutes and so only ever finds the last few minutes' batches plus any that arrived late from an offline queue), and for each day, newest first, reads that day's batches, merges them into the day's daily file, writes it, and only then deletes the batches it absorbed; a batch filed under a day already past the retention period is deleted instead; events are de-duplicated on merge, so a run that dies between the write and the delete never double-counts. A batch that fails to read is left in place for the next run rather than deleted unseen, and a failure reading a day's existing daily file stops the run instead of overwriting the day with only the new events. It then migrates one listing page of the old flat layout per prefix into daily files (by each event's own date) and deletes those blobs, so a long-lived store converts over successive runs without ever listing the whole of it at once. Each run stops at 20 seconds (scheduled functions get 30) and leaves the rest to the next. Between runs, an admin read also merges any raw batches not yet compacted, so nothing is missing from the dashboard while a day is still open. Until the old layout has been fully migrated, the history it holds appears day by day as it converts, oldest first.

**Retention.** Daily files, and any raw batch, older than `TRACKING_RETENTION_DAYS` (default **365**) are deleted by the compaction run. `TRACKING_RETENTION_DAYS=0` keeps everything on disk (nothing is deleted); the dashboard's `days=all` read is still capped at a year (see the admin read above). The period is the owner's decision and should match the privacy page; the default exists so the store does not grow without end.

The local NDJSON fallback has no day layout, so it reads the whole file and filters by each event's own `ts` — fine at local-dev data volumes.

## Netlify routing

`netlify.toml` must include:
```toml
[[redirects]]
  from = "/api/track"
  to   = "/.netlify/functions/track"
  status = 200
  force  = true

[[redirects]]
  from = "/api/admin/reports"
  to   = "/.netlify/functions/admin-reports"
  status = 200
  force  = true

[[redirects]]
  from = "/api/admin/me"
  to   = "/.netlify/functions/admin-me"
  status = 200
  force  = true

[[redirects]]
  from = "/api/admin/logout"
  to   = "/.netlify/functions/admin-logout"
  status = 200
  force  = true

[[redirects]]
  from = "/api/admin/tracks"
  to   = "/.netlify/functions/track"
  status = 200
  force  = true

[[redirects]]
  from = "/api/beta/codes"
  to   = "/.netlify/functions/beta-codes"
  status = 200
  force  = true

[[redirects]]
  from = "/api/beta/redeem"
  to   = "/.netlify/functions/beta-redeem"
  status = 200
  force  = true
```

`admin.html` is resolved as `/admin` by Netlify's default pretty-URL behaviour (strips `.html`).

The native app calls `/api/track` from another origin (its own bundle). The `native-cors` edge function, declared in `netlify.toml` on `/api/*`, grants CORS to the two native WebView origins only; `/api/admin/*` is excluded, so the admin endpoint is never readable cross-origin. See `spec-native.md` § Networking.

## User colour assignment

A person's colour is `colourForUid(uid, palette)` (`js/admin-tools.js`, unit-tested): a 32-bit FNV-1a hash of the uid modulo the fixed 15-colour palette. It depends on the uid alone, so the same person has the same colour on Overview, People, the Users list and the map, whatever order events arrive in and across reloads. Two people can share a colour (15 colours); the short id is always shown beside the dot. On the map the colour is darkened (see Route lines).

## Insights (pure metrics)

`js/admin-insights.js` (global `AdminInsights`, also `require()`able) holds the DOM-free analytics behind the Insights landing page. It loads after `navigation-metrics.js` and `admin-tools.js`, reuses `splitWalks`, `summariseTrack` and `haversineMetres`, and never reads the clock: every time-sensitive call takes `now` (ms). Events with an unreadable `ts` (or no `uid`) are ignored everywhere; days are local calendar days (`YYYY-MM-DD`), so clock changes never skip or repeat a day. Empty input gives empty or zero structures.

- **`comparisonPeriods({windowDays, now})`**: the latest half of the window against the half before it: `current = [now - w/2, now]`, `previous = [now - w, now - w/2)`, `days = w/2` (30 gives 15 and 15; 1 gives 12 h and 12 h). All history (`null`) uses 30 and 30 days. No extra server read. `periodLabel(days)` gives "15 days" for headlines.
- **`peopleSegments({locations, clicks, windowDays, now})`**: `{active, new, returning, periodDays}`, sets of uids for the latest comparison period with the same definitions as `overviewKpis`; drives the People segment preset.
- **`overviewKpis(...)`**: `activePeople`, `newPeople`, `returningShare`, `walks`, `taps`, `journeysCompleted`, `medianWalkMinutes`, each `{value, previous, change, spark}`. `change` is a fraction (0.23 = +23%), `null` when the previous value is 0 or unknown. Active = distinct people with a ping or tap in the period. New = first ever event in the loaded data falls in the period. Returning share = people active in the period whose first event in the loaded data is on an earlier local day than their first in-period event, divided by active people (`null` when nobody). Walks = `splitWalks` sessions (30-minute gap) per person, counted by start time; median walk minutes = median of last-ping minus first-ping over those walks. Taps = clicks. Journeys completed = arrived journeys by arrival time. `spark` is a zero-filled daily series over the loaded days (first to last active day, shared `days` array; empty for `returningShare` and `medianWalkMinutes`).
- **`dailyPeople`**: per day, `newPeople` (the person's first ever active day) and `returningPeople` (active that day, first seen earlier).
- **`activityPunchcard`**: 7 by 24 matrix, weekday Monday = 0, local hour. A cell counts distinct people active in that weekday and hour across the loaded window (a person counts once per slot however many weeks they were active in it). `max` and `busiestSlot {weekday, hour, value}` (`null` when empty; earliest weekday then hour wins ties).
- **`engagementFunnel`**: distinct people at "Opened the app" (any ping, tap or journey), "Tapped a place" (any tap), "Started directions" (any journey), "Arrived" (any arrived journey); `shareOfFirst` is relative to the first step. Steps are counted independently, not as strict subsets.
- **`placeKey` / `topPlaces`**: key is `<itemType or type or "unknown">:<itemId or itemName or "lat,lng">`, identical to `clickTargetKey` in `admin.js`. Ranked by taps (then people, then newest). A journey joins a place when its `navId` (or target id) equals one of the place's tap `itemId`s, otherwise to the nearest place whose latest tap coordinates are within 30 m of the journey target. Each journey joins at most one place.
- **`peopleTable`, `personProfile`, `placeProfile`**: one row per person (first and last seen, active days, walks, summed walk minutes, distance with the 3-minute hop rule, taps, journeys started and arrived, `beta` if any event is beta), newest `lastSeen` first. Profiles add per-day pings and taps, walks, tapped places, journeys (person) or per-day taps, people and the newest 20 taps (place). Unknown person or place gives `null`.
- **`headlineInsights`**: up to four deterministic British English sentences (active-people change, busiest weekday and hour such as "Saturdays around 2pm", most tapped place, share of direction-starters who arrived in tenths), each skipped when its data is missing.

## Security notes

- Admin access needs `ADMIN_SUBJECTS` (and the Auth0 env vars) or `ADMIN_PASSWORD`; there are no defaults, and an empty allowlist admits nobody
- Raw tracking data is never exposed to end users; the admin endpoint requires authentication
- All events contain only anonymous IDs — no PII is stored or returned
- The admin UI never sees a password or token. The sign-in is an HttpOnly, `SameSite=Strict` cookie that script cannot read; cookie requests need `X-Requested-With: admin` (CSRF guard); the allowlist is re-checked on every request, so removing a subject revokes it immediately; the cookie expires after 8 hours. Auth0 is asked for a fresh login each time (`prompt=login`, `max_age=0`)

## Beta page
**Beta** (`#betaBtn`, hash `#beta`) opens the `#adminBeta` page (heading `<h2 id="adminBetaTitle">Beta</h2>`); there is no overlay panel. Entering it loads `GET /api/beta/codes` (admin cookie plus the `X-Requested-With: admin` header); a 401 returns to sign-in with "Admin session expired. Sign in again.", and a failed load shows "Could not load beta codes. Try again." (or the no-connection wording; never raw HTTP numbers) with a **Retry** button.

The page explains: "Each code is for one person. The first account to open its link claims it. Revoking a claimed code removes that person's beta access." Under it the create form, the `role="status"` line (`#adminBetaStatus`) and three sections (labelled regions; headings carry counts once loaded, an empty section says so): **Beta users (N)**, the people who have claimed a code (name from the note, code, "claimed <date>", Copy link, Share link, Revoke); **Open codes (N)**, not claimed yet; **Revoked (N)**, codes that no longer give access (any "claimed <date>" history, then "revoked <date>"; no buttons). A row with a blank note reads "No name". On wide screens Beta users spans the width and Open codes and Revoked sit side by side. The data is the existing list (status `claimed`, `open` or `revoked`, `note`, `claimedAt`, `revokedAt`); no server change.

**Create code** (with a required name in the field whose visible label reads "Name (required)" and placeholder "e.g. Ann", up to 80 characters; the field is `aria-required` and **Create code** stays disabled until the trimmed name is not empty; older codes with a blank note are left as they are) sends `{action:"create", note}`, puts the new code at the top of Open codes, moves focus to that row's **Copy link** button and says "New code a234e: <origin>/beta/a234e" in the status line. The note field and every **Revoke** and **Share link** button stay disabled until the list has loaded (and while a request is running), so a failed load never allows an action that could be misread as success. While a request is pending the list is not rebuilt (controls are only disabled, or marked `aria-disabled` if one has focus), so the focused **Revoke** button stays in the page and keeps focus until the request finishes. While a create is pending the note field is read-only, and a second activation of any control is ignored.

Open and claimed rows have a **Copy link** button that copies `<origin>/beta/<code>` with `navigator.clipboard` and says "Copied <link>"; if the clipboard is unavailable or refuses, the status line shows "Could not copy automatically. Copy this link: <link>". They also have a **Share link** button (`aria-label` "Share link for <code>"); after a create the status line shows the same button next to the new link. Share uses the native share sheet (`navigator.share`) with the title "Epping Forest Finds beta", the text "Join the Epping Forest Finds beta. Let us know what you like, what you don't like, and anything that isn't working." and the link `<origin>/beta/<code>`; the note is internal and is never shared. A cancelled sheet does nothing and shows no error; a missing or failing sheet falls back to Copy link. Row buttons name their code: "Copy link for <code>", "Revoke code <code>" and, once armed, "Confirm revoke code <code>". **Revoke**: the first press turns the button into **Confirm revoke** and the status line asks "Revoke <code>? Press Confirm revoke to be sure…"; pressing any other row's button or Create disarms it. The second press sends `{action:"revoke", code}`; the row moves to Revoked and focus goes to that row's code, never to the page body. After a 503 or a network error the row stays where it was, focus returns to its Revoke button, and the server's text (for 503, "Storage unavailable: nothing was saved. Try again.") or "Could not revoke the code. Try again." is shown. A failed create reads "Could not create a code. Try again." Status text is cleared and set on the next tick so a repeated message is announced again. Notes and codes are written with `textContent`, never as HTML.

The server requires the name (stored and sent as `note`): a create with a name that is empty after trimming is `400` "Add a name for the person this code is for." and nothing is written. Revoking writes its own record (`beta-revoked/<code>`) that a claim can never overwrite; the list shows a code as revoked when that record exists (or an older code record carries `revokedAt`), never an account. Release step: the Auth0 application's Allowed Logout URLs must include `https://<site>/beta/*`, because the beta page's "Use a different account" logs out with a return path that includes the code.

The routes are `GET`/`POST /api/beta/codes` (admin) and `POST /api/beta/redeem`. See `spec/spec-community.md` (Beta access).

## Planned future features

- Per-user route replay (animated playback)
- Export to CSV / GeoJSON
- Date/time filters for click-detail aggregation

## Community verification usage

The **Community** link in the admin navigation opens the Community page (`#adminCommunity`, hash `#community`, heading `<h2 id="adminCommunityTitle">Community</h2>`; entering it loads the figures) of usage numbers for community reports: shown as a grid of stat cards (people reporting (all time, active in the last 24 h / 7 days), report count, trees questioned / verified, new trees (unconfirmed / confirmed), conflicts awaiting review, points awarded) followed by two panels with label/value tables for reports by type and per day for the last 7 days; the cards sit in a responsive grid (two columns on phones). The rebuild and reward-check buttons sit at the top with their result in a `role="status"` line (the only live region inside the page body), and the report links are styled for the light page. While one runs the result line says "Rebuilding…" or "Checking rewards…" and both buttons are disabled. Results are prefixed with the action so one never silently replaces the other's meaning: "Rebuild: Rebuilt from N reports (M trees on the overlay)." / "Reward check: 2 register rewards and 1 issue reward given.", "Reward check: first check done — today's register is now the baseline. No rewards given yet.", "Reward check: nothing new to reward.", and when GitHub could not be asked "Reward check: issue rewards could not be checked (<short reason>)." (the reason is one line cut to about 40 characters, never the raw error); failures read "Rebuild: Could not rebuild the snapshot (500). Try again." and "Reward check: Could not run the reward check (500). Try again." (or "… Check your connection and try again." with no response). After a successful rebuild the figures and the "As of the last snapshot" line are re-fetched and redrawn in place (`#communityFigures`; the buttons and result line are not replaced, so focus stays on the button). The result line is written once, after both steps: if the figures then fail to refresh it reads the success sentence followed by "The figures below could not be refreshed.", so a screen reader hears it once. Only one action runs at a time even if the admin leaves the page and comes back meanwhile: the fresh buttons come up disabled with the progress text, and the result appears when it finishes. A load error shows "Could not load community stats." (the status number is logged to the console, not shown) in `#adminCommunityStatus`, with a **Retry** button outside the replaced body; a 401 from any Community request returns to sign-in with "Admin session expired. Sign in again." Data comes from `GET /api/community/overlay?admin=1` with `Authorization: Bearer <ADMIN_PASSWORD>` (401 otherwise). The figures are worked out by `communityAdminStats` (`netlify/functions/lib/community-consensus.js`) during each snapshot rebuild and stored as `admin-stats`, so opening the page never reads the whole ledger; the page says which snapshot it shows ("As of the last snapshot, …"), normally under an hour old, and **Rebuild snapshot now** refreshes it. Below the figures a **Leaderboard** panel (`.admin-leaderboard`, admin-only) lists the top 50 contributors by all-time points as a `<table>` (caption "Community leaderboard by all-time points", column headers with `scope`, name as the row header) inside a keyboard-focusable scroll region so phones scroll the table, not the page: columns `#`, `Name`, `Points`, `Title` (the community rank name, `RANKS` in `community-points.js`), `Reports`, `Verified`, `Confirmed` and `Register validated` (the `#` column is right-aligned and does not stick; Name and Title are left-aligned, Name on one line), with "Top N of M contributors." (or "M contributors.") above it. Only people with points appear; with none the panel reads "No points yet."; if the leaderboard could not be loaded (the response carries `leaderboard: null` and the usual figures) it reads "Could not load the leaderboard." instead. One row per account: linked devices are merged (as consensus does). A contributor is named by the note on their beta code (including a since-revoked code, and a claim by a since-merged sign-in follows the merge; with several codes the oldest claim wins, then the lower code), otherwise by "Community ID" plus 8 characters of a hash of their account key or device id; raw device ids, account keys and recovery codes are never shown. Ties order by points, then by the account key. It is built by `buildLeaderboard` (`netlify/functions/lib/community-leaderboard.js`) during each snapshot rebuild, stored as `admin-leaderboard` and returned as `leaderboard` in the same `?admin=1` response (so a 401 without admin auth, and **Rebuild snapshot now** refreshes it with the figures). Beta notes are personal data and appear on no public response (the admin `GET /api/beta/codes` also returns them); the public overlay is unchanged. See `spec-community.md`.

Resetting Community data is done by a local script (`scripts/reset-community.js`), not an HTTP endpoint or an admin-panel button. By default it clears the local directory `data/tracking/community/<BRANCH>/`, where `BRANCH` is the environment variable and defaults to `dev`. Production is refused unless `--production` is passed, and every run requires typing `RESET ALL COMMUNITY DATA`.

## Community data deletion
`POST /api/community/delete` (`Authorization: Bearer <ADMIN_PASSWORD>` only; the admin cookie is not accepted, routed in `netlify.toml` and `server.js`) deletes one person's Community data on request; it has no button in the dashboard. See `spec-community.md` (Data deletion) and `docs/community-data-deletion.md`.
