# Closed Alpha Access Specification

Owns who may reach the map application during the closed alpha: the URL split
between the marketing homepage and the app, the shared secret that opens the
app, the edge function that enforces it, and the service-worker changes the
split requires.

It does **not** own the homepage's content or copy — that is
[spec-marketing.md](spec-marketing.md). This spec only supplies the state
(`closed` or `open`) that the homepage's call to action reads.

## 1. Threat model

The alpha is **closed, not secret**. The homepage says plainly what the app is,
the repository is public, and the weekly ledger keeps publishing. The gate has
one job: keep casual visitors, crawlers and search results out of an unfinished
app.

It is explicitly **not** designed to withstand someone determined. A single
shared secret is used by everyone, and it is expected — welcomed — that alpha
users pass the link on. A redeemed beta code (one person per code) is a second,
tracked route to the same cookie; it is an invite, not a new kind of access. That decision makes per-person tokens, revocation lists
and an invite-to-signup mapping unnecessary, and none of them are built.

The native apps (`spec-native.md`) carry the app inside the binary, so the gate
does not apply to them; while the alpha is closed they are distributed only
through TestFlight and Play internal testing.

Two consequences follow from that and are accepted rather than mitigated:

- **Rotating the secret does not evict anyone.** A user who has already loaded
  the app keeps a working offline copy in the service worker cache regardless
  of the gate. Rotation closes the door to new arrivals; it does not remove
  people already inside.
- **The secret travels in a query string**, so it reaches referrer headers,
  browser history and server logs. That is harmless for a value intended to
  spread, but it means the secret must never be treated as confidential or
  reused for anything else.

What the gate **does** guarantee is that the check happens on the server. A
client-side check would still serve the app's HTML to everyone, including
crawlers, and the app would be indexed and appear in search results. The
restriction has to be real even though the secret is shared.

## 2. URL layout

| Path | Serves | Gated |
| --- | --- | --- |
| `/` | Marketing homepage (`index.html`) | No |
| `/nearby`, `/nearby/search`, `/nearby/filter`, `/settings`, `/feedback`, `/community` | The map application's five screens, each its own URL (see spec.md "Routing") | Yes |
| `/app` | Bare redirect (301) to `/nearby` — the app's old entry point, kept working for old links and bookmarks | No (nothing to gate; it carries no content) |
| `/walks` | The walks list (the walks are a beta feature): a rewrite in `netlify.toml` to the generated `walks-index.html`, the app page with the list in its HTML, shown only to beta members (spec-marketing.md § "Walk pages"). On the edge function's `path` list (`/walks`, `/walks/`, `/walks-index.html`, `/walks-index`, `/walks-index/`); the HTML carries walk names, so with the gate off anyone can read them in the source, though none is shown | Yes |
| `/walks/<id>/` | A walk's own URL: a beta feature, so no page is generated (owner decision: walks only for the beta, never in search). `netlify.toml`'s `/walks/:id` and `/walks/:id/` rewrites serve the app shell, where the beta guard shows a non-beta visitor Nearby, not the walk. `robots.txt` Disallows `/walks/`, `X-Robots-Tag: noindex` covers `/walks/*`, and it is not in the sitemap. Not on the gate's path list (`test/alpha-gate.test.js` recognises `/walks/:id` as intentionally public, as the shell carries no walk) | No |
| `/sign/<id>` | A trail sign's QR code: a 302 to `/walks/<id>?from=sign` with no content of its own, so what a visitor sees is the `/walks/<id>` row above (the walk for a beta member, Nearby for everyone else). Not linked or in the sitemap | No |
| `/app.html` | The underlying file every screen path rewrites to | Yes |
| `/nearby/<slug>` | Category pages (spec-marketing.md § "Category pages"), **not** gated — the gate's `path` list names the bare `/nearby`, `/nearby/search` and `/nearby/filter` paths exactly, so a category page nested one segment deeper is never caught by it | No |
| `/places/<town>/`, `/places/<town>/<category>/` | Town pages (owner decision: `/places/**` is public like `/nearby` and `/find`, never behind the alpha gate; `test/alpha-gate.test.js` recognises every `/places` rewrite as intentionally public by pattern, and anything else, e.g. `/walks`, must still be on the gate's path list; spec-marketing.md § "Town pages"); public and indexable, never on the gate's path list (so the empty-category rewrite to `/app.html` for a category with no generated page is public too, as the generated `/nearby/<slug>/` pages are; pinned by `test/town-category-pages.test.js`). Their "Open in the app" buttons go to `/places/<slug>/walks/`, the app's own town page, public like the other town paths | No |
| `/places/<town>/walks/` | A town's walks tab: the app shell, a rewrite to `/app.html` in `netlify.toml` (a beta feature, no generated page). Public like the other `/places/**` paths and never on the gate's path list, but not indexable: `netlify.toml` sends `X-Robots-Tag: noindex`, `robots.txt` Disallows `/places/*/walks/` (`DISALLOWED_PATHS` in `scripts/generate-sitemap.js`) and it is not in the sitemap (spec-marketing.md) | No |
| `/reports/`, `/terms.html`, `/admin` | Unchanged | No |
| `/js/*`, `/css/*`, `/data/*`, `/sw.js`, `/manifest.webmanifest` | Unchanged | No |

### 2.1 Why assets stay ungated

Only the app's HTML entry point is gated. The loose assets stay public for
three reasons:

1. The data is public OpenStreetMap and a public veteran tree register. Gating
   it protects nothing.
2. A gated asset response would be cached by the service worker in place of the
   real file, poisoning the offline caches it exists to fill.
3. Crawlers and link unfurlers need `robots.txt`, `sitemap.xml`, the social
   image and the homepage's CSS without a cookie. Gating those breaks every
   share preview.

The trade is that someone could assemble a working map from the loose assets.
At this stage that is not worth breaking offline caching over.

### 2.2 Why the app is a file, not a directory

`app.html` stays at the repository root. It is **not** moved to `/app/index.html`.

`js/nav.js` registers the service worker with a relative path
(`navigator.serviceWorker.register("sw.js")`), so the worker's scope is the
directory it is served from. At the root that scope is `/`, which is what lets
it cache `/js/*`, `/css/*` and `/data/*`. Moving the app into an `/app/`
directory would collapse that scope to `/app/` and the app would stop working
offline entirely — which is the product.

Each screen path (`/nearby`, `/nearby/search`, `/nearby/filter`, `/settings`, `/feedback`, `/community`) is
therefore a URL, produced by a rewrite, not a folder — all five rewrite to the
same `app.html` at the root (spec.md "Routing"). `/app` is a bare redirect to
`/nearby` kept for old links; it is not itself a rewrite target and carries no
content, so it needs no gate of its own.
The root-scoped service worker must bypass all `/assets/home/` requests before
its cache handling, so returning app users receive independently deployed
marketing assets without an app release.

`manifest.webmanifest`'s `start_url` is `/nearby` so an installed app opens the
map rather than the marketing homepage. `scope` stays at the root, which is
what keeps the installed app able to reach `/js`, `/css` and `/data`.

## 3. The gate

`netlify/edge-functions/alpha-gate.js`, configured for `/nearby`, `/nearby/search`,
`/nearby/filter`, `/settings`, `/feedback`, `/community` and `/app.html`.

### 3.1 Secrets

`ALPHA_SECRETS` — a comma-separated list of currently valid secrets, set as a
Netlify environment variable and documented in `.env.example`.

- Adding a value opens a new phase.
- Removing a value closes that phase to new arrivals.
- **An empty or unset `ALPHA_SECRETS` disables the gate entirely** and the app
  is public. That is how the alpha ends: clear the variable. No deploy, no code
  change, no URL change.

Secrets should be memorable rather than random — they are mailed out, read
aloud and retyped — but they **must not be a word that appears anywhere in the
site's own content**.

`netlify.toml` sets `publish = "."`, so the whole repository is the published
output, and Netlify's secrets scanning fails the build whenever an environment
variable's value is found in it. An on-brand secret is therefore exactly the
wrong instinct: "longhorn" is a pillar heading and an `og:description` on the
homepage, so setting it as the secret breaks every deploy. The first attempt at
this shipped `ALPHA_SECRETS=longhorn` in `.env.example` and did precisely that.

A short phrase with no relation to the marketing copy satisfies both: readable
over the phone, and absent from the published files. The same rule applies in
reverse — once a secret is live, it must not become site copy.

### 3.2 Behaviour

On a request to any of the five screen paths or `/app.html`:

1. No secrets configured → pass through. The app is open.
2. `?k=<value>` matches a configured secret → set the access cookie and
   redirect (302) to the same path **with `k` stripped**, so the secret does
   not sit in the address bar or get bookmarked.
3. Access cookie matches a configured secret → pass through.
4. Otherwise → redirect (302) to `/#signup`, the homepage sign-up form.

A second way to receive the cookie is redeeming a beta code (§3.3): without it a
tester who joined from an invite link would be turned away at the gate.

A redirect, not a rewrite: the homepage and the app are separate URLs now, so
sending an uninvited visitor to the homepage is honest about where they have landed and
keeps the two pages' caches distinct. The target is the `#signup` anchor, the
homepage's sign-up form. The app is now open to everyone (no secrets configured,
so step 1 applies): the homepage's “Open the map” button goes straight to `/nearby`
and no public page mentions invitations or a waitlist (spec-marketing §8).

### 3.3 The cookie

`ef_alpha`, holding the secret that was presented.

`Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`, and `Secure` except on
`localhost`. `HttpOnly` is deliberate: no client script needs to read it, and
it keeps the value out of `js/tracker.js`'s reach.

**Issued by beta redemption too.** `POST /api/beta/redeem` (`netlify/functions/beta-redeem.js`,
helper `netlify/functions/lib/alpha-access.js`) sets the same cookie, with the same
attributes (`Secure` follows the request, as in the sign-in cookies), on a `200` and on the
`409` marked `member: true` (an account that already holds beta access), holding the
**last** secret in `ALPHA_SECRETS` (the newest phase, kept longest). It sets nothing on
`400`, `401`, `404`, `410`, a `409` without `member`, `405` or `503`, and nothing when no
secret is configured (the gate is off). The cookie is `HttpOnly`, so the secret is never
shown to the page. The redeemed code thereby counts as an invite to the phase that was
current at the time.

Because the cookie stores the secret itself rather than a derived token,
removing a secret from `ALPHA_SECRETS` invalidates every cookie issued for it
with no extra bookkeeping.

### 3.4 Local development

`server.js` does not run Netlify edge functions, so **the gate does not exist
in local dev** — every screen path is always served. This is deliberate: it
keeps the e2e suite and `npm run dev` simple, and the gate is a deployment
concern.

The consequence is that the gate cannot be verified by a local run. Exercise it
with `npm run netlify:dev` or on a deploy preview.

## 4. Service worker changes

The URL split breaks two assumptions in `sw.js` that must be fixed in the same
change.

### 4.1 The navigation handler

`sw.js` answered **every** navigation request with the cached
`./index.html` — the app. Left alone, any returning visitor navigating to `/`
would be served the app instead of the new homepage, and the homepage would be
invisible to exactly the people most likely to look.

The handler is now scoped to the app's own routes (`/nearby`, `/nearby/search`,
`/nearby/filter`, `/settings`, `/feedback`, `/community`, `/app.html`). Navigations to anything else
— the homepage, the reports, the terms, `/app` itself — fall through to the
network and are not served from the app cache.

### 4.2 The app shell

`APP_SHELL` precached `"./"`, which after the split resolves to the marketing
homepage. It would have been stored under the app's cache key and served in the
app's place.

`"./"` is removed from `APP_SHELL` and `"./app.html"` added. The homepage is
deliberately **not** precached: it is a network page, it changes independently
of app releases, and it must never be able to satisfy an app navigation.

### 4.3 Cache versions

`APP_CACHE_NAME` must move when this lands, because every returning user needs
the new worker for the navigation fix. Its marker is incremented by
`cache-version-bump.yml` after the relevant change merges to `main`, without
editing the application service-worker file itself. Its app-path filter watches
`app.html`, not `index.html`: the latter is the marketing homepage and must not
invalidate the app cache. Cache versions are never bumped by hand or on a
feature branch.

## 5. Routing

`netlify.toml`:

- An edge function declaration binding `alpha-gate` to each of `/nearby`,
  `/nearby/search`, `/nearby/filter`, `/settings`, `/feedback`, `/community` and to `/app.html`.
- A 200 rewrite from each of those five screen paths to `/app.html`, so every
  pretty URL serves the same file.
- `/app` is a separate 301 redirect to `/nearby` — not a rewrite, and not bound
  to the gate — so old links and bookmarks keep working. It carries
  `force = true`: without it, Netlify's own clean-URL resolution (which tries
  `<path>.html` for an extension-less path) matches `/app` to the static file
  `app.html` on disk before this redirect rule ever runs, serving that file
  directly at a 200 and skipping both the redirect and the gate.

`server.js` mirrors the five rewrites for local dev, serving `app.html` at
each screen path, following the existing `/admin` precedent, and mirrors the
`/app` redirect to `/nearby`. It does **not** mirror the gate (§3.4).

## 6. Search

`scripts/generate-sitemap.js`:

- `/` stays at priority 1.0 and is now the marketing homepage.
- Each of the five screen paths is **not** listed in `sitemap.xml` and **is**
  added to `DISALLOWED_PATHS` in `robots.txt`. A gated path that answers
  crawlers with a redirect to the homepage is a soft-404 signal with nothing to
  gain.
- `/app` carries no entry in either file: it is a bare redirect with no
  content of its own, so there is nothing to allow or disallow.

When the alpha ends, the five screen paths can be removed from
`DISALLOWED_PATHS` — but there is little reason to: the homepage is the page
that should rank, and the app has no indexable content (`/nearby/<slug>` is
the exception — spec-marketing.md § "Category pages" — and is never
disallowed; the three `/nearby...` entries in `DISALLOWED_PATHS` carry a
trailing `$` for exactly this reason — see spec-marketing.md § "Category
pages").

## 7. Testing

- **Unit** — `test/beta-access.test.js` proves a cookie issued by beta redemption is
  accepted by the real gate handler, uses the last secret, follows the request's
  scheme, is absent with no secrets and on every refusal.
  `test/alpha-gate.test.js` runs the edge function's default handler
  with a `Request` and checks every branch in §3.2, the cookie's attributes, a
  rotated secret locking out its old cookies, and that every app route in
  `netlify.toml` is in the gate's `config.path`. The module is ES syntax; Node
  imports it dynamically, so no shared module or copy is needed.
  The sign-up endpoint's validation and bot checks are in
  `test/subscribe.test.js`.
- **E2E** — the suite runs against `server.js`, where the gate is absent, so
  specs navigate to the screen paths directly. `test/e2e/helpers.js` defaults
  to `/nearby`, the app's entry point.
- **Sitemap** — `test/sitemap.test.js` asserts each of the five screen paths is
  absent from the sitemap and present in the robots disallow list, and that
  `/app` is in neither.

The unit suite exercises the gate's logic; the e2e suite still cannot see it
(§3.4). Netlify's runtime is not reproduced locally, so **a deploy preview remains
the end-to-end check**: the four branches in §3.2 — no secret configured, a valid
`?k=`, a returning cookie, and an uninvited visitor.

The beta-redeem cookie (§3.3) also needs the deploy preview: open an invite link on a
preview with `ALPHA_SECRETS` set, sign in, redeem, and confirm `/nearby` opens without `?k=`.
