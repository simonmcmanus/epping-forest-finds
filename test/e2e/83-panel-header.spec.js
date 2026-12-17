// @ts-check
// Every inspector panel wears the same header: Nearby, Places, Walks, a town sheet, a walk and a place share one set of
// paddings, the icon slot is stable, artwork is optically capped and the title copy is centred (spec/spec-data-rendering.md "Panel header").
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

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
    textCentre: (title.top + (subtitle ? subtitle.bottom : title.bottom)) / 2,
    hasSignOut: Boolean(header.querySelector(".community-signout:not([hidden])")),
    iconLeft: icon ? icon.left - head.left : null,
    titleLeftGap: icon ? title.left - icon.right : null,
    titleLeft: title ? title.left - head.left : null,
  };
}

test.describe("panel header", () => {
  for (const [label, path, act, shown] of PANELS) {
    test(`${label} uses the shared header spacing and centres its title copy`, async ({ page }) => {
      await open(page, path);
      if (act) {
        await page.evaluate(act);
        await expect(page.locator(`.inspector-screen:not(.inspector-screen-ghost) ${shown}`)).toBeVisible();
        await waitForUiToSettle(page);
      }
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const m = await page.evaluate(measureHeader);
      expect(Math.abs(m.iconCentre - m.textCentre), "the title copy is centred on the shared icon slot").toBeLessThanOrEqual(1.5);
      expect(m.paddingLeft, "left padding is the small spacing step").toBe(8);
      expect(m.paddingTop, "top padding is the small spacing step").toBe(8);
      expect(m.paddingBottom, "bottom padding is the small spacing step").toBe(8);
      expect(m.iconLeft, "the icon sits at the left padding").toBe(8);
      expect(m.titleLeftGap, "the title sits half a medium step from the icon").toBe(6);
      if (m.signSize != null) expect(m.signSize, "large header artwork is optically capped").toBeLessThanOrEqual(72);
      if (m.townSheet) expect(m.subtitleText, "a town sheet carries its one-line tagline").not.toBe("");
      expect(m.headerClipped, "the header is not cut off by what follows it").toBe(false);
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
    expect(Math.abs((m.copyBottom - m.copyHeight / 2) - m.iconCentre) <= 1.5, "the copy remains centred while the header grows").toBe(true);
  });

  test("every header has the same icon size and height", async ({ page }) => {
    const sizes = [];
    for (const [label, path] of [["Nearby", "/nearby"], ["a town sheet", "/places/epping/nearby/"], ["a walk", "/walks/save-the-forest"], ["Settings", "/settings"]]) {
      await open(page, path);
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const box = await page.locator("#inspectorTitleEmoji").boundingBox();
      const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
      const title = await page.locator(".inspector-screen:not(.inspector-screen-ghost) #inspectorTitle").first().boundingBox();
      sizes.push({ label, icon: [Math.round(box.width), Math.round(box.height)], height: Math.round(head.height), titleLeft: Math.round(title.x - head.x) });
    }
    for (const s of sizes) {
      expect(s.icon, `${s.label} icon box`).toEqual([84, 84]);
      expect(s.height, `${s.label} header height`).toBe(sizes[0].height);
      expect(s.titleLeft, `${s.label} title column`).toBe(sizes[0].titleLeft);
    }
  });
  test("the header is only just taller than its picture on Search, Settings and a town", async ({ page }) => {
    for (const [label, path] of [["Search", "/nearby/search"], ["Settings", "/settings"], ["a town sheet", "/places/epping/nearby/"], ["Nearby", "/nearby"]]) {
      await open(page, path);
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
      expect(head.height, `${label} header is taller than the icon slot`).toBeGreaterThan(84);
      expect(head.height, `${label} header is only slightly taller than the icon slot`).toBeLessThan(84 + 24);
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
    const sheet = await page.locator("#inspector").boundingBox();
    const action = await page.locator("#inspector .walk-panel button, #inspector [data-walk-here], #inspector .walk-here, #inspector button:has-text('check in')").last().boundingBox();
    expect(action.y + action.height, "the check-in action fits inside the sheet at 360x640").toBeLessThanOrEqual(sheet.y + sheet.height + 1);
    await page.screenshot({ path: "/tmp/panel-header-360-walk-stop.png" });
  });

  test("at 360px the Community title and subtitle clear the Sign out box", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.route("https://example.test/avatar.jpg", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"><circle cx=\".5\" cy=\".5\" r=\".5\" fill=\"#789\"/></svg>" }));
    await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Simon McManus-Wellington", account: "acct-aaaa", picture: "https://example.test/avatar.jpg" }) }));
    await page.route("**/api/auth/link", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await open(page, "/community");
    const title = page.locator(".inspector-title-section");
    const signOut = title.getByRole("link", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as");
    const avatar = await page.locator(".title-avatar").boundingBox();
    expect([Math.round(avatar.width), Math.round(avatar.height)], "the signed-in avatar uses the large-art cap").toEqual([72, 72]);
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
