// @ts-check
// Recording a walk for Apple Health on the walk screen (spec/spec-data-rendering.md "Recording a walk for Apple Health").
// window.__FORCE_NATIVE_SHIM__ stands in for the iOS shell, as in 40-native-shell.spec.js, with a fake ForestWalkRecorder
// that holds its walk in localStorage (the real one survives a web view reload). The Swift plugin is checked on a device.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FOREST = "save-the-forest";
const PROGRESS_KEY = "ff-walk-progress-v1";
const PUB_CRAWL = "loughton-pub-crawl";
const FIXED_NOW = Date.parse("2026-10-27T10:00:00.000Z");
const FINISH_FAILED = "Couldn't finish the recording. Try again.";
const stopCount = (walkId) => require("../../data/walks.json").walks.find((walk) => walk.id === walkId).stops.length;
const completed = (walkId) => ({ reached: [...Array(stopCount(walkId)).keys()], completedAt: FIXED_NOW });

async function runAsIosApp(page, fake) {
  await page.addInitScript((fake) => {
    const KEY = "fake-walk-recorder";
    const idle = { state: "idle", walkId: "", title: "", distanceMetres: 0, durationSeconds: 0 };
    const read = () => JSON.parse(localStorage.getItem(KEY) || JSON.stringify(idle));
    const write = (walk) => localStorage.setItem(KEY, JSON.stringify(walk));
    const calls = [];
    let watch = null;
    const fix = (where = { latitude: 51.665, longitude: 0.045 }) => ({ timestamp: Date.now(), coords: { ...where, accuracy: 8 } });
    window.__recorder = {
      calls,
      saves: fake.saves || [{ saved: true, route: true }],
      finishFailures: fake.finishFailures || 0,
      // What the walker has covered so far.
      move: (distanceMetres, durationSeconds) => write({ ...read(), distanceMetres, durationSeconds }),
    };
    window.__emitFix = (latitude, longitude) => watch && watch(fix({ latitude, longitude }));
    window.__FOREST_FINDS_BUNDLE__ = { dataVersion: "v43", generatedAt: "2026-10-27T00:00:00.000Z" };
    // API calls stay on the test server (the shell would send them to production), so walks stay switched on.
    window.__FOREST_FINDS_API_BASE__ = window.location.origin;
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: "granted" }),
          getCurrentPosition: async () => fix(),
          watchPosition: (options, callback) => { watch = callback; setTimeout(() => callback(fix()), 0); return "w1"; },
          clearWatch: async () => {},
        },
        ForestWalkRecorder: {
          available: async () => ({ available: fake.available !== false }),
          status: async () => read(),
          start: async ({ walkId, title }) => {
            calls.push(`start:${walkId}`);
            if (fake.locationOff) return { started: false, reason: "location" };
            if (fake.refused) return { started: false };
            if (read().state === "recording") return { started: read().walkId === walkId };
            write({ state: "recording", walkId, title, distanceMetres: 0, durationSeconds: 0 });
            return { started: true };
          },
          finish: async () => {
            calls.push("finish");
            // What js/native.js answers when the call fails; the walk is still being recorded.
            if (window.__recorder.finishFailures > 0) { window.__recorder.finishFailures -= 1; return idle; }
            write({ ...read(), state: "finished" });
            return read();
          },
          save: async () => {
            calls.push("save");
            const result = window.__recorder.saves.length > 1 ? window.__recorder.saves.shift() : window.__recorder.saves[0];
            if (result.saved) write({ ...read(), state: "saved" });
            return result;
          },
          discard: async () => { calls.push("discard"); write(idle); return idle; },
        },
        ForestWatch: { send: async () => {}, addListener: async () => {}, pending: async () => ({ checkIns: [] }), ack: async () => {} },
        ...(fake.lockScreen ? {
          ForestWalkActivity: {
            isSupported: async () => ({ supported: true }),
            start: async () => {},
            update: async () => {},
            stop: async () => {},
            getState: async () => ({ active: false, running: false, checkIns: [] }),
            addListener: () => {},
          },
        } : {}),
      },
    };
    window.__forestFindsGeolocationStubbed = true;
    if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {});
  }, fake);
}

async function open(page, { walkId = FOREST, app = true, progress = null, ...fake } = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  if (app) await runAsIosApp(page, fake);
  if (progress) {
    await page.addInitScript(([key, value]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value)); }, [PROGRESS_KEY, progress]);
  }
  await gotoAndWaitForMap(page, `/walks/${walkId}`);
  if (app) await page.waitForFunction(() => hasRealLocation());
  await expect(panel(page).locator(".walk-detail, .walk-complete")).toBeVisible();
  await waitForUiToSettle(page);
}

async function openWalkScreen(page, walkId) {
  await page.waitForFunction(() => loadedTowns() && loadedWalks() && walksEnabled());
  await page.evaluate((id) => openWalk(id), walkId);
}

const panel = (page) => page.locator("#inspectorBody");
const recordButton = (page) => panel(page).getByRole("button", { name: "Start and record for Apple Health" });
const chip = (page) => panel(page).locator(".walk-record-row .walk-chip");
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const heading = (page, name) => panel(page).getByRole("heading", { name });
const recorderCalls = (page) => page.evaluate(() => window.__recorder.calls);
const walkComplete = (page) => page.evaluate(([key, id]) => Boolean(JSON.parse(localStorage.getItem(key) || "{}")[id]?.completedAt), [PROGRESS_KEY, FOREST]);

// Check in at the last stop left, which completes the walk.
async function checkInAtLastStop(page, walkId = FOREST) {
  await page.evaluate(([id, index]) => {
    const stop = loadedWalkById(id).stops[index];
    walkSelectStop(index);
    window.__emitFix(stop.lat, stop.lon);
  }, [walkId, stopCount(walkId) - 1]);
  await panel(page).getByRole("button", { name: /I'm here/ }).click();
}

const allButLast = (walkId) => ({ reached: [...Array(stopCount(walkId) - 1).keys()] });

// The first tree checkpoint's own panel, from its row on the overview.
async function openCheckpointPanel(page) {
  await panel(page).locator("[data-walk-checkpoint]").first().click();
  await expect(panel(page).locator(".walk-stop-panel [data-walk-checkpoint-panel], .walk-stop-panel").first()).toBeVisible();
}

// Start recording, cover 3.3 km in 46 minutes and finish.
async function recordAndFinish(page) {
  await recordButton(page).click();
  await expect(chip(page)).toContainText("Recording");
  await page.evaluate(() => window.__recorder.move(3300, 46 * 60));
  await button(page, "Finish").click();
  await expect(heading(page, "Walk recorded")).toBeVisible();
}

test.describe("recording a walk for Apple Health", () => {
  test("the website shows nothing about recording", async ({ page }) => {
    await open(page, { app: false });
    await expect(button(page, "Start the walk")).toBeVisible();
    await expect(recordButton(page)).toHaveCount(0);
    await button(page, "Start the walk").click();
    await expect(panel(page).locator(".walk-stop-panel")).toBeVisible();
    await expect(panel(page).locator(".walk-record-row")).toHaveCount(0);
  });

  test("an iPhone or iPad without Apple Health shows nothing about recording", async ({ page }) => {
    await open(page, { available: false });
    await expect(button(page, "Start the walk")).toBeVisible();
    await expect(recordButton(page)).toHaveCount(0);
  });

  test("starting and recording opens the first stop, and the figures follow the walk without moving focus", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await expect(panel(page).locator(".walk-stop-panel")).toBeVisible();
    await expect(chip(page)).toHaveText("\u25cfRecording \u00b7 0 m \u00b7 0 min");
    await expect(page.locator("#walkLive")).toHaveText("Recording started.");
    expect(await recorderCalls(page)).toEqual([`start:${FOREST}`]);

    await button(page, "Finish").focus();
    const stop = await panel(page).locator(".walk-stop-panel").elementHandle();
    await page.evaluate(() => window.__recorder.move(1200, 14 * 60));
    await expect(chip(page)).toContainText("1.2 km \u00b7 14 min", { timeout: 15_000 });
    await expect(button(page, "Finish")).toBeFocused();
    expect(await stop.evaluate((node) => node.isConnected)).toBe(true);

    // The overview shows the row where the record button was.
    await button(page, "All stops").click();
    await expect(chip(page)).toContainText("1.2 km");
    await expect(recordButton(page)).toHaveCount(0);
  });

  // Playwright's text matchers treat a non-breaking space as a plain space, so read the raw text.
  test("the chip never breaks a distance or time from its unit", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await page.evaluate(() => window.__recorder.move(1200, 65 * 60));
    await expect(chip(page)).toContainText("1 h 5 min", { timeout: 15_000 });
    const words = await chip(page).locator("[data-walk-record-words]").evaluate((node) => node.textContent);
    expect(words).toBe("Recording \u00b7 1.2\u00a0km \u00b7 1\u00a0h\u00a05\u00a0min");
  });

  test("finishing early and saving keeps the walk unfinished, and Saved is not shown again after leaving", async ({ page }) => {
    await open(page);
    await recordAndFinish(page);
    await expect(panel(page).locator(".walk-complete-tile")).toHaveText(["3.3 kmdistance", "46 mintime"]);
    await expect(panel(page)).toContainText("Your route stays on your iPhone.");
    await expect(button(page, "Save to Apple Health")).toBeFocused();
    expect(await walkComplete(page)).toBe(false);

    await button(page, "Save to Apple Health").click();
    await expect(panel(page)).toContainText("\u2713 Saved to Apple Health");
    await expect(panel(page)).toContainText("See it in the Fitness app, with your route.");
    await expect(page.locator("#walkLive")).toHaveText("Saved to Apple Health.");
    await expect(button(page, "Share")).toBeVisible();
    await expect(button(page, "Next walk")).toBeFocused();

    await page.evaluate((id) => openWalk(id), FOREST);
    await expect(recordButton(page)).toBeVisible();
    await expect(heading(page, "Walk recorded")).toHaveCount(0);
  });

  test("a walk saved without its route says so", async ({ page }) => {
    await open(page, { saves: [{ saved: true, route: false }] });
    await recordAndFinish(page);
    await button(page, "Save to Apple Health").click();
    await expect(panel(page)).toContainText("Saved without the route.");
  });

  for (const [reason, title, words] of [
    ["denied", "Apple Health is off for this app", "Allow it in Settings \u203a Health \u203a Data Access & Devices."],
    ["failed", "Couldn't save to Apple Health", "Your walk is still here. Try again."],
    ["unavailable", "Couldn't save to Apple Health", "Your walk is still here. Try again."],
  ]) {
    test(`a save that is ${reason} says why and can be tried again`, async ({ page }) => {
      await open(page, { saves: [{ saved: false, reason }, { saved: true, route: true }] });
      await recordAndFinish(page);
      await button(page, "Save to Apple Health").click();
      await expect(panel(page)).toContainText(title);
      await expect(panel(page)).toContainText(words);
      await expect(page.locator("#walkLive")).toContainText(title);
      await expect(button(page, "Don't save")).toBeVisible();
      await expect(button(page, "Try again")).toBeFocused();
      await button(page, "Try again").click();
      await expect(panel(page)).toContainText("\u2713 Saved to Apple Health");
    });
  }

  test("Don't save throws the recording away and returns to the walk", async ({ page }) => {
    await open(page);
    await recordAndFinish(page);
    await button(page, "Don't save").click();
    await expect(recordButton(page)).toBeVisible();
    await expect(page.locator("#walkLive")).toHaveText("Recording not saved.");
    expect(await recorderCalls(page)).toEqual([`start:${FOREST}`, "finish", "discard"]);
  });

  test("a walk finished early is never shown as complete: save, on to the next walk, then Back", async ({ page }) => {
    await open(page);
    await recordAndFinish(page);
    await button(page, "Save to Apple Health").click();
    await expect(panel(page)).toContainText("\u2713 Saved to Apple Health");
    await button(page, "Next walk").click();
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
    await page.goBack();
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await expect(panel(page).locator(".walk-detail")).toBeVisible();
    await expect(heading(page, "Walk complete")).toHaveCount(0);
  });

  test("a walk finished early is never shown as complete: Don't save, then Back", async ({ page }) => {
    await open(page);
    await recordAndFinish(page);
    await button(page, "Don't save").click();
    await expect(recordButton(page)).toBeVisible();
    await page.goBack();
    // Back is the stop the walk was finished from.
    await expect(panel(page).locator(".walk-stop-panel")).toBeVisible();
    await expect(heading(page, "Walk complete")).toHaveCount(0);
  });

  test("a link to the finish of a walk that is not finished opens the walk", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [PROGRESS_KEY, { [FOREST]: allButLast(FOREST) }]);
    await gotoAndWaitForMap(page, `/walks/${FOREST}#complete`);
    await expect(panel(page).locator(".walk-detail")).toBeVisible();
    await expect(heading(page, "Walk complete")).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe("");
  });

  test("Forward to the finish of a walk that was started again opens the walk", async ({ page }) => {
    await open(page, { app: false, progress: { [FOREST]: completed(FOREST) } });
    await page.evaluate((id) => openWalk(id, { complete: true }), FOREST);
    await expect(heading(page, "Walk complete")).toBeVisible();
    await page.goBack();
    await button(page, "Start again").click();
    await button(page, "Yes, start again").click();
    await expect(button(page, "Start the walk")).toBeVisible();

    await page.goForward();
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    await expect(panel(page).locator(".walk-detail")).toBeVisible();
    await expect(heading(page, "Walk complete")).toHaveCount(0);
  });

  test("another walk's complete card still carries the recording, and can finish it", async ({ page }) => {
    await open(page, { progress: { [PUB_CRAWL]: completed(PUB_CRAWL) } });
    await recordButton(page).click();
    await page.evaluate((id) => openWalk(id, { complete: true }), PUB_CRAWL);
    await expect(heading(page, "Walk complete")).toBeVisible();
    await expect(chip(page)).toContainText("Recording \u00b7 Save the forest \u00b7");
    await button(page, "Finish").click();
    await expect(heading(page, "Walk recorded")).toBeVisible();
  });

  test("a recording that cannot be finished after the last check-in says so, and Finish can be tried again", async ({ page }) => {
    await open(page, { finishFailures: 1, progress: { [FOREST]: allButLast(FOREST) } });
    await recordButton(page).click();
    await checkInAtLastStop(page);
    await expect(heading(page, "Walk complete")).toBeVisible();
    await expect(panel(page).getByText(FINISH_FAILED)).toBeVisible();
    await expect(page.locator("#walkLive")).toHaveText(FINISH_FAILED);
    // It does not keep retrying by itself.
    expect((await recorderCalls(page)).filter((call) => call === "finish")).toHaveLength(1);
    await button(page, "Finish").click();
    await expect(heading(page, "Walk recorded")).toBeVisible();
  });

  test("Start and record offers the lock screen, as Start the walk does", async ({ page }) => {
    await open(page, { lockScreen: true });
    await expect(page.locator(".walk-lock-row")).toBeVisible();
    await recordButton(page).click();
    await expect(page.getByRole("dialog", { name: "Follow this walk on your lock screen?" })).toBeVisible();
  });

  test("a walk completed by a check-in while another screen is open finishes its recording", async ({ page }) => {
    await open(page, { progress: { [FOREST]: allButLast(FOREST) } });
    await recordButton(page).click();
    await openWalkScreen(page, PUB_CRAWL);
    await page.evaluate(([id, index]) => applyWatchCheckIn(loadedWalkById(id), index), [FOREST, stopCount(FOREST) - 1]);
    await expect.poll(async () => (await recorderCalls(page)).filter((call) => call === "finish").length).toBe(1);
  });

  test("a Finish that fails says so on screen and keeps the recording", async ({ page }) => {
    await open(page, { finishFailures: 1 });
    await recordButton(page).click();
    await button(page, "Finish").click();
    await expect(panel(page).getByText(FINISH_FAILED)).toBeVisible();
    await expect(chip(page)).toContainText("Recording");
    await expect(button(page, "Finish")).toBeFocused();
    await button(page, "All stops").click();
    await expect(panel(page).getByText(FINISH_FAILED)).toHaveCount(0);
  });

  test("a tree checkpoint panel carries the recording", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await button(page, "All stops").click();
    await openCheckpointPanel(page);
    await expect(chip(page)).toContainText("Recording");
    await expect(button(page, "Finish")).toBeVisible();
  });

  test("any other refusal to start says so under the button", async ({ page }) => {
    await open(page, { refused: true });
    await recordButton(page).click();
    await expect(panel(page).getByText("Couldn't start recording. Try again.")).toBeVisible();
    await expect(page.locator("#walkLive")).toHaveText("Couldn't start recording. Try again.");
    await expect(recordButton(page)).toBeVisible();
  });

  for (const [where, progress, complete] of [["overview", null, false], ["complete card", { [PUB_CRAWL]: completed(PUB_CRAWL) }, true]]) {
    test(`another walk's long chip fits a 320px screen on its ${where}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await open(page, { progress });
      await recordButton(page).click();
      await page.evaluate(() => window.__recorder.move(12300, 3 * 3600 + 45 * 60));
      await page.evaluate(([id, done]) => openWalk(id, { complete: done }), [PUB_CRAWL, complete]);
      await expect(chip(page)).toContainText("3 h 45 min", { timeout: 15_000 });
      // The words stay inside their chip, and the chip stops short of Finish.
      const [words, box, finish] = await Promise.all([chip(page).locator("[data-walk-record-words]").boundingBox(), chip(page).boundingBox(), button(page, "Finish").boundingBox()]);
      expect(words.x + words.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(finish.x);
      const sheet = await panel(page).boundingBox();
      expect(finish.x + finish.width).toBeLessThanOrEqual(sheet.x + sheet.width + 0.5);
    });
  }

  test("an unsaved walk is still offered after a reload, and no other walk can replace it", async ({ page }) => {
    await open(page);
    await recordAndFinish(page);
    await page.reload();
    await page.waitForFunction(() => routerBooting === false);
    await openWalkScreen(page, FOREST);
    await expect(heading(page, "Walk recorded")).toBeVisible();
    await expect(button(page, "Save to Apple Health")).toBeVisible();

    await page.evaluate(() => openWalk("loughton-pub-crawl"));
    await expect(button(page, "Start the walk")).toBeVisible();
    await expect(recordButton(page)).toHaveCount(0);

    await page.evaluate((id) => openWalk(id), FOREST);
    await expect(heading(page, "Walk recorded")).toBeVisible();
  });

  test("another walk's screen names the walk being recorded and can finish it", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await page.evaluate(() => openWalk("loughton-pub-crawl"));
    await expect(chip(page)).toContainText("Recording \u00b7 Save the forest \u00b7");
    await expect(recordButton(page)).toHaveCount(0);
    await button(page, "Finish").click();
    await expect(heading(page, "Walk recorded")).toBeVisible();
    await expect(panel(page).locator(".walk-complete-sub").first()).toHaveText("Save the forest");
  });

  test("the last check-in while recording finishes it on the walk recorded screen", async ({ page }) => {
    // Every stop of the walk but the last is already checked in.
    const stops = require("../../data/walks.json").walks.find((walk) => walk.id === FOREST).stops.length;
    const last = stops - 1;
    await open(page, { progress: { [FOREST]: { reached: [...Array(last).keys()] } } });
    await recordButton(page).click();
    await expect(panel(page).locator(".walk-stop-panel")).toBeVisible();
    await page.evaluate((index) => {
      const stop = loadedWalkById("save-the-forest").stops[index];
      walkSelectStop(index);
      window.__emitFix(stop.lat, stop.lon);
    }, last);
    await panel(page).getByRole("button", { name: /I'm here/ }).click();
    await expect(heading(page, "Walk recorded")).toBeVisible();
    await expect(button(page, "Save to Apple Health")).toBeVisible();
    expect(await walkComplete(page)).toBe(true);
    // Not saving leaves the completed walk's own card.
    await button(page, "Don't save").click();
    await expect(heading(page, "Walk complete")).toBeVisible();
  });

  test("with precise location off it says what to turn on, and Start the walk still works", async ({ page }) => {
    await open(page, { locationOff: true });
    await recordButton(page).click();
    const message = "Turn on Location with Precise Location in Settings to record this walk.";
    await expect(panel(page).getByText(message)).toBeVisible();
    await expect(page.locator("#walkLive")).toHaveText(message);
    await button(page, "Start the walk").click();
    await expect(panel(page).locator(".walk-stop-panel")).toBeVisible();
    await expect(panel(page).locator(".walk-record-row")).toHaveCount(0);
  });
});

test.describe("recording a walk: screen states", () => {
  // `target` is the text that names the state: it must be on screen in the picture.
  const shoot = async (page, name, target) => {
    if (name === "walk-record-finish-failed.png") {
      // The failure is the named state: center that message consistently regardless of
      // how far the Finish button was scrolled into view during the preceding tap.
      await target.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await waitForUiToSettle(page);
    } else await target.scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(target).toBeInViewport(name === "walk-record-finish-failed.png" ? { ratio: 1 } : {});
    await expect(page).toHaveScreenshot(name);
  };

  test("snapshot: walk screen with the Apple Health record button", async ({ page }) => {
    await open(page);
    await shoot(page, "walk-record-button.png", recordButton(page));
  });

  test("snapshot: walk stop while recording", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await expect(chip(page)).toBeVisible();
    await shoot(page, "walk-record-recording.png", chip(page));
  });

  test("snapshot: walk recorded, not yet saved", async ({ page }) => {
    await open(page);
    await recordAndFinish(page);
    await shoot(page, "walk-record-finished.png", heading(page, "Walk recorded"));
  });

  for (const [state, result, text] of [
    ["saved", { saved: true, route: true }, "Saved to Apple Health"],
    ["saved-no-route", { saved: true, route: false }, "Saved without the route."],
    ["denied", { saved: false, reason: "denied" }, "Apple Health is off for this app"],
    ["failed", { saved: false, reason: "failed" }, "Couldn't save to Apple Health"],
  ]) {
    test(`snapshot: walk recorded, save ${state}`, async ({ page }) => {
      await open(page, { saves: [result] });
      await recordAndFinish(page);
      await button(page, "Save to Apple Health").click();
      await expect(panel(page)).toContainText(text);
      await shoot(page, `walk-record-${state}.png`, panel(page).getByText(text));
    });
  }

  test("snapshot: walk screen with location off for recording", async ({ page }) => {
    await open(page, { locationOff: true });
    await recordButton(page).click();
    const message = panel(page).getByText("Turn on Location with Precise Location");
    await expect(message).toBeVisible();
    await shoot(page, "walk-record-location-off.png", message);
  });

  test("snapshot: walk overview while recording", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await button(page, "All stops").click();
    await shoot(page, "walk-record-overview.png", chip(page));
  });

  test("snapshot: another walk's screen while recording", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await openWalkScreen(page, PUB_CRAWL);
    await expect(chip(page)).toContainText("Save the forest");
    await shoot(page, "walk-record-other-walk.png", chip(page));
  });

  test("snapshot: tree checkpoint while recording", async ({ page }) => {
    await open(page);
    await recordButton(page).click();
    await button(page, "All stops").click();
    await openCheckpointPanel(page);
    await shoot(page, "walk-record-checkpoint.png", chip(page));
  });

  test("snapshot: walk complete while recording another walk", async ({ page }) => {
    await open(page, { progress: { [PUB_CRAWL]: completed(PUB_CRAWL) } });
    await recordButton(page).click();
    await page.evaluate((id) => openWalk(id, { complete: true }), PUB_CRAWL);
    await expect(heading(page, "Walk complete")).toBeVisible();
    await shoot(page, "walk-record-complete-other.png", chip(page));
  });

  test("snapshot: walk recording could not be finished", async ({ page }) => {
    await open(page, { finishFailures: 1 });
    // This is the finish-error screen, not a route still loading. If Record is
    // pressed before the graph arrives, the first fit intentionally keeps 25%
    // slack and may retain it when the route fits, so both resting zooms are valid.
    // Wait for the real graph before the reader's action, not a forced camera fit.
    await page.waitForFunction(() => {
      ensureRoutingGraph();
      return state.routingGraphReady && Boolean(state.routingGraph) && !state.routingGraphBuilding && !state.routingGraphStale;
    });
    await waitForUiToSettle(page);
    await recordButton(page).click();
    await button(page, "Finish").click();
    await shoot(page, "walk-record-finish-failed.png", panel(page).getByText(FINISH_FAILED));
  });

  test("snapshot: walk recording could not start", async ({ page }) => {
    await open(page, { refused: true });
    await recordButton(page).click();
    await shoot(page, "walk-record-start-failed.png", panel(page).getByText("Couldn't start recording. Try again."));
  });
});
