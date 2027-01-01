/**
 * The phone bottom sheet rests at one height on every screen and state, so moving between the top-level
 * screens never animates its height. A dragged height holds until a screen change, not an in-screen change.
 * spec/spec-data-rendering.md "Town sheet and Walks" (sheet height), css/map-ui.css.
 */
const { test, expect } = require("@playwright/test");
const { goNearbyOpen, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 } });

async function boot(page, path) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await gotoAndWaitForMap(page, path);
  await waitForUiToSettle(page);
}

const sheetHeight = (page) => page.locator("#inspector").evaluate((el) => Math.round(el.getBoundingClientRect().height));
const settledSheetHeight = async (page) => {
  await waitForUiToSettle(page);
  return sheetHeight(page);
};
const cardUp = (page, up) => page.evaluate((hidden) => { const c = document.getElementById("consentBanner"); if (c) c.hidden = hidden; }, !up);

test.describe("one resting sheet height", () => {
  test("the sheet keeps one height on every screen, and a dragged height lasts only until a screen change", async ({ page }) => {
    await boot(page, "/nearby");
    await test.step("a dragged sheet height returns to the default on a screen change and survives an in-screen change", async () => {
      const rest = await settledSheetHeight(page);
      await page.locator("#inspectorDragHandle").focus();
      await page.keyboard.press("End");
      await expect(page.locator("#inspectorDragHandle")).toHaveAttribute("aria-valuenow", "85");
      const dragged = await settledSheetHeight(page);
      expect(dragged).toBeGreaterThan(rest + 80);
      await page.locator("#inspectorBody").evaluate((el) => { el.scrollTop = 40; });
      await waitForUiToSettle(page);
      expect(await settledSheetHeight(page), "scrolling keeps the dragged height").toBe(dragged);
      await page.locator("#settingsToggle").click();
      await waitForUiToSettle(page);
      expect(await settledSheetHeight(page), "a screen change returns to the default").toBe(rest);
    });
    await goNearbyOpen(page);
    await waitForUiToSettle(page);
    await test.step("Nearby, Search, Settings, Community, choosing a town and the first-run card all share one sheet height", async () => {
      await cardUp(page, false);
      const withCard = await settledSheetHeight(page);
      await cardUp(page, true);
      const nearby = await settledSheetHeight(page);
      expect(withCard, "the first-run card does not change the sheet").toBe(nearby);
      expect(nearby / 844, "about half the screen").toBeGreaterThan(0.45);
      expect(nearby / 844).toBeLessThan(0.55);
      for (const id of ["searchToggle", "settingsToggle", "reportToggle"]) {
        await page.locator(`#${id}`).click();
        await waitForUiToSettle(page);
        expect(await settledSheetHeight(page), id).toBe(nearby);
      }
      await page.evaluate(() => navigateInApp("/places/"));
      await waitForUiToSettle(page);
      await page.evaluate(() => { if (!state.townChoosing) openTownPicker(); });
      await page.waitForFunction(() => state.townChoosing === true);
      // Explore is the exception: its panel is folded to the title and tabs, with or without the card.
      const folded = await settledSheetHeight(page);
      expect(folded, "choosing a town").toBeLessThan(nearby / 2);
      await cardUp(page, false);
      expect(await settledSheetHeight(page), "choosing a town under the card").toBe(folded);
      await cardUp(page, true);
      await waitForUiToSettle(page);
      const frame = await page.evaluate(() => {
        const dpr = pixelRatio();
        const open = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        const ys = allTownsFitPoints().map((point) => worldToScreen(point).y / dpr);
        return { minY: Math.min(...ys), maxY: Math.max(...ys), openTop: open.y / dpr, openBottom: (open.y + open.height) / dpr };
      });
      const sheetTop = (await page.locator("#inspector").boundingBox()).y;
      expect(frame.minY, "the towns sit inside the open map").toBeGreaterThanOrEqual(frame.openTop - 1);
      expect(frame.maxY, "the towns sit above the sheet").toBeLessThanOrEqual(Math.min(frame.openBottom, sheetTop) + 1);
    });
  });

  // The Explore panel's tab strip (Places | Walks) is never clipped at the foot of the sheet, on a tall and a short phone.
  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
    for (const path of ["/places", "/nearby"]) {
      for (const located of [false, true]) {
        test(`the forest panel's tabs sit whole inside the sheet: ${size.width}x${size.height} ${path}, location ${located ? "answered" : "not answered"}, first-run card down and up`, async ({ page, context }) => {
          await page.setViewportSize(size);
          if (located) {
            await context.grantPermissions(["geolocation"]);
            await context.setGeolocation({ latitude: 51.6396, longitude: 0.0538 });
          }
          await boot(page, path);
          if (path === "/places") {
            await page.evaluate(() => { if (!state.townChoosing) openTownPicker(); });
            await page.waitForFunction(() => state.townChoosing === true);
          }
          for (const card of [false, true]) {
            await test.step(`the forest panel's tabs sit whole inside the sheet: ${size.width}x${size.height} ${path}, location ${located ? "answered" : "not answered"}, first-run card ${card ? "up" : "down"}`, async () => {
            await cardUp(page, !card);
            await waitForUiToSettle(page);
            const tabs = page.locator("#inspector .town-tabs .town-tab");
            await expect(tabs).toHaveCount(path === "/places" ? 2 : 0);
            const sheet = await page.locator("#inspector").boundingBox();
            for (let i = 0; i < await tabs.count(); i++) {
              const tab = tabs.nth(i);
              await expect(tab).toBeVisible();
              const box = await tab.boundingBox();
              const label = await tab.innerText();
              expect(box.height, `${label} tab is whole`).toBeGreaterThanOrEqual(40);
              expect(box.y, `${label} tab starts inside the sheet`).toBeGreaterThanOrEqual(sheet.y);
              expect(box.y + box.height, `${label} tab ends above the sheet's bottom edge`).toBeLessThanOrEqual(sheet.y + sheet.height + 0.5);
              // Nothing between the tab and the sheet's edge clips it, and its label is what a tap at its foot lands on.
              const clip = await tab.evaluate((el) => {
                let bottom = Infinity;
                for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
                  const o = getComputedStyle(p).overflowY;
                  if (o !== "visible") bottom = Math.min(bottom, p.getBoundingClientRect().bottom);
                }
                const b = el.getBoundingClientRect();
                const hit = document.elementFromPoint(b.left + b.width / 2, b.bottom - 2);
                return { bottom, hitsTab: !!hit && hit.closest(".town-tab") === el };
              });
              expect(box.y + box.height, `${label} tab is not clipped by the sheet or its scroll area`).toBeLessThanOrEqual(clip.bottom + 0.5);
              expect(clip.hitsTab, `${label} tab's foot is uncovered`).toBe(true);
            }
            });
          }
        });
      }
    }
  }
});

// The least a stop's sheet may be (css/inspector.css .is-walk-stop), so "I'm here" shows on a short phone.
const SHORT_PHONE_STOP_HEIGHT = 370;

test.describe("walks and the sheet height", () => {
  const sizes = [{ width: 360, height: 640 }, { width: 390, height: 844 }];
  for (const size of sizes) {
    test(`a walk rests at the normal height and a stop keeps it, never under 370px, with the map still showing, at ${size.width}px`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.addInitScript(() => { localStorage.setItem("ff-location-v1", "declined"); localStorage.setItem("ff-track-v1", "0"); localStorage.setItem("ff-motion-v1", "declined"); });
      await boot(page, "/nearby");
      const rest = await settledSheetHeight(page);
      await page.goto("/walks/save-the-forest");
      await page.waitForFunction(() => typeof walkScreen === "function" && walkScreen());
      await waitForUiToSettle(page);
      expect(await settledSheetHeight(page), "the walk overview").toBe(rest);
      await page.locator('.walk-stop-row[data-walk-stop="0"]').click();
      await expect(page.locator("#inspector")).toHaveClass(/is-walk-stop/);
      let atStop = null;
      for (const stopIndex of [0, 1]) {
        if (stopIndex) await page.evaluate((index) => { const s = walkScreen(); openWalk(s.walkId, { stopIndex: index }); }, stopIndex);
        await waitForUiToSettle(page);
        const sheet = await settledSheetHeight(page);
        // The usual resting height, so the route shows on the map above; a short phone keeps 370px for "I'm here".
        expect(sheet, `stop ${stopIndex + 1} rests at the usual height, or the short phone's minimum`).toBe(Math.max(rest, SHORT_PHONE_STOP_HEIGHT));
        atStop = atStop ?? sheet;
        expect(sheet, `stop ${stopIndex + 1}: every stop has one height`).toBe(atStop);
        expect((await page.locator("#inspector").boundingBox()).y, `stop ${stopIndex + 1} leaves map above`).toBeGreaterThan(24);
      }
      await page.getByRole("button", { name: "All stops" }).click();
      await waitForUiToSettle(page);
      expect(await settledSheetHeight(page), "back on the walk").toBe(rest);
    });
  }

  test("a size the reader dragged survives a stage change within the walk", async ({ page }) => {
    await boot(page, "/walks/save-the-forest");
    await page.locator('.walk-stop-row[data-walk-stop="0"]').click();
    await waitForUiToSettle(page);
    await page.locator("#inspectorDragHandle").focus();
    await page.keyboard.press("Home");
    const dragged = await settledSheetHeight(page);
    await page.evaluate(() => { const s = walkScreen(); openWalk(s.walkId, { stopIndex: 1 }); });
    await waitForUiToSettle(page);
    expect(await settledSheetHeight(page)).toBe(dragged);
  });
});
