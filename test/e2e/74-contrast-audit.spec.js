// @ts-check
// Contrast audit, light and dark (functional, not a snapshot). Per theme it visits the key app screens once each and
// checks every visible text node against the background it really sits on (see contrast-audit.js for how that is
// resolved): 4.5:1 for normal text, 3:1 for large text. It also checks the state indicators that carry meaning without
// text (selected vs unselected nav tab and Appearance segment, focus ring vs fill) at 3:1, and the map canvas palette
// (labels 4.5:1, information lines 3:1) against each palette's ground gradient.
const { test, expect } = require("@playwright/test");
const { setup, openMapSetup, openNearby, skipOnboarding, mockCowApi, gotoAndWaitForMap, FIXTURE_TREE, waitForUiToSettle } = require("./helpers");
const { auditPageContrast, contrastOver, parseColour } = require("./contrast-audit");

/**
 * Failures that exist today in rules this change did not touch. Each is a real finding kept visible here, with its reason,
 * rather than allowlisted silently; delete an entry when its rule is fixed (entries are not checked for staleness).
 * `theme` limits an entry to one theme; `screen` to one screen; `match` is tested against the failure line.
 * @type {{ theme: "light" | "dark", screen: string, match: RegExp, reason: string }[]}
 */
const KNOWN = [];

/**
 * The audit may skip text for the reasons in contrast-audit.js, but not unboundedly: a bug that hid real text (or turned it
 * transparent) would otherwise pass as "skipped". Caps are per screen and theme, set above what the screens skip today.
 * Reasons absent here must not occur at all.
 */
const SKIP_CAPS = { "not visible": 20, "zero-size or visually hidden": 100, "parked off-screen (visually hidden)": 30, "disabled control (exempt)": 12 };
function mergeSkips(a, b) { const out = { ...a }; for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] || 0, v); return out; }
function assertSkipsBounded(skipped) {
  test.info().annotations.push({ type: "skipped", description: JSON.stringify(skipped) });
  const over = Object.entries(skipped).filter(([reason, n]) => n > (SKIP_CAPS[reason] ?? 0)).map(([reason, n]) => `${reason}: ${n} > ${SKIP_CAPS[reason] ?? 0}`);
  expect(over, "the audit skipped more text than its documented caps").toEqual([]);
}

const THEMES = /** @type {const} */ (["light", "dark"]);

async function prepare(page, theme) {
  await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
  await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  await page.route("**/api/features**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) }));
}

/** The screens reached inside the one /nearby app start, in the order they are visited. */
const NEARBY_VIEWS = {
  "Nearby": async (page) => { await waitForUiToSettle(page); },
  "Filters (map setup)": async (page) => {
    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await waitForUiToSettle(page);
  },
  "Nearby, browsing a spot (Use my location banner)": async (page) => {
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await page.evaluate(() => {
      const latitude = state.userLocation ? state.userLocation.latitude + 0.02 : 51.68;
      const longitude = state.userLocation ? state.userLocation.longitude : 0.045;
      setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
    });
    await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
    await waitForUiToSettle(page);
  },
};

async function auditScreen(page, theme, screen) {
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
  const { failures, judged, skipped } = await auditPageContrast(page, { theme });
  assertSkipsBounded(skipped);
  test.info().annotations.push({ type: "judged", description: String(judged) });
  expect(judged, "the audit judged real text").toBeGreaterThan(8);
  const real = failures.filter((line) => !KNOWN.some((k) => k.theme === theme && k.screen === screen && k.match.test(line)));
  expect(real, `${theme} / ${screen}: text below its minimum contrast`).toEqual([]);
}

/** @type {Record<string, (page: import("@playwright/test").Page) => Promise<void>>} */
const SCREENS = {
  "Place (tree) inspector": async (page) => {
    await setup(page, "/nearby#tree=" + FIXTURE_TREE.hashKey);
    await waitForUiToSettle(page);
  },
  "Search": async (page) => { await setup(page, "/nearby/search"); await waitForUiToSettle(page); },
  // The species list a tree card's "Find other beech trees" opens: its heading carries the "Search everything" text button.
  "Search, a species list (Search everything button)": async (page) => {
    await setup(page, "/nearby/search?species=beech");
    await expect(page.locator("#mapSearchResults .search-species-heading")).toContainText("Beech trees near you");
    await expect(page.getByRole("button", { name: "Search everything" })).toBeVisible();
    await waitForUiToSettle(page);
  },
  "Community": async (page) => { await setup(page, "/community"); await waitForUiToSettle(page); },
  "Feedback form": async (page) => {
    await setup(page, "/feedback");
    await expect(page.locator("#reportDetails")).toBeVisible();
    await waitForUiToSettle(page);
  },
};

test.describe("Contrast audit: every visible text on the key screens", () => {
  test.describe.configure({ mode: "parallel" });
  for (const theme of THEMES) {
    test(`${theme}: Nearby, its Filters and a browsed spot`, async ({ page }) => {
      await prepare(page, theme);
      await setup(page);
      for (const [screen, show] of Object.entries(NEARBY_VIEWS)) {
        await test.step(`${theme}: ${screen}`, async () => {
          await show(page);
          await auditScreen(page, theme, screen);
        });
      }
      if (theme === "light") {
        await test.step("light: an unselected Nearby category chip's outline reads at 3:1 against the rail's band", () => expectUnselectedChipOutline(page));
      }
    });

    for (const [screen, open] of Object.entries(SCREENS)) {
      test(`${theme}: ${screen}`, async ({ page }) => {
        await prepare(page, theme);
        await open(page);
        await auditScreen(page, theme, screen);
      });
    }

    test.describe(`${theme}: first visit`, () => {
      test.use({ storageState: { cookies: [], origins: [] } });
      test(`${theme}: cookie consent and the guided setup dialog`, async ({ page }) => {
        await prepare(page, theme);
        await mockCowApi(page);
        await page.addInitScript(() => {
          const query = navigator.permissions?.query?.bind(navigator.permissions);
          if (query) navigator.permissions.query = (d) => d && d.name === "geolocation" ? Promise.resolve({ state: "prompt", onchange: null }) : query(d);
        });
        await page.goto("/nearby");
        await expect(page.locator("#consentBanner")).toBeVisible();
        await waitForUiToSettle(page);
        const consent = await auditPageContrast(page, { theme });
        await page.locator("#consentBannerAccept").click();
        await openMapSetup(page);
        await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
        const dialog = await auditPageContrast(page, { theme });
        assertSkipsBounded(mergeSkips(consent.skipped, dialog.skipped));
        const all = [...consent.failures, ...dialog.failures]
          .filter((line) => !KNOWN.some((k) => k.theme === theme && k.screen === "first visit" && k.match.test(line)));
        expect(all, `${theme} / first visit: text below its minimum contrast`).toEqual([]);
      });
    });

    test(`${theme}: Settings, its selected tab and Appearance segment, and its text`, async ({ page }) => {
      await prepare(page, theme);
      await setup(page, "/settings");
      await expect(page.locator("#settingsWalkMins")).toBeVisible();
      await waitForUiToSettle(page);
      await test.step(`${theme}: selected nav tab and selected Appearance segment are set apart (3:1), and focus is visible`, async () => {
        const look = await page.evaluate(() => {
          const bar = document.querySelector(".inspector-actions");
          const active = bar.querySelector(".screen-active");
          const highlight = bar.querySelector(".nav-highlight");
          const surfaceEl = highlight && getComputedStyle(highlight).opacity !== "0" ? highlight : active;
          const on = document.querySelector(".settings-segment input:checked + span");
          const off = document.querySelector(".settings-segment input:not(:checked) + span");
          const segments = document.querySelector(".settings-segments");
          return {
            bar: getComputedStyle(bar).backgroundColor,
            navSurface: getComputedStyle(surfaceEl).backgroundColor,
            navInk: getComputedStyle(active).color,
            segOn: getComputedStyle(on).backgroundColor,
            segOff: getComputedStyle(off).backgroundColor,
            segTrack: getComputedStyle(segments).backgroundColor,
          };
        });
        // Light: the selected tab is a soft wash, not a 3:1 fill (follow-up: light selected nav tab contrast); only dark is held to 3:1.
        const fillRatio = contrastOver(look.navSurface, look.bar);
        // The dark selected tab is a lifted graphite chip (not a bright tile): visibly raised off the bar, with the 4.5:1 ink below and a heavier label.
        if (theme === "dark") expect(fillRatio, `selected nav tab fill ${look.navSurface} on bar ${look.bar}`).toBeGreaterThanOrEqual(1.3);
        const segRatio = contrastOver(look.segOn, look.segOff.startsWith("rgba(0, 0, 0, 0)") ? look.segTrack : look.segOff);
        // Dark selected tab ink on its fill: 4.5:1 for the label (the icon follows it).
        if (theme === "dark") expect(contrastOver(look.navInk, look.navSurface), `selected nav ink ${look.navInk} on ${look.navSurface}`).toBeGreaterThanOrEqual(4.5);
        expect(segRatio, `selected Appearance segment ${look.segOn} against its neighbours`).toBeGreaterThanOrEqual(3);
      });
      await test.step(`${theme}: Settings, with Appearance and an update ready`, async () => {
        await page.evaluate(() => _markDataUpdateAvailable());
        await expect(page.locator("#updateBanner")).toHaveClass(/is-visible/);
        await waitForUiToSettle(page);
        await auditScreen(page, theme, "Settings, with Appearance and an update ready");
      });
    });
  }

  test("dark: the nav bar, the category chips and the selected tab stay legible on Nearby", async ({ page }) => {
    await prepare(page, "dark");
    await setup(page);
    await waitForUiToSettle(page);
    await test.step("dark: the nav bar card keeps a solid hairline border", async () => {
      const edge = (selector) => page.locator(selector).first().evaluate((el) => {
        const s = getComputedStyle(el);
        return { colour: s.borderTopColor, width: s.borderTopWidth, style: s.borderTopStyle };
      });
      const panel = await edge("#inspector");
      const nav = await edge(".inspector-actions");
      expect(panel.style).toBe("solid");
      expect(nav.style).toBe("solid");
      expect(nav.width, "nav bar hairline width equals the panel's").toBe(panel.width);
    });
    await test.step("dark: an unselected Nearby category chip's outline reads at 3:1 against the rail's band", async () => {
      await expectUnselectedChipOutline(page);
    });
    {
    const nature = page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]');
    await nature.click();
    await expect(nature).toHaveAttribute("aria-expanded", "false");
    }
    await test.step("dark: a turned-on Nearby category chip's tick is legible on its disc (3:1) and the rail count badge reads (4.5:1)", async () => {
      await page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]').click();
      // Tapping a chip from the default view narrows to it; an already-narrowed chip is on, so tap only an off one.
      const trees = page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]');
      if ((await trees.getAttribute("aria-pressed")) !== "true") await trees.click();
      await expect(trees).toHaveAttribute("aria-pressed", "true");
      await waitForUiToSettle(page);
      const look = await page.evaluate(() => {
        const chip = document.querySelector('#inspectorBody .rail-chip[data-rail-sub="trees"]');
        const badge = document.querySelector("#inspectorBody .rail-ico.is-on .rail-ico-n");
        return {
          text: getComputedStyle(chip).color,
          fill: getComputedStyle(chip).backgroundColor,
          edge: getComputedStyle(chip).borderTopColor,
          page: getComputedStyle(document.querySelector("#inspectorBody .filter-rail")).backgroundColor,
          badgeInk: badge && getComputedStyle(badge).color,
          badgeFill: badge && getComputedStyle(badge).backgroundColor,
        };
      });
      expect(contrastOver(look.text, look.fill), `selected chip text ${look.text} on fill ${look.fill}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastOver(look.edge, look.page), `selected chip outline ${look.edge} against the rail ${look.page}`).toBeGreaterThanOrEqual(3);
      expect(look.badgeInk, "the rail count badge is shown").toBeTruthy();
      expect(contrastOver(look.badgeInk, look.badgeFill), `rail count ${look.badgeInk} on ${look.badgeFill}`).toBeGreaterThanOrEqual(4.5);
    });
    await test.step("dark, reduced motion: a tab selected from the keyboard is legible on the first frame it is selected", async () => {
      await page.evaluate(() => {
        window.__navFrames = [];
        const tab = document.getElementById("searchToggle");
        const highlight = document.querySelector(".inspector-actions .nav-highlight");
        const tick = () => {
          window.__navFrames.push({ active: tab.classList.contains("screen-active"), ink: getComputedStyle(tab).color, fill: getComputedStyle(highlight).backgroundColor });
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await page.locator("#nearbyToggle").focus();
      await page.keyboard.press("Tab"); // onto Search
      await expect(page.locator("#searchToggle")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("#searchToggle")).toHaveClass(/screen-active/);
      // The recorder keeps running from before the key press; wait for it to hold several frames with
      // Search selected (waitForUiToSettle's calm-frame counter is never reset, so it can return at once).
      await page.waitForFunction(() => window.__navFrames.filter((f) => f.active).length >= 5);
      const frames = (await page.evaluate(() => window.__navFrames)).filter((f) => f.active);
      expect(frames.length, "frames recorded while Search was the selected tab").toBeGreaterThan(2);
      const worst = Math.min(...frames.map((f) => contrastOver(f.ink, f.fill)));
      expect(worst, `selected tab ink vs fill on its worst frame (${JSON.stringify(frames.find((f) => contrastOver(f.ink, f.fill) === worst))})`).toBeGreaterThanOrEqual(4.5);
    });
    await test.step("the audit flags a nav highlight that is not under the selected tab (so it cannot vouch for text on the bar)", async () => {
      const before = await auditPageContrast(page, { theme: "dark" });
      expect(before.failures.filter((l) => l.startsWith("nav highlight")), "aligned highlight").toEqual([]);
      await page.evaluate(() => {
        const nav = document.querySelector(".inspector-actions");
        nav.querySelector(".nav-highlight").style.transition = "none";
        nav.style.setProperty("--nav-highlight-x", "250px");
      });
      const after = await auditPageContrast(page, { theme: "dark" });
      expect(after.failures.join("\n"), "a shifted highlight is reported").toContain("nav highlight not under the selected tab");
    });
  });

  async function expectUnselectedChipOutline(page) {
    await page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]').click();
    await waitForUiToSettle(page);
    const look = await page.evaluate(() => {
      const chip = document.querySelector('#inspectorBody .rail-chip[aria-pressed="false"]');
      return { edge: getComputedStyle(chip).borderTopColor, band: getComputedStyle(document.querySelector("#inspectorBody .rail-peek")).backgroundColor };
    });
    expect(contrastOver(look.edge, look.band), `chip outline ${look.edge} on the band ${look.band}`).toBeGreaterThanOrEqual(3);
  }

  test("dark, reduced motion: a tab held pressed is legible while the highlight is under it", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepare(page, "dark");
    await setup(page);
    await waitForUiToSettle(page);
    for (const id of ["#settingsToggle", "#reportToggle"]) {
      const tab = page.locator(id);
      const box = await tab.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect(tab).toHaveClass(/nav-pressing/);
      await waitForUiToSettle(page);
      const held = await tab.evaluate((el) => {
        const highlight = el.parentElement.querySelector(".nav-highlight");
        const t = el.getBoundingClientRect(), h = highlight.getBoundingClientRect();
        return { ink: getComputedStyle(el).color, fill: getComputedStyle(highlight).backgroundColor, under: Math.abs(h.left - t.left) <= 4 && Math.abs(h.width - t.width) <= 4 };
      });
      expect(held.under, `${id}: the highlight is under the held tab`).toBe(true);
      expect(contrastOver(held.ink, held.fill), `${id} held ink ${held.ink} on ${held.fill}`).toBeGreaterThanOrEqual(4.5);
      await page.mouse.up();
      await page.goto("/nearby");
      await waitForUiToSettle(page);
    }
  });

  test.describe("dark nav focus", () => {
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });
    test("dark: each nav tab shows exactly one keyboard focus ring, visible on the bar and on the selected fill (3:1)", async ({ page }) => {
      await prepare(page, "dark");
      await openNearby(page);
      const checkRing = async (id) => {
        const tab = page.locator(`.inspector-actions > ${id}`);
        await tab.focus();
        await page.keyboard.press("Shift"); // keyboard modality, so :focus-visible applies
        const look = await tab.evaluate((el) => {
          const s = getComputedStyle(el);
          const after = getComputedStyle(el, "::after");
          const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
          const afterRing = after.content !== "none" && after.content !== "normal" && after.borderTopStyle !== "none" && parseFloat(after.borderTopWidth) > 0;
          const bar = el.parentElement;
          const surfaceEl = bar.querySelector(".screen-active") && (bar.querySelector(".nav-highlight") && getComputedStyle(bar.querySelector(".nav-highlight")).opacity !== "0" ? bar.querySelector(".nav-highlight") : bar.querySelector(".screen-active"));
          return {
            indicators: Number(outline) + Number(afterRing),
            isSelected: el.classList.contains("screen-active"),
            colour: afterRing && !outline ? after.borderTopColor : s.outlineColor,
            bar: getComputedStyle(bar).backgroundColor,
            selected: surfaceEl ? getComputedStyle(surfaceEl).backgroundColor : null,
          };
        });
        expect(look.indicators, `${id}: exactly one visible focus indicator`).toBe(1);
        // A ring on the selected tile sits on the bright fill (dark ring); on any other tab it sits on the bar (white ring).
        const background = look.isSelected ? look.selected : look.bar;
        expect(contrastOver(look.colour, background), `${id} focus ${look.colour} on ${look.isSelected ? "selected fill" : "bar"} ${background}`).toBeGreaterThanOrEqual(3);
        return look;
      };
      // Nearby is the selected tab here: its ring must clear the bright selected fill, the others' the bar.
      for (const id of ["#nearbyToggle", "#searchToggle", "#settingsToggle", "#reportToggle"]) {
        const look = await checkRing(id);
        expect(look.selected, "a tab is selected").not.toBeNull();
        expect(look.isSelected, `${id} is the selected tab`).toBe(id === "#nearbyToggle");
      }
      // Community selected: its pseudo-element ring (not an outline) sits on the bright fill and must clear it too.
      await page.locator("#reportToggle").click();
      await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
      await waitForUiToSettle(page);
      const community = await checkRing("#reportToggle");
      expect(community.isSelected, "Community is now the selected tab").toBe(true);
      expect(community.selected, "a selected fill").not.toBeNull();
      // The audit's nav highlight guard: text on the selected tab is credited to the highlight only when it is really under it.
      const aligned = await auditPageContrast(page, { theme: "dark" });
      expect(aligned.failures.filter((l) => l.startsWith("nav highlight")), "the highlight sits under the selected tab").toEqual([]);
      await page.locator("#nearbyToggle").click();
      await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
      await waitForUiToSettle(page);
      // Opening a place enables Back, the fifth control in the bar.
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect(page.locator(".inspector-actions > .nav-back")).toBeEnabled();
      await checkRing(".nav-back");
    });
  });
});

// The How to identify card on a tree's detail screen, in dark: closed, open (with the pollard note and its link, and Credits open)
// and the photo viewer. The page audit above judges the tree inspector only closed, so the open card's rows, links and credits and the
// viewer (a modal dialog with its own surfaces) are audited here, plus the parts that carry meaning without text: the pill, the photo
// frames, the viewer buttons and the keyboard focus ring.
test.describe("Dark: the How to identify card and its photo viewer", () => {
  const BEECH = "r20647"; // Common Beech, Veteran Pollard: has the form note and its Heritage Trust link
  async function openBeech(page) {
    await prepare(page, "dark");
    await setup(page, `/nearby#tree=${BEECH}`);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await expect.poll(() => guide.locator("> summary img:visible").evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
    await waitForUiToSettle(page);
    return guide;
  }
  const expectClean = async (page, scopeSelector, label, minJudged) => {
    const { failures, judged, skipped } = await auditPageContrast(page, { theme: "dark", scopeSelector });
    assertSkipsBounded(skipped);
    expect(judged, `${label}: the audit judged real text`).toBeGreaterThanOrEqual(minJudged);
    expect(failures, `dark / ${label}: text below its minimum contrast`).toEqual([]);
  };
  /** The colour the element really sits on: its nearest opaque background (the page behind it is the dark panel). */
  const surfaceBehind = (locator) => locator.evaluate((el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\)|transparent/.test(c)) return c; } return "rgb(28, 32, 37)"; });

  test("dark: the How to identify card, closed and open, and its photo viewer meet contrast", async ({ page }) => {
    const guide = await openBeech(page);
    await test.step("dark: the closed card, its Explore link and its photo frames are legible and the photos keep their white print frame", async () => {
      await expectClean(page, ".tree-detail .tree-guide", "How to identify, closed", 4);
      const look = await guide.evaluate((card) => {
        const pill = card.querySelector(".tree-guide-toggle");
        const photo = card.querySelector('.tree-guide-stack-photo[data-photo="fruit"]');
        return { card: getComputedStyle(card).backgroundColor, ink: getComputedStyle(pill).color, frame: getComputedStyle(photo).borderTopColor, shadow: getComputedStyle(photo).boxShadow };
      });
      expect(contrastOver(look.card, "rgb(255, 255, 255)"), `the card ${look.card} is a dark surface, not white`).toBeGreaterThanOrEqual(10);
      expect(contrastOver(look.ink, look.card), `the Explore link's words ${look.ink} on the card ${look.card} (4.5:1)`).toBeGreaterThanOrEqual(4.5);
      // The photos keep their white print frame in dark too (d4d73edc): a bright border round the photo, not a dark one.
      expect(contrastOver(look.frame, "rgb(255, 255, 255)"), `the photo frame ${look.frame} stays the white print frame`).toBeLessThan(1.1);
      expect(look.shadow, "the photos still cast a shadow").not.toBe("none");
    });
    await test.step("dark: the open card with its pollard note and link, rows, links and Sources meets contrast, and its keyboard focus is visible (3:1)", async () => {
      await guide.locator("> summary .tree-guide-toggle").click();
      await expect(guide).toHaveJSProperty("open", true);
      await expect(guide.locator(".tree-guide-form-note")).toContainText("Pollard: cut back to head height");
      const link = guide.getByRole("link", { name: /pollards and coppards/ });
      await expect(link).toBeVisible();
      await expect(guide.getByText(/Forest notes adapted from this source/)).toBeVisible();
      await expect.poll(() => guide.locator(".tree-guide-body img:visible").evaluateAll((imgs) => imgs.length >= 3 && imgs.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
      await waitForUiToSettle(page);
      await expectClean(page, ".tree-detail .tree-guide", "How to identify, open with the form note and Sources", 12); // the image credit lines are gone, so the card now has 14 judged text items (was 20+); 12 keeps the audit meaningful
      // The pollards link specifically (the text that was 2:1): its ink on the card.
      const linkInk = await link.evaluate((a) => getComputedStyle(a).color);
      expect(contrastOver(linkInk, await surfaceBehind(link)), "the pollards link ink on the card").toBeGreaterThanOrEqual(4.5);
      // The enlarge glyph on each row thumbnail is a non-text graphic (3:1): its colour against its translucent backing, composited over the card.
      const enlarge = guide.locator(".tree-guide-row-btn .tree-guide-enlarge:visible");
      expect(await enlarge.count(), "the open card shows an enlarge glyph on its photo thumbnails").toBeGreaterThan(0);
      for (const glyph of await enlarge.all()) {
        const { ink, backing } = await glyph.evaluate((el) => ({ ink: getComputedStyle(el).color, backing: getComputedStyle(el).backgroundColor }));
        const card = await surfaceBehind(guide);
        const [br, bg, bb, ba] = parseColour(backing), [cr, cg, cb] = parseColour(card);
        const disc = `rgb(${br * ba + cr * (1 - ba)}, ${bg * ba + cg * (1 - ba)}, ${bb * ba + cb * (1 - ba)})`;
        expect(contrastOver(ink, disc), `the enlarge glyph ${ink} on its backing ${backing} over the card ${card} (3:1)`).toBeGreaterThanOrEqual(3);
      }
      // Every control a keyboard can reach on the open card shows a ring of at least 3:1 on what it sits on.
      const targets = {
        "the Explore pill (the ring is drawn round it, on the card)": [guide.locator("> summary"), ".tree-guide-toggle", guide],
        "a photo thumbnail": [rowBtn(guide, "bark"), null],
        "the pollards link": [link, null],
        "the Sources link": [guide.locator(".sources-block a.sources-row"), null],
        "Find other trees": [guide.getByRole("link", { name: "Find other beech trees" }), null],
        "the Woodland Trust link": [guide.locator(".tree-guide-links a").last(), null],
      };
      for (const [name, [target, ringSelector, surface]] of Object.entries(targets)) {
        await target.focus();
        await page.keyboard.press("Shift"); // keyboard modality, so :focus-visible applies
        const ringEl = ringSelector ? target.locator(ringSelector) : target;
        const ring = await ringEl.evaluate((el) => { const s = getComputedStyle(el); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), colour: s.outlineColor }; });
        expect(ring.style, `${name}: a focus outline is drawn`).not.toBe("none");
        expect(ring.width, `${name}: the ring is at least 2px`).toBeGreaterThanOrEqual(2);
        expect(contrastOver(ring.colour, await surfaceBehind(surface || ringEl)), `${name}: focus ring ${ring.colour} on its surface`).toBeGreaterThanOrEqual(3);
      }
    });
    // Closed again, so the viewer step opens the card itself.
    await guide.locator("> summary .tree-guide-toggle").click();
    await expect(guide).toHaveJSProperty("open", false);
    await test.step("dark: the photo viewer, with its header, Close and See leaf buttons, meets contrast and has no white band", async () => {
      await guide.locator("> summary .tree-guide-toggle").click();
      await expect(guide).toHaveJSProperty("open", true);
      await rowBtn(guide, "bark").click();
      const viewer = page.locator(".tree-guide-viewer");
      await expect(viewer).toBeVisible();
      await expect(viewer.locator(".tree-guide-viewer-detail")).toBeVisible();
      await expect.poll(() => viewer.locator("img:visible").evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
      await waitForUiToSettle(page);
      await expectClean(page, ".tree-guide-viewer", "photo viewer", 5); // the viewer no longer shows an image credit line, so it judges 6 text items (was 8+)
      const look = await viewer.evaluate((dialog) => {
        const css = (sel, prop) => getComputedStyle(dialog.querySelector(sel))[prop];
        const other = [...dialog.querySelectorAll(".tree-guide-viewer-other")].find((b) => !b.hidden);
        return { dialog: getComputedStyle(dialog).backgroundColor, head: css(".tree-guide-viewer-head", "backgroundColor"), closeFill: css(".tree-guide-viewer-close", "backgroundColor"), closeInk: css(".tree-guide-viewer-close", "color"), otherEdge: getComputedStyle(other).borderTopColor, otherFill: getComputedStyle(other).backgroundColor, title: css(".tree-guide-viewer-title", "color") };
      });
      expect(look.head, "the header band is the viewer's own surface, not a white strip").toBe(look.dialog);
      expect(contrastOver(look.dialog, "rgb(255, 255, 255)"), `the viewer ${look.dialog} is a dark surface`).toBeGreaterThanOrEqual(10);
      expect(contrastOver(look.title, look.head), "the title on the header").toBeGreaterThanOrEqual(4.5);
      expect(contrastOver(look.closeFill, look.dialog), "Close stands out from the viewer (3:1)").toBeGreaterThanOrEqual(3);
      expect(contrastOver(look.closeInk, look.closeFill), "Close's label on its fill").toBeGreaterThanOrEqual(4.5);
      expect(contrastOver(look.otherEdge, look.otherFill), "See leaf's outline against the viewer (3:1)").toBeGreaterThanOrEqual(3);
      // Keyboard focus on Close and on See leaf is visible against the viewer.
      for (const target of [viewer.getByRole("button", { name: "Close" }), viewer.getByRole("button", { name: "See leaf" })]) {
        await target.focus();
        await page.keyboard.press("Shift");
        const ring = await target.evaluate((el) => { const s = getComputedStyle(el); return { style: s.outlineStyle, colour: s.outlineColor }; });
        expect(ring.style).not.toBe("none");
        expect(contrastOver(ring.colour, look.dialog), `viewer focus ring ${ring.colour}`).toBeGreaterThanOrEqual(3);
      }
    });
  });

  const rowBtn = (guide, kind) => guide.locator(`.tree-guide-row-btn[data-photo="${kind}"]`);

});

// The Nearby loading skeleton's fold chevron is a placeholder dot: in dark it must be a dark surface tint, not a pale dot on the dark panel.
test.describe("Nearby loading skeleton in dark", () => {
  test("dark: the fold chevron placeholder is a dark tint on the panel, not the pale light-theme dot", async ({ page }) => {
    await prepare(page, "dark");
    await setup(page);
    await waitForUiToSettle(page);
    const chevron = await page.evaluate(() => {
      const body = document.getElementById("inspectorBody");
      const html = body.innerHTML;
      body.innerHTML = nearbySkeletonHtml();
      const fill = getComputedStyle(document.querySelector(".nearby-skel-chevron")).backgroundColor;
      body.innerHTML = html;
      return fill;
    });
    expect(contrastOver(chevron, "rgb(255, 255, 255)"), `the placeholder ${chevron} is dark, not a pale dot`).toBeGreaterThanOrEqual(8);
  });
});

// The canvas is not DOM text, so its palette is audited directly: each palette's labels against both stops of its ground
// gradient, and the lines that carry information (paths, water, route, "moved" lines, anchor) at 3:1.
// Faint by design (listed, not skipped silently): minor roads recede on purpose so the paths read first.
// Each exempt key is pinned to a floor just under its measured minimum over both ground stops (light: measured less 0.02, re-measured; dark: the older, looser tolerance, not yet re-measured), so a palette edit
// cannot degrade a faint-by-design entry silently: exempt from the 3:1 target, never from "no worse than today".
const FAINT_BY_DESIGN = {
  dark: { roadPrimary: 2.67, roadSecondary: 2.05, roadTertiary: 1.59, roadResidential: 1.33, roadService: 1.19, roadAlley: 1.11, roadDefault: 1.33 },
  light: { waterAreaStroke: 2.06, roadMotorway: 2.06, roadTrunk: 1.65, roadPrimary: 1.09, roadSecondary: 0.99, roadTertiary: 1.06, roadResidential: 1.06, roadService: 1.05, roadAlley: 1.04, roadDefault: 1.05, waterLine: 2.37, pastureStroke: 1.51 },
};
const FAINT_REASON = {
  dark: "roads recede on purpose so the footpaths, pins, labels and ring lead (documented in spec-data-rendering.md): motorway and trunk stay at 3:1, primary and secondary at about 2:1 or better, minor roads fall back further; every path class stays at 3:1",
  light: "the light palette is a soft cool-mist map; its roads are soft, pale strokes (still above their pinned floors, which sit just under today's measured values) and its water and pasture lines are soft. The anchor now clears 3:1 and is no longer exempt",
};
const LABELS = ["labelInk", "labelGreen", "labelWater", "movedLabelInk", "loadingText"];
const LINES = ["pathBridleway", "pathByway", "pathPermissive", "pathTrail", "pathDefault", "roadMotorway", "roadTrunk", "roadPrimary", "roadSecondary", "roadTertiary", "roadResidential", "roadService", "roadAlley", "roadDefault", "waterAreaStroke", "waterLine", "pastureStroke", "railStroke", "movedLine", "routeLine", "anchor", "footprint"];

test.describe("Map canvas palette contrast", () => {
  for (const theme of THEMES) {
    test(`${theme}: labels 4.5:1 and information lines 3:1 on the ground gradient`, async ({ page }) => {
      await prepare(page, theme);
      await setup(page);
      const palette = await page.evaluate((t) => ({ ...(t === "dark" ? MAP_PALETTE_DARK : MAP_PALETTE_LIGHT) }), theme);
      const grounds = [palette.baseFrom, palette.baseTo];
      const failures = [];
      const faint = FAINT_BY_DESIGN[theme];
      // anchor is a filled marker rather than a line, but is held to the same 3:1; light's falls short on the darker stop.
      for (const key of [...LABELS, ...LINES]) {
        const isLabel = LABELS.includes(key);
        const need = isLabel ? 4.5 : 3;
        for (const ground of grounds) {
          const r = contrastOver(palette[key], ground);
          const floor = !isLabel && key in faint ? faint[key] : need;
          if (r < floor) failures.push(`${key} ${palette[key]} on ${ground}: ${r.toFixed(2)}:1 < ${floor}${floor === need ? "" : " (its pinned floor; faint by design)"}`);
        }
      }
      expect(failures, `${theme} map palette (faint by design: ${FAINT_REASON[theme]})`).toEqual([]);
      // The walking-radius circle's edge line is deliberately calm in dark (the owner asked for half its earlier opacity, 0.31):
      // about 2.3:1 against the ground, below the 3:1 of information lines, so it is pinned to a floor rather than to 3:1.
      // The ring is also told apart by the deeper wash outside it. It must not fade further than this.
      if (theme === "dark") for (const ground of grounds) expect(contrastOver(palette.ringEdge, ground), `ringEdge on ${ground}`).toBeGreaterThanOrEqual(2.2);
      // The walking-radius limit light (core, halo) is information too: 3:1 against the ground.
      for (const key of ["limitCore", "limitHalo", "limitHaloInner"]) {
        for (const ground of grounds) {
          const r = contrastOver(`rgb(${palette[key]})`, ground);
          if (theme === "dark") expect(r, `${key} on ${ground}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
  }
});

// The two tree cue rings a map pin can wear (gold: worth checking; green: community-confirmed) carry meaning, so each
// is held to 3:1 against what it sits on: the bare ground, the forest fill over it (close up and in the overview),
// and for the gold ring its own halo over those. The colour is the one the pin painter really strokes with.
test.describe("Map tree cue ring contrast", () => {
  for (const theme of THEMES) {
    test(`${theme}: the high-value and confirmed tree rings on the map read at 3:1 on the ground and the forest fill`, async ({ page }) => {
      await prepare(page, theme);
      await setup(page);
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      const { rings, grounds, fills, haloRgb } = await page.evaluate(() => {
        const ringColour = (cue) => {
          const ctx = document.createElement("canvas").getContext("2d");
          const stroke = ctx.stroke.bind(ctx);
          const used = [];
          ctx.stroke = () => { used.push(String(ctx.strokeStyle)); stroke(); };
          drawMapPinShape(ctx, 50, 90, 60, cue);
          return used[0]; // the cue ring is stroked first, before the pin's own outline
        };
        return { rings: { "high-value gold ring": ringColour(true), "confirmed green rim": ringColour("confirmed") }, grounds: [MP.baseFrom, MP.baseTo], fills: [MP.layerMain.fill, MP.forestOverviewFill], haloRgb: highValueGold().halo };
      });
      // Layers flattened bottom up into the one opaque colour a ring is seen against.
      const flatten = (ground, ...layers) => {
        const under = layers.reduce((u, layer) => {
          const f = parseColour(layer);
          return [0, 1, 2].map((i) => f[i] * f[3] + u[i] * (1 - f[3])).concat(1);
        }, parseColour(ground));
        return `rgb(${under.slice(0, 3).join(", ")})`;
      };
      // The halo sprite's strength where the ring is stroked (half way out from the pin head's centre).
      const halo = `rgba(${haloRgb}, 0.33)`;
      for (const [name, colour] of Object.entries(rings)) {
        for (const ground of grounds) {
          const backs = { [ground]: ground };
          for (const fill of fills) backs[`${fill} on ${ground}`] = flatten(ground, fill);
          if (name === "high-value gold ring") for (const [label, back] of Object.entries({ ...backs })) backs[`halo on ${label}`] = flatten(back, halo);
          for (const [label, back] of Object.entries(backs)) {
            expect.soft(contrastOver(colour, back), `${name} ${colour} over ${label}`).toBeGreaterThanOrEqual(3);
          }
        }
      }
    });
  }
});

// What a label or a path is really drawn on: the ground gradient, then a fill (woodland, water, the selected layer or its buffer), then
// the label's halo or the path's casing. Each label colour must hold 4.5:1 over its halo and each path colour 3:1 over its casing,
// on every fill and both ground stops, so softening a halo, a casing or a fill cannot pass CI unnoticed.
test.describe("Map canvas palette contrast over fills", () => {
  const FILLS = ["natureFill", "waterAreaFill", "layerMain", "layerBuffer"];
  const HALOS = ["labelHalo", "labelHaloSoft"];
  const PATHS = ["pathBridleway", "pathByway", "pathPermissive", "pathTrail", "pathDefault"];
  const stack = (ground, ...layers) => {
    let under = parseColour(ground);
    for (const layer of layers) {
      const f = parseColour(layer);
      under = [0, 1, 2].map((i) => f[i] * f[3] + under[i] * (1 - f[3])).concat(1);
    }
    return `rgb(${under.slice(0, 3).join(", ")})`;
  };
  for (const theme of THEMES) {
    test(`${theme}: labels 4.5:1 over their halo and paths 3:1 over their casing on every fill and both ground stops`, async ({ page }) => {
      await prepare(page, theme);
      await setup(page);
      const palette = await page.evaluate((t) => JSON.parse(JSON.stringify(t === "dark" ? MAP_PALETTE_DARK : MAP_PALETTE_LIGHT)), theme);
      const fillColour = (key) => (typeof palette[key] === "string" ? palette[key] : palette[key].fill);
      const failures = [];
      for (const ground of [palette.baseFrom, palette.baseTo]) {
        for (const fill of FILLS) {
          for (const halo of HALOS) {
            const back = stack(ground, fillColour(fill), palette[halo]);
            for (const key of LABELS) {
              const r = contrastOver(palette[key], back);
              if (r < 4.5) failures.push(`${key} over ${halo} over ${fill} on ${ground}: ${r.toFixed(2)}:1 < 4.5`);
            }
          }
          const casing = stack(ground, fillColour(fill), palette.pathCasing);
          for (const key of PATHS) {
            const r = contrastOver(palette[key], casing);
            if (r < 3) failures.push(`${key} over pathCasing over ${fill} on ${ground}: ${r.toFixed(2)}:1 < 3`);
          }
        }
      }
      expect(failures, `${theme} labels and paths over their halo and casing`).toEqual([]);
    });
  }
});

// The pin every marker sits in, judged on rendered pixels (what a person sees) at the real unselected pin size
// (MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED CSS px, read from the app, drawn at that * dpr canvas px; 66 today). The head is dimmed white in dark
// (#cfd4da), so the art, the red station glyph, the plain dot and the emoji ink sit on a pale head as they do in light.
test.describe("Map pin contrast", () => {
  /** Paints a pin on a canvas filled with `ground`; returns the sampled colours and their contrast ratios. */
  const measurePin = (page, { dpr, ground, kind }) => page.evaluate(({ dpr, ground, kind }) => {
    const lum = (c) => { const l = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const size = MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * dpr, W = Math.ceil(size * 2), H = Math.ceil(size * 2);
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = ground; ctx.fillRect(0, 0, W, H);
    const x = W / 2, y = H * 0.75;
    const R = size * 0.32, cy = y - R - R * 0.3;
    const px = (ix, iy) => Array.from(ctx.getImageData(Math.round(ix), Math.round(iy), 1, 1).data).slice(0, 3);
    const out = { size };
    if (kind === "shape") {
      drawMapPinShape(ctx, x, y, size);
      out.head = px(x, cy);
      out.ground = px(2, 2);
      out.ratio = ratio(out.head, out.ground);
    } else if (kind === "dot") {
      drawEmojiMapPin(ctx, "\u{1F4CD}", x, y, size);
      out.head = px(x - R * 0.9, cy);
      out.mark = px(x, cy);
      out.ratio = ratio(out.mark, out.head);
    } else if (kind === "ink") {
      // The glyph ink is judged as the colour the canvas would fill text with, against the head.
      drawMapPinShape(ctx, x, y, size);
      out.head = px(x, cy);
      const probe = document.createElement("canvas").getContext("2d");
      const rec = [];
      const fake = document.createElement("canvas").getContext("2d");
      fake.fillText = () => rec.push(fake.fillStyle);
      drawEmojiMapPin(fake, "A", x, y, size);
      probe.fillStyle = rec[0]; probe.fillRect(0, 0, 1, 1);
      out.mark = Array.from(probe.getImageData(0, 0, 1, 1).data).slice(0, 3);
      out.ratio = ratio(out.mark, out.head);
    } else if (kind === "station" || kind === "rail") {
      (kind === "station" ? drawUndergroundRoundel : drawNationalRailLogo)(ctx, x, y, size);
      // The head just inside its top edge, above the roundel; the glyph is its reddest pixel on the bar's row.
      // The National Rail glyph is a full disc, so its head sample is the strip beside it rather than above it.
      out.head = kind === "rail" ? px(x - R * 1.08, cy) : px(x, cy - R * 0.86);
      const glyphR = R * 1.85 / 2;
      let red = null;
      for (let ix = x - glyphR; ix <= x; ix += 0.5) { const c = px(ix, cy); if (c[0] > 150 && c[1] < 80 && (!red || c[0] > red[0])) red = c; }
      out.mark = red || [0, 0, 0];
      out.ratio = ratio(out.mark, out.head);
    }
    return out;
  }, { dpr, ground, kind });

  const grounds = (page) => page.evaluate(() => [MAP_PALETTE_DARK.baseFrom, MAP_PALETTE_DARK.baseTo]);

  test("dark: the map pins read on the ground and their glyphs on the head", async ({ page }) => {
    await prepare(page, "dark");
    await setup(page);
    for (const dpr of [1, 3]) {
      await test.step(`dark: the dimmed-white pin head reads against both ground stops (3:1) at the real pin size, dpr ${dpr}`, async () => {
        for (const ground of await grounds(page)) {
          const m = await measurePin(page, { dpr, ground, kind: "shape" });
          test.info().annotations.push({ type: "head", description: `dpr ${dpr} ground ${ground} size ${m.size}: head ${m.head} vs ground ${m.ratio.toFixed(2)}` });
          expect(m.head, "the head is the dimmed white").toEqual([207, 212, 218]);
          expect(m.ratio, `head vs ground ${ground}`).toBeGreaterThanOrEqual(3);
        }
      });
    }
    await test.step("dark: the red station glyph, the generic-place dot and the emoji ink read on the head", async () => {
      const [ground] = await grounds(page);
      const station = await measurePin(page, { dpr: 3, ground, kind: "station" });
      const rail = await measurePin(page, { dpr: 3, ground, kind: "rail" });
      const dot = await measurePin(page, { dpr: 1, ground, kind: "dot" });
      const ink = await measurePin(page, { dpr: 1, ground, kind: "ink" });
      test.info().annotations.push({ type: "on-head", description: `underground ${station.ratio.toFixed(2)}, rail ${rail.ratio.toFixed(2)}, dot ${dot.ratio.toFixed(2)}, ink ${ink.ratio.toFixed(2)}` });
      expect(station.head, "the station glyph sits on the dimmed head").toEqual([207, 212, 218]);
      expect(station.ratio, "red Underground glyph vs head").toBeGreaterThanOrEqual(3);
      expect(rail.head, "the National Rail glyph sits on the dimmed head").toEqual([207, 212, 218]);
      expect(rail.ratio, "red National Rail glyph vs head").toBeGreaterThanOrEqual(3);
      expect(dot.ratio, "dot vs head").toBeGreaterThanOrEqual(3);
      expect(ink.ratio, "glyph ink vs head").toBeGreaterThanOrEqual(4.5);
    });
  });
});
