/**
 * /find/<slug>/ business pages, /find/events/, /nearby/events/ and the business listing
 * on category pages. See spec/spec-marketing.md section 6.6/6.7.
 */

const path = require("node:path");
const fs = require("node:fs");
const { test, expect } = require("@playwright/test");

const {
  loadWaterFeatures,
  nearestWithinWalkingRadius,
} = require("../../scripts/generate-find-pages.js");
const { loadAppRules } = require("../../scripts/report/map-inventory.js");
const { escapeHtml } = require("../../scripts/lib/html-template.js");
const businessIndex = require("../../data/business-slugs.json");
const {
  gotoAndWaitForMap,
  skipOnboarding,
  setup,
  settleMapIconsAndDraw,
  tapCanvasPoint,
  denyGeolocationUnlessGranted,
  mockCowApi,
  waitForUiToSettle,
} = require("./helpers");

const REPO_ROOT = path.join(__dirname, "..", "..");

// A real, data-driven example rather than a hardcoded name that could close or be renamed --
// the nearest the e2e suite comes to a fixture for the 1,500+ generated business pages. Picked
// with a real address so the "Nearby" list and distance copy have something to assert on, and
// picked nearest-first (same ranking generate-find-pages.js itself uses) so it's guaranteed to
// actually appear in /nearby/pubs/'s now walking-radius-filtered static list below -- an
// arbitrary pub could be outside Epping Forest's walkable radius of High Beach entirely.
const EXAMPLE_PUB = nearestWithinWalkingRadius(
  businessIndex.entries.filter((e) => e.key === "pubs" && e.address),
  (e) => ({ latitude: e.lat, longitude: e.lon })
)[0].item;

// trees/ponds_streams/nature are outside the business index above (spec-marketing.md § 6.6's
// "trees/water get a different kind of list" carve-out) -- a real named water feature instead,
// the same way EXAMPLE_PUB is a real business, not a hardcoded name. Nearest-first for the same
// reason as EXAMPLE_PUB above -- the water list is now walking-radius-filtered too.
const EXAMPLE_WATER = nearestWithinWalkingRadius(loadWaterFeatures(loadAppRules(), REPO_ROOT), (w) => w)[0].item;

// A second example, picked for carrying the optional fields that are only ever shown when the
// source data actually has them (spec-marketing.md § 6.7) -- opening hours and a phone number --
// so the tests below exercise real content, not placeholders.
const EXAMPLE_WITH_HOURS = businessIndex.entries.find(
  (e) => e.openingHours && e.phone && e.lat != null
);

const ROYAL_PUB = businessIndex.entries.find((e) => e.key === "pubs" && e.royal && e.lat != null);

test("a pub royal history uses the shared monarch box and portrait before and after boot", async ({ browser, baseURL, page }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const staticPage = await context.newPage();
  await staticPage.goto("/find/" + ROYAL_PUB.slug + "/");
  const staticRoyal = staticPage.locator("#inspectorBody [data-town-royal]");
  await expect(staticRoyal).toContainText(ROYAL_PUB.royal.fact);
  await expect(staticRoyal.locator(".town-royal-year")).toHaveText(ROYAL_PUB.royal.figure);
  const staticSources = staticPage.locator("#inspectorBody .sources-block");
  await expect(staticPage.locator("#inspectorBody .sources-heading")).toHaveText("Sources");
  for (const source of ROYAL_PUB.royal.sources) {
    const link = staticSources.getByRole("link", { name: new RegExp(source.label) });
    await expect(link).toHaveAttribute("href", source.url);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
  }
  await expect(staticRoyal.locator("img").first()).toHaveAttribute("src", new RegExp(ROYAL_PUB.royal.icon.replace("monarch-", "") + "\\.png$"));
  await context.close();

  await skipOnboarding(page);
  await gotoAndWaitForMap(page, "/find/" + ROYAL_PUB.slug + "/");
  await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);
  const liveRoyal = page.locator("#inspectorBody [data-town-royal]");
  await expect(liveRoyal).toContainText(ROYAL_PUB.royal.fact);
  await expect(liveRoyal.locator(".town-royal-year")).toHaveText(ROYAL_PUB.royal.figure);
  await expect(liveRoyal.locator(".tree-history-badge")).toBeVisible();
  const liveSources = page.locator("#inspectorBody .sources-block");
  await expect(page.locator("#inspectorBody .sources-heading")).toHaveText("Sources");
  expect(await liveSources.evaluate((el) => el === el.parentElement.lastElementChild), "Sources is the last section of the page").toBe(true);
  for (const source of ROYAL_PUB.royal.sources) {
    const link = liveSources.getByRole("link", { name: new RegExp(source.label) });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", source.url);
    await expect(link).toHaveAttribute("rel", /noopener/);
  }
});
test.describe("generated find/nearby pages", () => {
  // The category and business pages are gitignored build output, written once by global-setup.js.

  test.describe("no-JS render matches the JS render", () => {
    // Reads the content both renders share -- heading, type line and each Nearby card's name,
    // footer and direction arrow -- from whatever is in #inspectorBody, so the same reader serves
    // the static DOM (JS disabled) and the live one. Static category links are intentionally
    // replaced by the live filter rail once JS boots.
    const readInspector = (page) =>
      page.evaluate(() => {
        const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
        const body = document.querySelector("#inspectorBody");
        return {
          title: text(document.querySelector("#inspectorTitle")),
          type: text(document.querySelector("#inspectorType")),
          openGroup: body.querySelector(".rail-peek:not([hidden])")?.dataset.railPeek || "",
          icons: [...body.querySelectorAll(".rail-strip .rail-ico")].map((el) => el.getAttribute("aria-label")),
          chips: [...body.querySelectorAll(".rail-peek-chips .rail-chip")].map((el) => ({
            // The visible label only: the static page's visually hidden " (shown)" stands in for aria-pressed.
            label: text(el.querySelector(":scope > span:not(.rail-chip-state)")),
            on: el.classList.contains("is-on"),
            // What assistive tech announces: the live chip's pressed state, the static chip's "(shown)" text.
            announcedOn: el.tagName === "BUTTON" ? el.getAttribute("aria-pressed") === "true" : Boolean(el.querySelector(".rail-chip-state")),
            tag: el.tagName,
          })),
          cards: [...body.querySelectorAll(".nearest-item")].map((card) => ({
            name: text(card.querySelector(".nearest-name")),
            meta: text(card.querySelector(".nearest-meta")),
            angle: parseFloat(card.querySelector(".nearest-arrow")?.style.transform.match(/rotate\((-?[\d.]+)deg\)/)?.[1]),
          })),
        };
      });

    for (const landing of ["/nearby/pubs/", "/nearby/nature/"]) {
      test(`${landing}: the static page's heading, type line, chips and nearest cards are the ones the live Nearby screen renders`, async ({ browser, baseURL, page }) => {
        const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
        const noJsPage = await context.newPage();
        await noJsPage.goto(landing);
        const staticRender = await readInspector(noJsPage);
        await context.close();
        expect(staticRender.cards.length).toBeGreaterThan(0);

        // The generated page is the page for someone without the walks beta (the beta answer is per person, so it cannot know), so the live
        // screen it is compared with has the beta off too.
        await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
        await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) }));
        await gotoAndWaitForMap(page, landing);
        await expect.poll(() => page.evaluate(() => state.userLocation && state.userLocation.isDefault === true)).toBe(true);
        // The landing keeps its server-rendered list until a real fix (_serverRenderedNearbyList),
        // so force the live renderer to run against the same High Beach stand-in the static page used.
        await page.evaluate(() => {
          _serverRenderedNearbyList = false;
          selectOverview();
          updateOverviewDirectionArrows();
        });
        const liveRender = await readInspector(page);

        expect(liveRender.title).toBe(staticRender.title);
        expect(liveRender.type).toBe(staticRender.type);
        // The open card, its chips and each group's count read the same before and after boot; only the
        // controls change, from links to buttons.
        expect(staticRender.chips.length).toBeGreaterThan(0);
        expect(staticRender.chips.every((chip) => chip.tag === "A")).toBe(true);
        expect(liveRender.chips.every((chip) => chip.tag === "BUTTON")).toBe(true);
        expect(liveRender.openGroup).toBe(staticRender.openGroup);
        expect(liveRender.icons).toEqual(staticRender.icons);
        expect(liveRender.chips.map(({ label, on }) => ({ label, on }))).toEqual(staticRender.chips.map(({ label, on }) => ({ label, on })));
        // The static chip announces "shown" exactly when the live chip is pressed.
        expect(liveRender.chips.map(({ announcedOn }) => announcedOn)).toEqual(staticRender.chips.map(({ announcedOn }) => announcedOn));
        expect(staticRender.chips.map(({ announcedOn }) => announcedOn)).toEqual(staticRender.chips.map(({ on }) => on));
        expect(liveRender.cards.map(({ name }) => name)).toEqual(staticRender.cards.map(({ name }) => name));
        expect(liveRender.cards.map(({ meta }) => meta)).toEqual(staticRender.cards.map(({ meta }) => meta));
        staticRender.cards.forEach((card, i) => {
          expect(Math.abs(card.angle - liveRender.cards[i].angle), `arrow angle for ${card.name}`).toBeLessThan(0.5);
        });
      });
    }
  });

  test.describe("raw HTML, no JS required", () => {
    test("a category page's real content is server-rendered: count-prefixed title and a linked list of every place in it", async ({ request }) => {
      const response = await request.get("/nearby/pubs/");
      expect(response.ok()).toBe(true);
      const html = await response.text();

      expect(html).toMatch(/<title>\d[\d,]* Pubs &amp; [Bb]ars near Epping Forest \| Epping Forest Finds<\/title>/);
      // The same .nearest-item card the live Nearby list renders (css/map-ui.css), not a plain
      // browser-default-styled <ul> that then visibly restyled itself the instant JS booted.
      expect(html).toContain('class="nearest-list"');
      expect(html).toContain(`class="nearest-item" href="/find/${EXAMPLE_PUB.slug}/"`);
      expect(html).toContain('class="filter-rail nearby-category-nav" aria-label="Filter nearby places"');
      // Food's card is open in the first HTML, with Pubs & bars as the current, pressed chip.
      expect(html).toContain('data-rail-peek="food"');
      expect(html).toContain('<a class="rail-chip is-on" href="/nearby/pubs/" aria-current="page">');
      expect(html).toContain('<a class="rail-chip" href="/nearby/cafes/">');
      expect(html).toContain('<h3 id="nearbyResultsHeading" class="sr-only">Pubs &amp; bars nearby</h3>');
      expect(html).not.toContain("all-nearby");
    });

    test("the trees category page opens the Nature card with Trees current and links onward to cows", async ({ request }) => {
      const html = await (await request.get("/nearby/trees/")).text();
      expect(html).toContain('data-rail-peek="nature"');
      expect(html).toContain('<a class="rail-chip is-on" href="/nearby/trees/" aria-current="page">');
      expect(html).toContain('<a class="rail-chip" href="/nearby/cows/">');
    });

    test("/nearby/trees/ server-renders a real nearest-tree list, and /nearby/ponds-streams/ a real water list", async ({ request }) => {
      const trees = await (await request.get("/nearby/trees/")).text();
      // The same .nearest-item card every other category's business list uses, each linking to
      // the app's own #tree= deep link (same mechanism as #water=/#place=) since a veteran tree
      // has no /find/<slug>/ page of its own to link to.
      expect(trees).toMatch(/class="nearest-item" href="\/nearby\/trees\/#tree=r[a-z0-9]+"/);

      const water = await (await request.get("/nearby/ponds-streams/")).text();
      expect(water).toContain(
        `class="nearest-item" href="/nearby/ponds-streams/#water=${encodeURIComponent(EXAMPLE_WATER.key)}"`
      );
      expect(water).toContain(`<span class="nearest-name">${escapeHtml(EXAMPLE_WATER.name)}</span>`);

      // The combined "nature" group page gets no species breakdown either, and merges trees and
      // water into the one real nearest-item list (natureNearestListHtml, scripts/generate-find-pages.js) --
      // the same per-filter radius-or-nearest-3 computation overviewItemsForActiveFilter()
      // (js/app.js) does live, so it reads as mostly trees here too, matching what JS shows a
      // moment later rather than disagreeing with it.
      const nature = await (await request.get("/nearby/nature/")).text();
      expect(nature).toMatch(/class="nearest-item" href="\/nearby\/trees\/#tree=r[a-z0-9]+"/);
    });

    test("/nearby/nature/'s static nearest-item list is the exact same items, in the exact same order, still on screen once JS boots with no location fix", async ({ page, request }) => {
      const staticHtml = await (await request.get("/nearby/nature/")).text();
      const staticKeys = [...staticHtml.matchAll(/href="\/nearby\/(?:trees\/#tree|ponds-streams\/#water)=([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
      expect(staticKeys.length).toBeGreaterThan(0);

      await gotoAndWaitForMap(page, "/nearby/nature/");
      await expect.poll(() => page.evaluate(() => state.userLocation && state.userLocation.isDefault === true)).toBe(true);
      // The landing keeps its server-rendered list until a real fix (_serverRenderedNearbyList), so
      // what is on screen is the static markup itself, read back from the links it carries.
      const onScreenKeys = await page.locator("#inspectorBody .nearest-item").evaluateAll(
        (els) => els.map((el) => decodeURIComponent(el.getAttribute("href").replace(/^.*#(?:tree|water)=/, "")))
      );

      expect(onScreenKeys).toEqual(staticKeys);
    });

    test("bare /nearby's server-rendered tree list is the same nearest trees the live Nearby screen computes for a no-fix visit, in the same order", async ({ page, request }) => {
      const staticHtml = await (await request.get("/nearby")).text();
      // Forest-wide top-level screens share one fixed header title, the same one the live app shows.
      expect(staticHtml).toMatch(/<h[12] id="inspectorTitle">Epping Forest Finds<\/h[12]>/);
      expect(staticHtml).toContain('<span class="nearby-summary-sentence">Showing these within a 5 min walk of High Beach</span>');
      // No walking-radius chip exists: the header's action slot ships empty.
      expect(staticHtml).toContain('<span id="inspectorHeaderAction" class="inspector-header-action" hidden></span>');
      const staticKeys = [...staticHtml.matchAll(/href="\/nearby\/trees\/#tree=([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
      expect(staticKeys.length).toBeGreaterThan(0);

      // Cows and events are not in the static list (cows are live-only, events are time-bound --
      // renderNearbyIndexPage, scripts/generate-find-pages.js), so the live list reflows once it
      // boots. The comparison is against the live tree entries alone, uncapped by the 10-item
      // cap that the visible list shares with cows, so it is the same trees, not the same screen.
      // Bare /nearby is not a landing-page arrival (isLandingPageArrival, js/router.js), so a fresh
      // profile gets the first-visit location card (boot does not wait for it). skipOnboarding starts
      // the profile with onboarding already done, as the /find/ tests do.
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, "/nearby");
      await expect.poll(() => page.evaluate(() => state.userLocation && state.userLocation.isDefault === true)).toBe(true);
      const liveKeys = await page.evaluate(
        (count) => overviewItemsForActiveFilter()
          .filter((entry) => entry.kind === "tree")
          .slice(0, count)
          .map((entry) => treeHashKey(entry.item)),
        staticKeys.length
      );
      expect(staticKeys).toEqual(liveKeys);
    });

    test("bare /nearby shows the tree list, and no JS-only controls, with JavaScript disabled", async ({ browser, baseURL }) => {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeHidden();
      // The rail is the filter control: its group icons are links, and nothing dead (no Map setup button) sits by the heading.
      await expect(page.locator("#inspectorBody .filter-rail .rail-ico").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Map setup" })).toHaveCount(0);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await context.close();
    });

    test("bare /nearby has no Map setup link in the rail once the app boots, and no Map setup button by the heading", async ({ page }) => {
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, "/nearby");
      await expect(page.locator("#inspectorBody .filter-rail").getByRole("button", { name: "Map setup" })).toHaveCount(0);
      await expect(page.locator(".inspector-title-section").getByRole("button", { name: "Map setup" })).toHaveCount(0);
    });

    test("bare /nearby's list is never swapped for the empty placeholder while JavaScript boots", async ({ page }) => {
      await skipOnboarding(page);
      // Any frame where the inspector shows the "Use your location to list..." placeholder is the
      // flicker the static index exists to prevent, so record it from the first mutation onward.
      await page.addInitScript(() => {
        window.__sawNearbyPlaceholder = false;
        new MutationObserver(() => {
          if (document.querySelector("#inspectorBody .empty")) window.__sawNearbyPlaceholder = true;
        }).observe(document, { subtree: true, childList: true });
      });
      await gotoAndWaitForMap(page, "/nearby");
      await expect.poll(() => page.evaluate(() => state.userLocation && state.userLocation.isDefault === true)).toBe(true);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      expect(await page.evaluate(() => window.__sawNearbyPlaceholder)).toBe(false);
    });

    test("the top-level nav is real links that work with JavaScript disabled", async ({ browser, baseURL }) => {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      await page.goto("/nearby");
      const hrefs = await page.locator("nav.inspector-actions > a").evaluateAll((els) => els.map((el) => el.getAttribute("href")));
      expect(hrefs).toEqual(["/nearby", "/nearby/search", "/settings", "/community"]);
      await page.locator("#settingsToggle").click();
      await expect(page).toHaveURL(/\/settings$/);
      await context.close();
    });

    test("a category page's category heading, its type line, and the consent banner's lead phrase are server-rendered and match what JS shows once it boots -- no generic placeholder title, no separate generic lead sentence or \"Showing things near High Beach\" paragraph", async ({ page, request }) => {
      const staticHtml = await (await request.get("/nearby/pubs/")).text();
      expect(staticHtml).not.toContain(">Epping Forest Finds</h2>");
      // The generic lead sentence survives only in the SEO <meta name="description">, not as a
      // second, redundant paragraph in the visible body -- pubs already has a real itemized list.
      expect(staticHtml).not.toMatch(/<p>Find all [\d,]+ pubs/);
      expect(staticHtml).not.toContain("Showing things near High Beach");
      expect(staticHtml).toContain('<h1 id="inspectorTitle">Pubs &amp; bars</h1>');
      expect(staticHtml).toContain('<h3 id="nearbyResultsHeading" class="sr-only">Pubs &amp; bars nearby</h3>');
      expect(staticHtml).toMatch(/<img class="app-icon title-icon title-sign" src="data\/icons\/epping-forest-sign\.png"/);
      expect(staticHtml).toContain('<p id="inspectorType" class="type"></p>');
      const line = "Showing pubs, nearest first to High Beach";
      expect(staticHtml).toContain(`<span class="nearby-summary-sentence">${line}</span>`);
      expect(staticHtml).toContain(
        "Enable location to get walking directions and see what's near pubs and bars. <a href=\"/terms.html\""
      );

      await gotoAndWaitForMap(page, "/nearby/pubs/");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);
      await expect(page).toHaveTitle(/<title>([^<]*)<\/title>/.exec(staticHtml)[1].replace(/&amp;/g, "&"));
      await expect(page.locator("#inspectorTitle")).toHaveText("Pubs & bars");
      await expect(page.locator("#inspectorType")).toHaveText("");
      await expect(page.locator("#inspectorBody .nearby-summary")).toHaveText(line);
      await expect(page.locator("#inspectorTitleEmoji img.title-icon")).toBeVisible();
    });

    test("a business page's real content is server-rendered: unique title, LocalBusiness JSON-LD, address and a real nearby list", async ({ request }) => {
      const response = await request.get(`/find/${EXAMPLE_PUB.slug}/`);
      expect(response.ok()).toBe(true);
      const html = await response.text();

      expect(html).toContain(`<title>${EXAMPLE_PUB.name}`);
      expect(html).toMatch(/"@type":"BarOrPub"/);
      expect(html).toContain(EXAMPLE_PUB.address);
      expect(html).toMatch(/<link rel="canonical" href="https:\/\/www\.eppingforestfinds\.uk\/find\/[a-z0-9-]+\/">/);
      // Up-links to its own category pages, not a dead end.
      expect(html).toContain('href="/nearby/pubs/"');
      expect(html).toContain('href="/nearby/food/"');
    });

    test("a business page's consent banner names that place in its lead phrase, server-rendered and still on screen once JS boots -- not the generic app-wide copy", async ({ page, request }) => {
      const staticHtml = await (await request.get(`/find/${EXAMPLE_PUB.slug}/`)).text();
      expect(staticHtml).toContain(
        `<p id="consentBannerText">Enable location to get walking directions and see how far you are from ${escapeHtml(EXAMPLE_PUB.name)}. <a href="/terms.html"`
      );
      expect(staticHtml).not.toContain("Shows nearby finds and their distance from you");

      // Unlike /find/events/, a business page is a landing-page arrival (isLandingPageArrival,
      // js/app.js), so the combined consent card shows live with this same server-rendered copy.
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect(page.locator("#consentBanner .consent-banner-copy")).toContainText(
        `Enable location to get walking directions and see how far you are from ${EXAMPLE_PUB.name}`
      );
    });

    test("a business page's optional fields render server-side when the source data has them: opening hours and a tel: phone link", async ({ request }) => {
      const response = await request.get(`/find/${EXAMPLE_WITH_HOURS.slug}/`);
      expect(response.ok()).toBe(true);
      const html = await response.text();

      // The detail rows carry no field name: the value says what it is (detailsHtml, labels: false).
      expect(html).toContain(`<dd>${EXAMPLE_WITH_HOURS.openingHours}</dd>`);
      expect(html).toContain(`href="tel:${EXAMPLE_WITH_HOURS.phone}"`);
      // Distances (the Nearby list, the trees/cows links) are computed from the site's own data,
      // not fetched from OpenStreetMap, so nothing on the page credits it as a source for them.
      expect(html).not.toContain("OpenStreetMap");
    });

    test("/nearby/events/ and /find/events/ both render real event content, distinct from each other", async ({ request }) => {
      const nearbyEvents = await (await request.get("/nearby/events/")).text();
      const findEvents = await (await request.get("/find/events/")).text();

      expect(nearbyEvents).toMatch(/<title>\d+ Events near Epping Forest \| Epping Forest Finds<\/title>/);
      expect(nearbyEvents).toContain('href="/find/events/"');

      expect(findEvents).toMatch(/<title>Events near Epping Forest \| Epping Forest Finds<\/title>/);

      // Not a copy-pasted pair of pages: /find/events/ carries each event's own description,
      // which /nearby/events/'s deliberately brief title-and-date list does not.
      expect(nearbyEvents).not.toBe(findEvents);
    });
  });

  test.describe("the live app", () => {
    test("/nearby/nature/ shows the nature subcategory rail once JS boots", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/nature/");
      const body = page.locator("#inspectorBody");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);
      await expect(body.locator('[data-rail-sub="trees"]')).toHaveCount(1);
      await expect(body.locator('[data-rail-sub="ponds_streams"]')).toHaveCount(1);
    });

    test("/nearby/pubs/ never slides its server-rendered list in from the side while booting without a location fix", async ({ page }) => {
      // Recorded from before any script runs, so a slide-in during boot cannot be missed. The
      // entrance is the `entering` class triggerInspectorEntry() (js/app.js) puts on #inspector.
      await page.addInitScript(() => {
        window.__inspectorEntrances = 0;
        new MutationObserver((records) => {
          for (const record of records) {
            if (record.target.id === "inspector" && record.target.classList.contains("entering")) window.__inspectorEntrances += 1;
          }
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"] });
      });
      await gotoAndWaitForMap(page, "/nearby/pubs/");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);
      await expect.poll(() => page.evaluate(() => state.userLocation && state.userLocation.isDefault === true)).toBe(true);
      expect(await page.evaluate(() => window.__inspectorEntrances)).toBe(0);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    });

    test("asking for location from a /nearby/<slug>/ landing keeps the list and adds a finding-your-location line above it", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/pubs/");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);
      // A request that never answers, so the line stays on screen to be asserted.
      await page.evaluate(() => {
        navigator.geolocation.getCurrentPosition = () => {};
        locateUser({ initial: false });
      });
      await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    });

    test("a late data refresh keeps the finding-your-location line above the list while the location request is pending", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/pubs/");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);
      await page.evaluate(() => {
        navigator.geolocation.getCurrentPosition = () => {};
        locateUser({ initial: false });
      });
      await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
      // What a dataset or tree chunk arriving late does: ask Nearby to draw itself again.
      await page.evaluate(() => { selectOverview(); });
      await page.waitForTimeout(700);
      await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    });

    test("refusing location on a /nearby/<slug>/ landing restores the default High Beach list", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/pubs/");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);
      await page.evaluate(() => {
        navigator.geolocation.getCurrentPosition = (_ok, error) => error({ code: 1, message: "User denied" });
        locateUser({ initial: false });
      });
      await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      expect(await page.evaluate(() => state.userLocation && state.userLocation.isDefault === true)).toBe(true);
    });

    test("/nearby/events/ boots pre-filtered to Events, the same way every other /nearby/<slug> page does", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/events/");
      await expect.poll(() => page.evaluate(() => isSubfilterActive("events"))).toBe(true);
    });

    test("a category landing URL stays put while its filtered Nearby list refreshes", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/pubs/");
      await expect.poll(() => page.evaluate(() => isSubfilterActive("pubs"))).toBe(true);
      await expect.poll(() => page.evaluate(() => window.location.pathname + window.location.search)).toBe("/nearby/pubs/");
    });

    test("/find/<slug>/ boots the real app with that exact business already selected and shown", async ({ page }) => {
      // routeValueFromLocation (js/router.js) resolves /find/<slug>/ to the same place through the
      // ordinary "landmark" selection route applySelectionFromHash already applies at boot for
      // any other deep link (#tree=..., #place=...) -- no separate anchoring mechanism needed.
      //
      // Like /nearby/<slug>/, a /find/<slug>/ business page is a landing-page arrival
      // (isLandingPageArrival, js/router.js): a fresh profile is not treated as a first run, and boot
      // does not wait on the non-blocking location card. skipOnboarding, here and on the /find/ tests
      // below, starts the profile with onboarding already done.
      await skipOnboarding(page);
      const staticHtml = await (await page.request.get(`/find/${EXAMPLE_PUB.slug}/`)).text();
      const servedTitle = /<title>([^<]*)<\/title>/.exec(staticHtml)[1].replace(/&#39;/g, "'").replace(/&amp;/g, "&");
      await gotoAndWaitForMap(page, `/find/${EXAMPLE_PUB.slug}/`);

      await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);
      const selected = await page.evaluate(() => ({ type: state.selected.type, findSlug: state.selected.item && state.selected.item.findSlug }));
      expect(selected.type).toBe("landmark");
      expect(selected.findSlug).toBe(EXAMPLE_PUB.slug);
      await expect(page).toHaveTitle(servedTitle);
      await expect(page.locator("#inspectorTitle")).toHaveText(EXAMPLE_PUB.name);
      await expect(page.locator("#inspectorBody > .place-detail")).toHaveClass(/place-detail--landmark/);
    });

    // A host that serves /find/<slug> without redirecting to the slash form. A place sharing its name with another
    // has a served title only the build can write (it says where it is), so losing it shows.
    test("/find/<slug> without a trailing slash keeps the page's served title once the place is selected", async ({ page }) => {
      const titleOf = (slug) => /<title>([^<]*)<\/title>/.exec(fs.readFileSync(path.join(REPO_ROOT, "find", slug, "index.html"), "utf8"))[1]
        .replace(/&#39;/g, "'").replace(/&amp;/g, "&");
      const namesake = businessIndex.entries.find((e) => e.lat != null && titleOf(e.slug).startsWith(`${e.name}, `));
      const servedTitle = titleOf(namesake.slug);
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, `/find/${namesake.slug}`);

      await expect.poll(() => page.evaluate(() => state.selected && state.selected.item && state.selected.item.findSlug)).toBe(namesake.slug);
      await expect(page.locator("#inspectorTitle")).toHaveText(namesake.name);
      await expect(page).toHaveTitle(servedTitle);
    });

    test("the live inspector shows the same opening hours and phone tel: link as the static page", async ({ page }) => {
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, `/find/${EXAMPLE_WITH_HOURS.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);

      const body = page.locator("#inspectorBody");
      await expect(body).toContainText(EXAMPLE_WITH_HOURS.openingHours);
      await expect(body.locator(`a[href="tel:${EXAMPLE_WITH_HOURS.phone}"]`)).toHaveCount(1);
    });

    test("the live inspector shows headed Nearby and Related sections, linking to the business's own category/group and the nearest tree, with the walk-radius card inside Nearby", async ({ page }) => {
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);

      const body = page.locator("#inspectorBody");
      await expect(body.locator('h3.detail-section-heading:has-text("Nearest")')).toHaveCount(1);
      await expect(body.locator('h3.detail-section-heading:has-text("Related")')).toHaveCount(1);
      // Category/group links are the same .nearest-item card as the nearest-tree/cow entries, not
      // a different pill style -- one consistent list under each heading.
      await expect(body.locator('a.nearest-item[href^="/nearby/pubs/"][href*="#near="]')).toHaveCount(1);
      await expect(body.locator('a.nearest-item[href^="/nearby/food/"][href*="#near="]')).toHaveCount(1);
      // Carries the business's own position via the near= hash (see the dedicated test below) and the
      // reader's walking radius as ?radius=, so these match on the category path and the hash rather than an exact href.
      await expect(body.locator('a.nearest-item[href^="/nearby/trees/"][href*="#near="]')).toHaveCount(1);
      // "N locations within N min walk" lives in the Nearest section too now, as the same card
      // style -- not the separate top-row pill it used to be.
      const walkCard = body.locator("button.nearest-item[data-action='walk-radius']");
      await expect(walkCard).toHaveCount(1);
      await expect(walkCard).toContainText(/[\d,]+ locations within \d+ min walk of/);
      const nearbySection = body.locator('h3.detail-section-heading:has-text("Nearest") + ul');
      await expect(nearbySection.locator("button.nearest-item[data-action='walk-radius']")).toHaveCount(1);
    });

    test("a selected place hides empty Nearest and Related sections when nothing is within the walking radius", async ({ page }) => {
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);

      await page.evaluate(() => {
        // Leave the selected place available for its detail rows, but remove all nearby
        // datasets so the section renderer has a genuine zero-within result to display.
        state.trees = [];
        state.cows = [];
        state.landmarks = [];
        state.paths = [];
        state.roads = [];
        state.environmentFeatures = [];
        showLandmarkDetails(state.selected.item, null);
      });

      const body = page.locator("#inspectorBody");
      await expect(body.locator('h3.detail-section-heading:has-text("Nearest")')).toHaveCount(0);
      await expect(body.locator('h3.detail-section-heading:has-text("Related")')).toHaveCount(0);
      // The one link left is the "Located in" town row, a separate section that does not depend on
      // anything being within the walking radius (the place's own town is always listed).
      await expect(body.locator('h3.detail-section-heading:has-text("Located in")')).toHaveCount(1);
      await expect(body.locator("a.nearest-item")).toHaveCount(1);
      await expect(body.locator("a.nearest-item")).toHaveClass(/town-row/);
      await expect(body.locator("a.nearest-item")).toHaveAttribute("href", /^\/places\/[^/]+\/$/);
      await expect(body.locator("button.nearest-item")).toHaveCount(0);
    });
    test("/find/<slug>/ boots without JS errors", async ({ page }) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, `/find/${EXAMPLE_PUB.slug}/`);
      expect(errors).toEqual([]);
    });

    test("clicking a related-content link is a real SPA transition, not a full page reload", async ({ page }) => {
      // setup() (not gotoAndWaitForMap directly) because this test actually clicks something:
      // without a granted geolocation permission, boot() leaves #locationGate on screen, which
      // intercepts the click -- setup() force-hides it the same way every other clicking test
      // in this suite already relies on.
      await setup(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);

      // A window global survives a pushState-based transition but is wiped by a real navigation
      // (new document, fresh JS realm) -- a more direct proof than counting events, which fire
      // for both pushState and a real navigation.
      await page.evaluate(() => { window.__noReloadMarker = "still-here"; });
      await page.locator('#inspectorBody a.nearest-item[href^="/nearby/trees/"]').click();
      await expect(page).toHaveURL(/\/nearby\/trees\/\?radius=[\d.]+#near=/);
      const markerSurvived = await page.evaluate(() => window.__noReloadMarker).catch(() => null);
      expect(markerSurvived).toBe("still-here");
    });

    test("the nearest-tree link carries the business's own position via the near= hash, and the live view anchors Nearby there", async ({ page }) => {
      await setup(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);

      const placeCoords = await page.evaluate(() => ({
        latitude: Number(state.selected.item.latitude.toFixed(6)),
        longitude: Number(state.selected.item.longitude.toFixed(6)),
      }));
      const placeName = await page.evaluate(() => state.selected.item.name);
      const treesLink = page.locator('#inspectorBody a.nearest-item[href^="/nearby/trees/"]');
      await expect(treesLink).toHaveCount(1);
      const href = await treesLink.getAttribute("href");
      // The place's name rides along as label=, so the target can say whose spot it is showing.
      const expectedHash = new URLSearchParams({ near: `${placeCoords.latitude},${placeCoords.longitude}`, label: placeName }).toString();
      // The reader's own walking radius rides along as ?radius= (see nearbySectionsHtml), so the
      // category page opens at the ring the card's count describes, not the 30-minute landing default.
      const radius = await page.evaluate(() => state.walkingDistanceMinutes);
      expect(href).toBe(`/nearby/trees/?radius=${radius}#${expectedHash}`);

      await treesLink.click();
      await expect(page).toHaveURL(new RegExp(`/nearby/trees/\\?radius=${radius}#near=${placeCoords.latitude}%2C${placeCoords.longitude}`));
      const anchor = await page.evaluate(() => ({
        latitude: state.nearbyAnchor && Number(state.nearbyAnchor.latitude.toFixed(6)),
        longitude: state.nearbyAnchor && Number(state.nearbyAnchor.longitude.toFixed(6)),
      }));
      expect(anchor).toEqual(placeCoords);
      // The reader's own radius is what the category page opens at, not the 30-minute landing default.
      await expect.poll(() => page.evaluate(() => state.walkingDistanceMinutes)).toBe(radius);
    });

    test("the nearest-cow link carries the business's own position via the near= hash, and the live view anchors Nearby there", async ({ page }) => {
      // setup() mocks the cow API itself and force-hides #locationGate (see the previous test's
      // comment) -- both needed here, since this test also clicks a link.
      await setup(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null && state.cows.length > 0)).toBe(true);

      const placeCoords = await page.evaluate(() => ({
        latitude: Number(state.selected.item.latitude.toFixed(6)),
        longitude: Number(state.selected.item.longitude.toFixed(6)),
      }));
      const placeName = await page.evaluate(() => state.selected.item.name);
      const cowsLink = page.locator('#inspectorBody a.nearest-item[href^="/nearby/cows/"]');
      await expect(cowsLink).toHaveCount(1);
      const href = await cowsLink.getAttribute("href");
      // The place's name rides along as label=, so the target can say whose spot it is showing.
      const expectedHash = new URLSearchParams({ near: `${placeCoords.latitude},${placeCoords.longitude}`, label: placeName }).toString();
      const radius = await page.evaluate(() => state.walkingDistanceMinutes);
      expect(href).toBe(`/nearby/cows/?radius=${radius}#${expectedHash}`);

      await cowsLink.click();
      await expect(page).toHaveURL(new RegExp(`/nearby/cows/\\?radius=${radius}#near=${placeCoords.latitude}%2C${placeCoords.longitude}`));
      const anchor = await page.evaluate(() => ({
        latitude: state.nearbyAnchor && Number(state.nearbyAnchor.latitude.toFixed(6)),
        longitude: state.nearbyAnchor && Number(state.nearbyAnchor.longitude.toFixed(6)),
      }));
      expect(anchor).toEqual(placeCoords);
    });

    test("late tree data updates a scrolled place without reopening it or sending another view", async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 500 });
      await skipOnboarding(page);
      await denyGeolocationUnlessGranted(page);
      await mockCowApi(page);
      let releaseTrees;
      const treesReady = new Promise(resolve => { releaseTrees = resolve; });
      await page.route("**/data/trees/index.json", async route => {
        await treesReady;
        await route.continue();
      });
      await page.goto(`/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("landmark");
      await waitForUiToSettle(page);
      const scroll = page.locator(".inspector-scroll");
      await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
      const position = await scroll.evaluate(el => { el.scrollTop = 100; return el.scrollTop; });
      await page.evaluate(() => {
        window.__originalDetail = document.querySelector(".place-detail");
        window.__extraViews = 0;
        window.gtag = (command, name) => {
          if (command === "event" && ["screen_view", "page_view", "select_item"].includes(name)) window.__extraViews++;
        };
      });
      releaseTrees();
      await expect(page.locator('#inspectorBody a.nearest-item[href^="/nearby/trees/"]')).toHaveCount(1);
      await waitForUiToSettle(page);
      await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(position);
      expect(await page.evaluate(() => document.querySelector(".place-detail") === window.__originalDetail)).toBe(true);
      expect(await page.evaluate(() => window.__extraViews)).toBe(0);
    });

    test("a place opened before the cow positions load gains its nearest-cow link once they arrive", async ({ page }) => {
      await setup(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null && state.cows.length > 0)).toBe(true);
      const cowsLink = page.locator('#inspectorBody a.nearest-item[href^="/nearby/cows/"]');
      await expect(cowsLink).toHaveCount(1);

      // Put the page back in the "cows not loaded yet" state this selection was rendered in.
      await page.evaluate(() => {
        window.__loadedCows = { cows: state.cows, pastures: state.cowPastures, updatedAt: state.cowLastUpdatedAt };
        applyCowData([], [], null, { persist: false });
        SELECTION_ROUTES.find((route) => route.type === state.selected.type).show(state.selected.item);
      });
      await expect(cowsLink).toHaveCount(0);

      await page.evaluate(() => {
        const { cows, pastures, updatedAt } = window.__loadedCows;
        applyCowData(cows, pastures, updatedAt, { persist: false });
      });
      await expect(cowsLink).toHaveCount(1);
    });

    test("late cow positions do not pull the reader back from another screen to the open place", async ({ page }) => {
      await setup(page, `/find/${EXAMPLE_PUB.slug}/`);
      await expect.poll(() => page.evaluate(() => state.selected != null && state.cows.length > 0)).toBe(true);
      await page.evaluate(() => {
        window.__loadedCows = { cows: state.cows, pastures: state.cowPastures, updatedAt: state.cowLastUpdatedAt };
        applyCowData([], [], null, { persist: false });
        els.inspectorBody.innerHTML = '<p id="otherScreen">Another screen</p>';
        applyCowData(window.__loadedCows.cows, window.__loadedCows.pastures, window.__loadedCows.updatedAt, { persist: false });
      });
      await expect(page.locator("#otherScreen")).toHaveCount(1);
    });

    test("a rendered water label selects its pond from the canvas", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/ponds-streams/");

      await page.evaluate((key) => {
        const water = state.waterFeatures.find((item) => waterHashKey(item) === key);
        if (!water) throw new Error("example water feature not loaded");
        const point = water.point || projectLonLat(water.longitude, water.latitude);
        const scale = Math.max(state.fitScale * 8, 200000);
        state.viewport = {
          scale,
          tx: els.canvas.width / 2 - point.x * scale,
          ty: els.canvas.height / 2 - point.y * scale,
        };
        stopViewportAnimation();
      }, EXAMPLE_WATER.key);
      await settleMapIconsAndDraw(page);

      const target = await page.evaluate((key) => {
        const water = state.waterFeatures.find((item) => waterHashKey(item) === key);
        const point = worldToScreen(water.point || projectLonLat(water.longitude, water.latitude));
        const screen = { x: point.x, y: point.y };
        const labelHit = findMapLabelHit(screen);
        if (!labelHit || labelHit.type !== "water") throw new Error("water label was not registered");
        const rect = (els.mapStage || els.canvas).getBoundingClientRect();
        const dpr = pixelRatio();
        return {
          clientX: rect.left + (screen.x - state.canvasInsetX) / dpr,
          clientY: rect.top + (screen.y - state.canvasInsetY) / dpr,
          name: water.name,
        };
      }, EXAMPLE_WATER.key);

      await tapCanvasPoint(page, target, { alreadyClient: true });
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("water");
      await expect(page.locator("#inspectorTitle")).toHaveText(target.name);
      await expect(page.locator("#inspectorBody > .place-detail")).toHaveClass(/place-detail--water/);
      await expect(page).toHaveTitle(`${target.name} | Epping Forest Finds`);
    });

    // Screen point of a waymarked trail's label, read after the camera has settled. The label
    // must be registered for hit-testing, or the tap would not reach the label at all.
    async function waymarkedLabelTarget(page) {
      return page.evaluate(() => {
        const path = state.paths.find((item) => item.key === "way/4472471");
        const anchor = pathLabelAnchor(path);
        const screen = worldToScreen(anchor);
        const labelHit = findMapLabelHit(screen);
        if (!labelHit || labelHit.type !== "path") throw new Error("path label was not registered");
        const rect = (els.mapStage || els.canvas).getBoundingClientRect();
        const dpr = pixelRatio();
        return {
          clientX: rect.left + (screen.x - state.canvasInsetX) / dpr,
          clientY: rect.top + (screen.y - state.canvasInsetY) / dpr,
          name: path.name,
        };
      });
    }

    test("a waymarked trail label moves the Nearby browse point, then opens its trail detail from inside the ring", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/nature/");

      await page.evaluate(() => {
        const path = state.paths.find((item) => item.key === "way/4472471");
        if (!path) throw new Error("example waymarked path not loaded");
        const anchor = pathLabelAnchor(path);
        const scale = Math.max(state.fitScale * 8, 200000);
        state.viewport = {
          scale,
          tx: els.canvas.width / 2 - anchor.x * scale,
          ty: els.canvas.height / 2 - anchor.y * scale,
        };
        stopViewportAnimation();
      });
      await settleMapIconsAndDraw(page);

      // From outside the walking ring a trail is terrain: the tap moves the browse point to it and
      // does not open the trail (spec-data-rendering, "Browsing Another Spot").
      await tapCanvasPoint(page, await waymarkedLabelTarget(page), { alreadyClient: true });
      await expect.poll(() => page.evaluate(() => state.nearbyAnchor != null)).toBe(true);
      expect(await page.evaluate(() => state.selected)).toBeNull();

      // The browse point now sits on the trail, so its label is inside the ring and opens the detail.
      await waitForUiToSettle(page);
      const target = await waymarkedLabelTarget(page);
      await tapCanvasPoint(page, target, { alreadyClient: true });
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("path");
      await expect(page.locator("#inspectorTitle")).toHaveText(target.name);
      await expect(page.locator("#inspectorType")).toHaveText("Waymarked trail");
      await expect(page).toHaveTitle(`${target.name} | Epping Forest Finds`);
    });

    test("a rendered named-place label opens its area detail and round-trips through #area", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/nature/");

      await page.evaluate(() => {
        const scale = Math.max(state.fitScale * 8, 200000);
        const feature = state.environmentFeatures.find(
          (item) => item.properties?.featureType === "named_locality" && item.properties?.name === "High Beach"
        );
        if (!feature) throw new Error("High Beach locality not loaded");
        const anchor = environmentFeatureAnchor(feature);
        state.viewport = {
          scale,
          tx: els.canvas.width / 2 - anchor.point.x * scale,
          ty: els.canvas.height / 2 - anchor.point.y * scale,
        };
        stopViewportAnimation();
      });
      await settleMapIconsAndDraw(page);

      const target = await page.evaluate(() => {
        const feature = state.environmentFeatures.find(
          (item) => item.properties?.featureType === "named_locality" && item.properties?.name === "High Beach"
        );
        const anchor = environmentFeatureAnchor(feature);
        const point = worldToScreen(anchor.point);
        const rect = (els.mapStage || els.canvas).getBoundingClientRect();
        const dpr = pixelRatio();
        return {
          clientX: rect.left + (point.x - state.canvasInsetX) / dpr,
          clientY: rect.top + (point.y - state.canvasInsetY) / dpr,
          name: feature.properties.name,
          key: environmentHashKey(feature),
        };
      });

      await tapCanvasPoint(page, target, { alreadyClient: true });
      await expect(page.locator("#inspectorTitle")).toHaveText(target.name);
      await expect(page.locator("#inspectorType")).toHaveText("Named place");
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("environment");
      const selection = await page.evaluate(() => ({
        hash: window.location.hash,
        compassTargetMatchesSelection: selectedCompassTarget() === state.selected.item,
      }));
      expect(selection.hash).toBe(`#area=${encodeURIComponent(target.key)}`);
      expect(selection.compassTargetMatchesSelection).toBe(true);

      await gotoAndWaitForMap(page, `/nearby/nature/#area=${encodeURIComponent(target.key)}`);
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("environment");
      await expect(page.locator("#inspectorTitle")).toHaveText(target.name);
      await expect(page).toHaveTitle(`${target.name} | Epping Forest Finds`);
    });

    test("a water feature's link on /nearby/ponds-streams/ selects that exact feature live, through the app's own #water= deep link -- no separate mechanism of its own", async ({ page }) => {
      await gotoAndWaitForMap(page, `/nearby/ponds-streams/#water=${encodeURIComponent(EXAMPLE_WATER.key)}`);
      await expect.poll(() => page.evaluate(() => state.selected != null)).toBe(true);
      const selected = await page.evaluate(() => ({ type: state.selected.type, name: state.selected.item && state.selected.item.name }));
      expect(selected.type).toBe("water");
      expect(selected.name).toBe(EXAMPLE_WATER.name);
      await expect(page.locator("#inspectorTitle")).toHaveText(EXAMPLE_WATER.name);
      await expect(page.locator("#inspectorBody > .place-detail")).toHaveClass(/place-detail--water/);
      await expect(page.locator("#inspectorBody")).toContainText("Nearest");
      await expect(page.locator("#inspectorBody")).toContainText("Related");
    });
  });

  test.describe("category page breadcrumb links", () => {
    test("the static /nearby/pubs/ page links up to /nearby/food/", async ({ request }) => {
      const html = await (await request.get("/nearby/pubs/")).text();
      expect(html).toContain('href="/nearby/food/"');
    });

    test("once JS boots, /nearby/pubs/ hydrates the server rail with Pubs pressed", async ({ page }) => {
      // The live Nearby overview (selectOverview/overviewNearestHtml) replaces the static page's
      // whole #inspectorBody the moment JS boots. The live rail carries the same category
      // navigation the server-rendered links gave a crawler: the current category pressed and
      // its groupmates as pills.
      // setup() (not gotoAndWaitForMap directly) force-hides #locationGate, which otherwise
      // intercepts the click below (no geolocation permission is granted in this spec file).
      await setup(page, "/nearby/pubs/");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);

      const body = page.locator("#inspectorBody");
      await expect(body.locator('[data-rail-sub="pubs"][aria-pressed="true"]')).toHaveCount(1);
      await expect(body.locator('[data-rail-sub="cafes"][aria-pressed="false"]')).toHaveCount(1);
      await expect(body.getByRole("heading", { name: "Pubs & bars nearby" })).toBeVisible();
      await page.evaluate(() => { window.__noReloadMarker = "still-here"; });
      await body.locator('[data-rail-sub="cafes"]').click();
      // A rail tap saves the set the landing shows plus the tapped category, and the URL names that set
      // (Pubs and Cafes is no page's own category, so /nearby?show=). The rail stays on the Food subcategories.
      await expect(page).toHaveURL(/\/nearby\?(?:radius=30&)?show=pubs,cafes$/);
      await expect(body.locator('[data-rail-sub="pubs"][aria-pressed="true"]')).toHaveCount(1);
      await expect(body.locator('[data-rail-sub="cafes"][aria-pressed="true"]')).toHaveCount(1);
      await expect(body.locator('[data-rail-sub="restaurants"][aria-pressed="false"]')).toHaveCount(1);
      expect(await page.evaluate(() => loadStoredOverviewFilters().slice().sort().join(","))).toBe("cafes,pubs");
      const markerSurvived = await page.evaluate(() => window.__noReloadMarker).catch(() => null);
      expect(markerSurvived).toBe("still-here");
    });

    test("the /nearby/trees/ page opens with Trees pressed on the rail", async ({ page }) => {
      await skipOnboarding(page);
      await gotoAndWaitForMap(page, "/nearby/trees/");
      await expect.poll(() => page.evaluate(() => state.dataLoaded === true)).toBe(true);
      await expect(page.locator('#inspectorBody [data-rail-sub="trees"][aria-pressed="true"]')).toHaveCount(1);
    });
  });
});

// Bare /nearby's static rail is drawn unfolded (so links work without JavaScript) and a head script folds it before
// first paint, unless the reader unfolded the rail on this device. Either way the list must not move at boot.
test.describe("bare /nearby static rail handoff", () => {
  const RAIL_KEY = "forest-finds-rail-collapsed-v2";
  const listTop = (page) => page.evaluate(() => Math.round(document.querySelector(".nearest-list").getBoundingClientRect().top));

  for (const [label, stored, folded] of [["first visit", null, true], ["a reader who unfolded the rail", "0", false]]) {
    test(`${label}: the list does not move when the app boots over the static page`, async ({ page }) => {
      await page.addInitScript(([key, value]) => {
        if (value === null) window.__ffFirstVisitRail = true;
        else localStorage.setItem(key, value);
      }, [RAIL_KEY, stored]);
      await skipOnboarding(page);
      await mockCowApi(page);
      // First the page as served: the app's scripts held back, so only the static markup, CSS and head script act.
      await page.route("**/js/app.js?v=*", (route) => route.abort());
      await page.goto("/nearby");
      await expect(page.locator(".filter-rail.nearby-category-nav")).toBeVisible();
      const early = await listTop(page);
      expect(await page.locator(".filter-rail .rail-summary").isVisible(), "the static page draws the bar when folded").toBe(folded);
      await page.unroute("**/js/app.js?v=*");
      await gotoAndWaitForMap(page, "/nearby");
      await expect(page.locator(".filter-rail:not(.nearby-category-nav)")).toBeVisible();
      await waitForUiToSettle(page);
      expect(await listTop(page), "the list is where the static page had it").toBe(early);
      await expect(page.locator("#inspectorBody .nearby-summary")).toHaveCount(1);
      await expect(page.locator("#inspectorBody .nearby-summary"), "the folded bar says it; the open rail has it on the line below").toBeVisible({ visible: !folded });
      if (folded) await expect(page.locator(".filter-rail .rail-summary-text")).toHaveText("Within a 5 min walk of High Beach");
      expect(await page.locator(".filter-rail .rail-summary").isVisible(), folded ? "the booted rail starts folded" : "the unfolded rail stays unfolded").toBe(folded);
    });
  }

  test("a category page: the list does not move when the app boots over the static page", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/js/app.js?v=*", (route) => route.abort());
    await page.goto("/nearby/pubs/");
    await expect(page.locator(".filter-rail.nearby-category-nav")).toBeVisible();
    const early = await listTop(page);
    await page.unroute("**/js/app.js?v=*");
    await gotoAndWaitForMap(page, "/nearby/pubs/");
    await expect(page.locator(".filter-rail:not(.nearby-category-nav)")).toBeVisible();
    await waitForUiToSettle(page);
    expect(await listTop(page), "the list is where the static page had it").toBe(early);
    await expect(page.locator("#inspectorBody .nearby-summary")).toHaveText("Showing pubs, nearest first to High Beach");
  });

  test.describe("JavaScript off", () => {
    test.use({ javaScriptEnabled: false });
    test("the category links are visible", async ({ page }) => {
      await page.goto("/nearby");
      const links = page.locator(".filter-rail .rail-ico");
      expect(await links.count()).toBeGreaterThan(3);
      await expect(links.first()).toBeVisible();
      await expect(page.locator(".filter-rail .rail-summary")).toBeHidden();
    });
  });
});


// Every plaque on the map has its own crawlable /plaques/<slug>/ page. Its in-app routing (phone and desktop) is in 30-plaque-pages.spec.js.

test.describe("plaque pages", () => {
  test("a plaque page shows its inscription, address and sources with JavaScript off", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const page = await context.newPage();
    await page.goto("/plaques/ken-campbell/");
    await expect(page).toHaveTitle("Ken Campbell blue plaque, Loughton | Epping Forest Finds");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://www.eppingforestfinds.uk/plaques/ken-campbell/");
    await expect(page.locator("#inspectorTitle")).toHaveText("Ken Campbell");
    await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
    const body = page.locator("#inspectorBody");
    await expect(body).toContainText("Actor, director and playwright Ken Campbell lived here.");
    await expect(body).toContainText("40 Baldwins Hill, Loughton IG10 1SF");
    await expect(body.locator(".sources-heading")).toHaveText("Sources");
    await expect(body.locator('a[href="/nearby/plaques/"]')).toBeVisible();
    await expect(body.locator('a[href="/nearby/history/"]')).toBeVisible();
    await context.close();
  });
});

test("the page title is the one h1, on a generated page before boot and in the live app after it", async ({ browser, baseURL, page }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const staticPage = await context.newPage();
  await staticPage.goto(baseURL + "/find/" + EXAMPLE_PUB.slug + "/");
  await expect(staticPage.locator("h1")).toHaveCount(1);
  const staticTitle = staticPage.locator("h1#inspectorTitle");
  await expect(staticTitle).toBeVisible();
  const staticText = (await staticTitle.textContent()).trim();
  const titleStyle = (loc) => loc.evaluate((el) => { const s = getComputedStyle(el); return { fontSize: s.fontSize, fontWeight: s.fontWeight }; });
  const staticStyle = await titleStyle(staticTitle);
  // The page title must outrank an ordinary inspector heading (an h2 in the same panel), not shrink to it.
  const h2Size = await staticPage.evaluate(() => {
    const h2 = document.createElement("h2");
    h2.textContent = "probe";
    document.querySelector("#inspectorTitle").closest(".inspector").appendChild(h2);
    return parseFloat(getComputedStyle(h2).fontSize);
  });
  expect(parseFloat(staticStyle.fontSize)).toBeGreaterThan(h2Size);
  await context.close();

  await skipOnboarding(page);
  await gotoAndWaitForMap(page, "/find/" + EXAMPLE_PUB.slug + "/");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1#inspectorTitle")).toHaveText(staticText);
  expect(await titleStyle(page.locator("h1#inspectorTitle"))).toEqual(staticStyle);

  // The live app's own screens (no generated page behind them) carry the same single h1.
  await gotoAndWaitForMap(page, "/nearby/filter");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1#inspectorTitle")).toBeVisible();
  // The app shell's own panel heading is the reference: the generated page must not render its h1 smaller.
  expect(await titleStyle(page.locator("h1#inspectorTitle"))).toEqual(staticStyle);
});
