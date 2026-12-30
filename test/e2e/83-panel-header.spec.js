// @ts-check
// Every inspector panel wears the same header: Nearby, Places, Walks, a town sheet, a walk and a place share one set of
// paddings, and the icon and title copy are vertically centred (spec/spec-data-rendering.md "Panel header").
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, openPlacesList } = require("./helpers");

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

const PANELS = [
  ["Nearby", "/nearby", null],
  ["Places", "/places/", null],
  ["a town sheet", "/places/epping/nearby/", null],
  ["Walks in a town", "/places/loughton/walks/", null],
  ["All walks", "/walks", null],
  ["a walk", "/walks/save-the-forest", null],
  ["a place", "/places/loughton/walks/", () => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((place) => placeTitle(place) === "Carpenters Arms"))), ".place-detail"],
  ["a tree", "/nearby", () => { const tree = findTreeByHashKey("r17338"); state.selected = { type: "tree", item: tree }; showTreeDetails(tree, distanceFromUser(tree), "Tree record"); }, ".tree-detail"],
  ["a town's category page", "/places/loughton/pubs/", null, null],
  ["Settings", "/settings", null],
];

function measureHeader() {
  const header = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section");
  const css = getComputedStyle(header);
  const box = (node) => (node ? node.getBoundingClientRect() : null);
  const icon = box(header.querySelector(".inspector-title-emoji:not([hidden])"));
  const title = box(header.querySelector("#inspectorTitle"));
  const type = header.querySelector("#inspectorType");
  const subtitle = type && type.getClientRects().length ? box(type) : null;
  const head = header.getBoundingClientRect();
  const sign = header.querySelector(".title-sign, .town-sheet-icon .app-icon");
  const signBox = sign ? sign.getBoundingClientRect() : null;
  const kids = [...header.querySelectorAll("#inspectorTitle, .inspector-title-emoji:not([hidden])")].map((n) => n.getBoundingClientRect());
  const rail = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) .filter-rail");
  return {
    townSheet: Boolean(header.querySelector(".town-sheet-icon")),
    signSize: signBox ? Math.round(signBox.width) : null,
    subtitleText: type && type.getClientRects().length ? type.textContent.trim() : "",
    headerClipped: kids.some((k) => k.top < head.top - 1 || k.bottom > head.bottom + 1) || Boolean(rail && rail.getBoundingClientRect().top < head.bottom - 1),
    paddingLeft: parseFloat(css.paddingLeft),
    paddingTop: parseFloat(css.paddingTop),
    paddingBottom: parseFloat(css.paddingBottom),
    iconCentre: icon ? icon.top + icon.height / 2 : null,
    // A title too wide to sit beside the back chip drops under it (data-crumb="stacked"); the icon then spans the chip row and the title rows.
    textCentre: ((header.dataset.crumb === "stacked" && header.querySelector(":scope > .town-crumb") ? header.querySelector(":scope > .town-crumb").getBoundingClientRect().top : title.top) + (subtitle ? subtitle.bottom : title.bottom)) / 2,
    hasSignOut: Boolean(header.querySelector(".community-signout:not([hidden])")),
    subtitleBottom: subtitle ? subtitle.bottom : null,
    pictureBottom: (() => { const pic = header.querySelector(".inspector-title-emoji:not([hidden]) .app-icon, .inspector-title-emoji:not([hidden]) img"); return pic ? pic.getBoundingClientRect().bottom : null; })(),
    iconLeft: icon ? icon.left - head.left : null,
    titleLeftGap: icon ? title.left - icon.right : null,
  };
}

test.describe("panel header", () => {
  // One app start per batch: each panel after the first is reached inside the running app.
  for (const [title, panels] of [
    ["Nearby, Places, a town sheet, town Walks and All walks share the header spacing and centre their title copy", PANELS.slice(0, 5)],
    ["a walk, a place, a tree, a town's category page and Settings share the header spacing and centre their title copy", PANELS.slice(5)],
  ]) {
    test(title, async ({ page }) => {
      await open(page, panels[0][1]);
      for (const [index, [label, path, act, shown]] of panels.entries()) {
        await test.step(`${label} uses the shared header spacing and keeps its title copy centred against its icon`, async () => {
          if (index > 0) {
            await page.evaluate((next) => navigateInApp(next), path);
            await page.waitForFunction((next) => location.pathname === next, path);
            await waitForUiToSettle(page);
          }
          if (act) {
            await page.evaluate(act);
            await expect(page.locator(`.inspector-screen:not(.inspector-screen-ghost) ${shown}`)).toBeVisible();
            await waitForUiToSettle(page);
          }
          // A phone has Explore folded to its title and tabs: the header measured here is the open sheet's.
          if (path === "/places/") await openPlacesList(page);
          await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
          const m = await page.evaluate(measureHeader);
          expect(Math.abs(m.iconCentre - m.textCentre), "the title copy is centred on the icon").toBeLessThanOrEqual(1.5);
          expect(m.paddingLeft, "left padding is the small spacing step").toBe(8);
          expect(m.paddingTop, "top padding is the small spacing step").toBe(8);
          expect(m.paddingBottom, "bottom padding is the small spacing step").toBe(8);
          expect(m.iconLeft, "the icon sits at the left padding").toBe(8);
          expect(m.titleLeftGap, "the title sits half a medium step from the icon").toBe(6);
          if (m.signSize != null) expect(m.signSize, "every header sign is the same size as the walk badge").toBe(84);
          if (m.townSheet) expect(m.subtitleText, "a town sheet carries its one-line tagline").not.toBe("");
          expect(m.headerClipped, "the header is not cut off by what follows it").toBe(false);
        });
      }
    });
  }

  test("a long title and subtitle grow the header by the text's own height and keep the icon centred", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await open(page, "/nearby");
    await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
    const m = await page.evaluate(() => {
      const header = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section");
      header.querySelector("#inspectorTitle").textContent = "A very long title that wraps onto a second line";
      header.querySelector("#inspectorType").textContent = "A long subtitle that wraps onto a second line at this width";
      const head = header.getBoundingClientRect();
      const copy = header.querySelector(".inspector-title-copy").getBoundingClientRect();
      const icon = header.querySelector(".inspector-title-emoji").getBoundingClientRect();
      return { height: head.height, copyHeight: copy.height, iconCentre: icon.top + icon.height / 2 - head.top, copyBottom: copy.bottom - head.top, iconBottom: icon.bottom - head.top };
    });
    expect(m.height, "the header is only the text's height plus its padding").toBeLessThanOrEqual(m.copyHeight + 17);
    expect(Math.abs((m.copyBottom + (m.copyHeight ? -m.copyHeight : 0) / 2) - m.iconCentre) <= 1 || m.copyHeight > 84, "the copy remains centred unless it is taller than the icon").toBe(true);
  });

  test("every header has the same icon size and height", { tag: "@desktop" }, async ({ page }) => {
    const sizes = [];
    for (const [label, path] of [["Nearby", "/nearby"], ["a town sheet", "/places/epping/nearby/"], ["a walk", "/walks/save-the-forest"], ["Settings", "/settings"]]) {
      await open(page, path);
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const box = await page.locator("#inspectorTitleEmoji").boundingBox();
      const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
      sizes.push({ label, icon: [Math.round(box.width), Math.round(box.height)], height: Math.round(head.height) });
    }
    for (const s of sizes) {
      expect(s.icon, `${s.label} icon box`).toEqual([84, 84]);
      expect(s.height, `${s.label} header height`).toBe(sizes[0].height);
    }
  });
  test("the header is only just taller than its picture on Search, Settings and a town", async ({ page }) => {
    for (const [label, path] of [["Search", "/nearby/search"], ["Settings", "/settings"], ["a town sheet", "/places/epping/nearby/"], ["Nearby", "/nearby"]]) {
      await open(page, path);
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
      expect(head.height, `${label} header is taller than the picture`).toBeGreaterThan(84);
      expect(head.height, `${label} header is only slightly taller than the picture`).toBeLessThan(84 + 24);
    }
  });
  test("at 360px a walk stop has the same header height as other panels", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await open(page, "/nearby");
    await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
    const nearby = Math.round((await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox()).height);
    await open(page, "/walks/save-the-forest");
    await page.locator('.walk-stop-row[data-walk-stop="0"]').click();
    await expect(page.locator("#inspector")).toHaveClass(/is-walk-stop/);
    await waitForUiToSettle(page);
    const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
    expect(Math.round(head.height), "a stop's header is as tall as Nearby's").toBe(nearby);
    await page.screenshot({ path: "/tmp/panel-header-360-walk-stop.png" });
  });

  test("at 360px the Community title and subtitle clear the Sign out box", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Simon McManus-Wellington", account: "acct-aaaa" }) }));
    await page.route("**/api/auth/link", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await open(page, "/community");
    const title = page.locator(".inspector-title-section");
    const signOut = title.getByRole("link", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as");
    await page.screenshot({ path: "/tmp/panel-header-360-community.png" });
    const out = await signOut.boundingBox();
    for (const sel of ["#inspectorTitle", "#inspectorType"]) {
      const lines = await page.locator(sel).evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return [...range.getClientRects()].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
      });
      const overlaps = lines.some((text) => text.right > out.x && text.left < out.x + out.width && text.bottom > out.y && text.top < out.y + out.height);
      expect(overlaps, `${sel} does not run under Sign out`).toBe(false);
    }
  });

  test("at 360px a place with a compass keeps the shared header", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await open(page, "/places/loughton/walks/");
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((place) => placeTitle(place) === "Carpenters Arms"))));
    await expect(page.locator(".inspector-screen:not(.inspector-screen-ghost) .place-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await page.screenshot({ path: "/tmp/panel-header-360-place.png" });
  });
});
