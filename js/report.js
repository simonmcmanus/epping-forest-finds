// Epping Forest Finds — Report: the Report screen's form, photo handling, the send-or-queue path, and the location-issue report on a place.
//
// A classic script loaded before js/app.js (see app.html). It holds function declarations only,
// so it runs no code at load time; every value these functions read is declared in app.js or an
// earlier script, and they are first called once boot() has begun.

function openReportModal() {
  if (typeof dismissOnboarding === "function") dismissOnboarding();
  if (typeof trackGaScreenView === "function") trackGaScreenView("Report");
  // See the matching comment in openFiltersScreen.
  exitClusterExpansion();
  clearSelectionClusterRecord();
  state.selected = { type: "report", item: null };
  setInspectorSelectionChrome({ emoji: appIconHtml("feedback", "app-icon title-icon"), showBack: true, preserveNavHighlight: true });
  setNavScreenActive(els.reportToggle);
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = "Feedback";
  els.inspectorType.textContent = "Report a bug, send a comment or tell us what's missing";
  transitionInspectorBody(reportFormHtml(), "forward", () => {
    const detailsInput = document.getElementById("reportDetails");
    if (detailsInput) {
      // Keep the new Feedback screen at its top. Keyboard avoidance will scroll the
      // field into view later if the viewport actually shrinks on a phone.
      detailsInput.focus({ preventScroll: true });
    }
  });
  bindReportFormHandlers();
  setReportStatus("");
  updateReportLocationLabel();
  springInspectorBack();
  updateCompassOverlay();
  syncHashFromSelection();
  requestDraw();
}

function reportFormHtml() {
  let draft = {};
  try {
    const raw = localStorage.getItem(REPORT_DRAFT_KEY);
    if (raw) draft = JSON.parse(raw);
  } catch {}
  const detailsValue = draft.details || "";
  const online = navigator.onLine;
  return `<div class="report-screen">
    <button class="button button-ghost" type="button" data-action="nearby-missing" data-origin="feedback">Something missing from the map?</button>
    <form id="reportForm" class="report-form">
      <p class="report-intro">We welcome comments and bug reports. It helps us improve the app for everyone.</p>
      <label for="reportDetails">What did you notice?
        <textarea id="reportDetails" class="report-textarea" placeholder="What went wrong, or what would you like to see?" required>${escapeHtml(detailsValue)}</textarea>
      </label>
      ${reportPhotoFieldHtml("reportPhoto")}
      ${communityPublicNoticeHtml()}
      <p id="reportStatus" class="report-status" aria-live="polite"></p>
      <p id="reportOutboxNote" class="report-note" aria-live="polite" hidden></p>
      <p id="reportOfflineNote" class="report-note report-offline-note"${online ? " hidden" : ""}>You're offline. Your report will be saved and sent automatically when you're back online.</p>
      <div class="report-form-actions">
        <button id="reportCancel" class="button button-ghost" type="button">Cancel</button>
        <button id="reportSubmit" class="button" type="submit">Submit</button>
      </div>
    </form>
    </div>`;
}

// `capture="environment"` asks a phone for its rear camera, where supported. Browsers which
// do not expose a camera still present their normal image picker, so reporting stays simple on
// desktop and for users who already have a useful picture.
function reportPhotoFieldHtml(inputId, hint = "Take a photo of the tree tag, or choose an existing picture.") {
  return `<div class="report-photo-field">
      <label for="${inputId}">Photo (optional)
        <input id="${inputId}" class="report-photo-input" type="file" accept="image/*" capture="environment">
      </label>
      <p class="report-note report-photo-note">${escapeHtml(hint)}</p>
      <p class="report-photo-status" aria-live="polite"></p>
    </div>`;
}

function bindReportFormHandlers() {
  populateReportLocation();

  const cancelButton = document.getElementById("reportCancel");
  if (cancelButton) {
    cancelButton.addEventListener("click", () => {
      goToInitialView();
    });
  }

  const form = document.getElementById("reportForm");
  if (form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      await submitReportForm();
    });
  }

  // Save draft to localStorage as the user types
  function saveDraft() {
    const detailsInput = document.getElementById("reportDetails");
    try {
      localStorage.setItem(REPORT_DRAFT_KEY, JSON.stringify({
        details: detailsInput ? detailsInput.value : "",
      }));
    } catch {}
  }
  const detailsInput = document.getElementById("reportDetails");
  if (detailsInput) detailsInput.addEventListener("input", saveDraft);
  bindReportPhotoInput(document.getElementById("reportPhoto"));
  // A browser's own scroll-into-view-on-focus is free to pick an odd ancestor/offset in the
  // cramped landscape keyboard-avoiding layout; re-assert our own nearest-both-axes scroll
  // whenever the field is (re)focused, however that focus happened, so it's deterministic.
  if (detailsInput) detailsInput.addEventListener("focus", () => {
    detailsInput.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  // Show or hide the offline note when connectivity changes (submitting stays possible: it queues)
  function updateOnlineState() {
    const offlineNote = document.getElementById("reportOfflineNote");
    if (!offlineNote) return; // form has been removed from DOM
    const online = navigator.onLine;
    if (offlineNote) offlineNote.hidden = online;
  }
  window.addEventListener("online", updateOnlineState);
  window.addEventListener("offline", updateOnlineState);

  // "N waiting to send" for anything parked in the outbox (js/outbox.js).
  function showOutboxPending(pending) {
    const note = document.getElementById("reportOutboxNote");
    if (!note) return;
    note.hidden = !pending;
    note.textContent = pending ? `${pending} report${pending === 1 ? "" : "s"} waiting to send` : "";
  }
  window.addEventListener("outbox:change", (event) => showOutboxPending(event.detail.pending));
  outboxList().then((items) => showOutboxPending(items.length));
}

function bindReportPhotoInput(input) {
  if (!input) return;
  const status = input.closest(".report-photo-field")?.querySelector(".report-photo-status");
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    if (!status) return;
    status.textContent = file ? `Photo ready: ${file.name}` : "";
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read photo"));
    reader.readAsDataURL(file);
  });
}

// Modern phone photos are much larger than an issue report needs. Scale them down before
// posting so a tree-tag picture works on ordinary mobile connections and within function limits.
async function prepareReportPhoto(file) {
  if (!file) return null;
  if (!String(file.type || "").startsWith("image/")) throw new Error("Please choose an image file.");
  try {
    const image = await createImageBitmap(file);
    try {
      // Redrawing from the decoded bitmap is what makes the picture upright (the server strips the EXIF
      // orientation tag), so an over-size result is shrunk again from the bitmap, never swapped for the original.
      for (const [maxSide, quality] of [[1600, 0.82], [1280, 0.7], [960, 0.6]]) {
        const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size <= REPORT_PHOTO_MAX_BYTES) {
          return { contentType: "image/jpeg", dataUrl: await readFileAsDataUrl(blob) };
        }
      }
    } finally {
      image.close();
    }
  } catch {
    // Some phones expose HEIC files that this browser cannot draw. A modest original still
    // works, and a larger one gets a clear message instead of silently dropping the evidence.
  }
  if (file.size > REPORT_PHOTO_MAX_BYTES) throw new Error("That photo is too large. Please choose a smaller image.");
  return { contentType: file.type, dataUrl: await readFileAsDataUrl(file) };
}

function setReportStatus(message, tone = "", issueUrl = null) {
  const statusEl = document.getElementById("reportStatus");
  if (!statusEl) return;
  applyReportStatusContent(statusEl, message, tone, issueUrl);
}

// Shared by the full Report screen (setReportStatus) and the inline per-location form
// (submitLocationIssueReport): builds the status line via DOM APIs rather than a template
// string, so the filed GitHub issue's URL renders as a real clickable link instead of dead
// text the user has to select and copy, while everything else in the message stays plain
// text -- .textContent/.createElement escape it automatically, no innerHTML involved.
function applyReportStatusContent(statusEl, message, tone, issueUrl) {
  statusEl.textContent = message || "";
  statusEl.classList.remove("error", "success");
  if (tone) statusEl.classList.add(tone);
  if (issueUrl && /^https:\/\//.test(issueUrl)) {
    statusEl.append(" ");
    const link = document.createElement("a");
    link.href = issueUrl;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "View issue";
    statusEl.append(link);
  }
}

function currentReportLocation() {
  const sourceLocation = state.reportDraftLocation || state.userLocation;
  if (!sourceLocation) return null;
  return {
    latitude: Number(sourceLocation.latitude.toFixed(6)),
    longitude: Number(sourceLocation.longitude.toFixed(6)),
  };
}

function updateReportLocationLabel() {
  const locationLabel = document.getElementById("reportLocationLabel");
  if (!locationLabel) return;
  const loc = currentReportLocation();
  if (!loc) {
    locationLabel.hidden = true;
    return;
  }
  locationLabel.hidden = false;
  locationLabel.textContent = `📍 ${loc.latitude}, ${loc.longitude}`;
}

async function populateReportLocation() {
  // hasRealLocation(), not state.userLocation's bare truthiness: a report drafted while only
  // DEFAULT_LOCATION's High Beach stand-in is active should still try for the real fix the
  // report is actually about, rather than silently settling for an anchor the reader was never
  // actually standing at.
  if (hasRealLocation()) return;
  if (!Native.geolocation) return;
  // Only when it answers silently: opening the feedback form must never be what puts a location
  // prompt on screen. A report without a position is still a report.
  if (await Native.locationPermissionState() !== "granted") return;
  await new Promise((resolve) => {
    Native.geolocation.getCurrentPosition((position) => {
      state.reportDraftLocation = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      resolve();
    }, resolve, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  });
}

function generateRequestId() {
  return (window.crypto && window.crypto.randomUUID)
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// What the person typed or attached. The id is kept for an identical retry (so the server files it
// once) but an edited resubmission is a different report: the same id would be answered as a
// duplicate and the edits dropped.
function reportContentSignature(details, photo) {
  // A short FNV-1a hash (not the text or photo itself), so storing it never puts a base64 photo in localStorage.
  const text = JSON.stringify([String(details || ""), photo || null]);
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}${text.length.toString(16)}`;
}

function getOrCreateReportRequestId(signature) {
  const sigKey = `${REPORT_REQUEST_ID_KEY}-content`;
  try {
    const existing = localStorage.getItem(REPORT_REQUEST_ID_KEY);
    if (existing && localStorage.getItem(sigKey) === signature) return existing;
  } catch {}
  const id = generateRequestId();
  try {
    localStorage.setItem(REPORT_REQUEST_ID_KEY, id);
    localStorage.setItem(sigKey, signature);
  } catch {}
  return id;
}

// The same rule for the in-form reports, which keep their id on the form element.
function reportRequestIdForWrapper(wrapper, signature) {
  if (!wrapper.dataset.requestId || wrapper.dataset.requestSignature !== signature) {
    wrapper.dataset.requestId = generateRequestId();
    wrapper.dataset.requestSignature = signature;
  }
  return wrapper.dataset.requestId;
}

async function sendOrQueueReport(payload) {
  const url = "/.netlify/functions/report-missing-data";
  if (typeof communityDeviceId === "function") {
    // Stamped only once whose device this is has been decided (an undecided sign-in switch would name the previous account's).
    if (typeof communityWhenDeviceDecided === "function") await communityWhenDeviceDecided();
    payload.deviceId = communityDeviceId();
    if (typeof communityNoteFeedback === "function") communityNoteFeedback(payload);
  }
  const queue = async () => {
    await outboxAdd({ id: payload.requestId, url, payload });
    return { queued: true };
  };
  if (!navigator.onLine) return queue();
  const TIMED_OUT = Symbol("timed-out");
  // Abandoned on timeout, so only the outbox's copy is still in flight (the server also refuses a second
  // copy of the same requestId that is being filed; see report-missing-data).
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timeoutId;
  const timeout = new Promise((resolve) => {
    timeoutId = setTimeout(() => { if (controller) controller.abort(); resolve(TIMED_OUT); }, REPORT_SEND_TIMEOUT_MS);
  });
  const send = fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    ...(controller ? { signal: controller.signal } : {}),
  }).then(async (response) => ({ response, data: await response.json().catch(() => ({})) }), () => null);
  const result = await Promise.race([send, timeout]);
  clearTimeout(timeoutId);
  const serverDown = result && result !== TIMED_OUT && (result.response.status >= 500 || result.response.status === 408);
  if (result && result !== TIMED_OUT && !serverDown) return result;
  // Failed or timed out: keep a copy in the outbox (same requestId, so the server files it once) and
  // let the outbox send it again when the connection allows.
  return queue();
}

function reportQueuedMessage() {
  return typeof outboxIsDurable === "function" && !outboxIsDurable() ? REPORT_QUEUED_VOLATILE_MESSAGE : REPORT_QUEUED_MESSAGE;
}

async function submitReportForm() {
  // Guard against duplicate GitHub issues from double-taps or a submit
  // firing again while the previous request is still in flight.
  if (state.reportSubmitting) return;

  const reportDetailsInput = document.getElementById("reportDetails");
  if (!reportDetailsInput) return;

  const details = String(reportDetailsInput.value || "").trim();
  if (!details) {
    setReportStatus("Please add details before submitting.", "error");
    return;
  }

  // Claim the submission before awaiting photo processing: even an empty-photo async
  // preparation yields once, which otherwise lets two rapid submit events both proceed.
  state.reportSubmitting = true;
  // Answer the tap at once: preparing a phone photo can take seconds, and a blank button reads as broken.
  const submitButton = document.getElementById("reportSubmit");
  if (submitButton) submitButton.disabled = true;
  setReportStatus("Saving your report…");
  let photo;
  try {
    photo = await prepareReportPhoto(document.getElementById("reportPhoto")?.files?.[0]);
  } catch (error) {
    state.reportSubmitting = false;
    if (submitButton) submitButton.disabled = false;
    setReportStatus(error.message || "Could not prepare that photo.", "error");
    return;
  }

  const payload = {
    reportType: "feedback",
    details,
    location: currentReportLocation(),
    appVersion: state.swVersion || APP_VERSION,
    userAgent: navigator.userAgent,
    pageUrl: window.location.href,
    // Stable per-report ID: stays the same across retries of this same
    // report so the server can recognise and skip a resubmission.
    requestId: getOrCreateReportRequestId(reportContentSignature(details, photo)),
    photo,
  };

  try {
    const { queued, response, data } = await sendOrQueueReport(payload);
    if (!queued && !response.ok) {
      const errorText = data && data.error ? data.error : `Request failed (${response.status})`;
      setReportStatus(errorText, "error");
      return;
    }

    if (queued) setReportStatus(reportQueuedMessage(), "success");
    else setReportStatus("Report submitted successfully.", "success", data && data.issueUrl);
    reportDetailsInput.value = "";
    const photoInput = document.getElementById("reportPhoto");
    if (photoInput) {
      photoInput.value = "";
      const photoStatus = photoInput.closest(".report-photo-field")?.querySelector(".report-photo-status");
      if (photoStatus) photoStatus.textContent = "";
    }
    try {
      localStorage.removeItem(REPORT_DRAFT_KEY);
      localStorage.removeItem(REPORT_REQUEST_ID_KEY);
      localStorage.removeItem(`${REPORT_REQUEST_ID_KEY}-content`);
    } catch {}
  } catch (error) {
    setReportStatus("Could not submit report. Please try again.", "error");
  } finally {
    state.reportSubmitting = false;
    if (submitButton) submitButton.disabled = false;
  }
}

// The inline "Noticed a problem with this location?" form on a tree/landmark detail screen
// (reportIssueHtml, js/inspector.js). Expands in place rather than navigating to the full
// Report screen, and posts the flagged item's own coordinates (carried on the wrapper's
// dataset) instead of the reporter's GPS fix, plus a locationContext identifying which item
// it was. There is no persisted draft here -- unlike the full Report screen's form, this one
// is opened, filled and submitted (or abandoned) in one sitting, so a fresh request ID per
// open is enough for double-tap/retry safety without localStorage.
function locationIssueFormHtml() {
  const online = navigator.onLine;
  // Wrapped in .report-form (display:grid; gap:10px, same as the full Report screen's own
  // form) rather than left as bare stacked elements -- without that gap the textarea's
  // focus-visible outline (base.css, 3px solid + 2px offset) had nothing to clear and bled
  // up over the question text sitting flush above it.
  return `<div class="report-form">
      <p class="report-issue-question">What's wrong with this location?</p>
      <textarea class="report-textarea" aria-label="Describe the problem" placeholder="Describe the problem…"></textarea>
      ${reportPhotoFieldHtml("locationIssuePhoto")}
      ${communityPublicNoticeHtml()}
      <p class="report-status" aria-live="polite"></p>
      <p class="report-note report-offline-note"${online ? " hidden" : ""}>You're offline. Your report will be saved and sent automatically when you're back online.</p>
      <div class="report-form-actions">
        <button class="button button-ghost" type="button" data-action="cancel-location-issue">Cancel</button>
        <button class="button" type="button" data-action="submit-location-issue">Submit</button>
      </div>
    </div>`;
}

function toggleLocationIssueForm(toggleButton) {
  const wrapper = toggleButton.closest(".report-issue");
  if (!wrapper) return;
  wrapper.innerHTML = locationIssueFormHtml();
  const textarea = wrapper.querySelector(".report-textarea");
  bindReportPhotoInput(wrapper.querySelector(".report-photo-input"));
  if (textarea) {
    textarea.focus();
    textarea.scrollIntoView({ block: "nearest" });
  }
}

function cancelLocationIssueForm(wrapper) {
  if (!wrapper) return;
  wrapper.innerHTML = `<button class="report-issue-toggle" type="button" data-action="report-issue">Noticed a problem with this location?</button>`;
  // Opened from the check card: that toggle is hidden again, so focus goes back to the card's link.
  if (wrapper.dataset.fromCheck) {
    delete wrapper.dataset.fromCheck;
    wrapper.closest(".tree-detail")?.querySelector(".community-describe")?.focus();
  }
}

// The one "Something missing" form, for a tree, a place or something else that is not on the map. It opens as its own
// panel from the foot of the Nearby list and of Search results, from the Feedback screen and from "I found it" on an
// added tree. A tree needs its tag number and a close, accurate fix (the same 30 m rule as every new report) and goes
// through communitySubmitReport as a NEW_TREE. A place the walker says they are at ("I'm at this place now") needs such
// a fix and is filed by communityFileNewPlace (place-check NEW_PLACE). Something else, and a place they are not at, are
// "missing-from-nearby" reports; the latter carries no position.
const NEARBY_MISSING_KINDS = [
  { value: "tree", label: "Tree" },
  { value: "place", label: "Place" },
  { value: "other", label: "Something else" },
];

function nearbyMissingToggleHtml() {
  return `<div class="report-issue nearby-missing-footer"><button class="report-issue-toggle" type="button" data-action="nearby-missing"><svg class="nearby-missing-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 21s-6-5.2-6-10a6 6 0 0 1 12 0c0 4.8-6 10-6 10z"/><path d="M12 8.5v5M9.5 11h5"/></svg><span>Something missing from here?</span></button></div>`;
}

function nearbyMissingFix() {
  const fix = typeof communityCurrentFix === "function" ? communityCurrentFix() : { ok: false, reason: "none" };
  const here = fix.ok && typeof communityFixLatLon === "function" ? communityFixLatLon() : null;
  if (fix.ok && here && Number.isFinite(here.latitude) && Number.isFinite(here.longitude)) return { ok: true, here, accuracy: fix.accuracy };
  return { ok: false, reason: fix.reason || "none", accuracy: fix.accuracy };
}

function nearbyMissingKind(root = typeof document !== "undefined" ? document.querySelector(".nearby-missing") : null) {
  const checked = root && root.querySelector("input[name='nearbyMissingKind']:checked");
  return checked ? checked.value : "";
}

function nearbyMissingIsTree(root) {
  return nearbyMissingKind(root) === "tree";
}

// The panel knows where it was opened from (data-origin on its wrapper, set by openNearbyMissingForm):
// "search" when the toggle sat in the Search results; anything else behaves as from the Nearby list.
function nearbyMissingFromSearch(root) {
  return !!(root && root.dataset && root.dataset.origin === "search");
}

// Opened from Search or Feedback the walker is likely somewhere else: only a tree, or a place they say they are at,
// needs them to be standing there.
function nearbyMissingAway(root) {
  return nearbyMissingFromSearch(root) || !!(root && root.dataset && root.dataset.origin === "feedback");
}

// "I'm at this place now". Without the box, the same default as when the form opens.
function nearbyMissingHere(root) {
  const box = root.querySelector(".nearby-missing-here");
  return box ? box.checked : !nearbyMissingAway(root);
}

// What Details must say where the place is, for a place the walker is not at.
const NEARBY_MISSING_WHERE_TEXT = "Tell us where it is in the details. We won't send your position.";

function nearbyMissingLocationText(fix = nearbyMissingFix(), kind = "tree", away = false) {
  const m = fix.ok ? Math.max(1, Math.round(fix.accuracy)) : 0;
  if (kind === "place") {
    return fix.ok
      ? `We'll mark the place where you're standing, accurate to about ${m}m.`
      : `${nearbyMissingWaitText(fix)} Not there? Untick “I'm at this place now”.`;
  }
  if (away && kind === "other") return fix.ok ? `We'll include where you are now, accurate to about ${m}m.` : "You don't need to be there. Say where it is in the details.";
  if (away && !fix.ok && fix.reason === "none") return "Trees need you to be standing at the tree. Choose Place if you're not there.";
  if (fix.ok) {
    return kind === "tree"
      ? `We take this report from where you are standing, accurate to about ${m}m.`
      : `We'll use your current location, accurate to about ${m}m.`;
  }
  return nearbyMissingWaitText(fix);
}

function nearbyMissingWaitText(fix) {
  if (fix.reason === "unknown") return "Waiting for a GPS fix…";
  if (fix.reason === "poor") return `GPS is only accurate to ${fix.accuracy ? Math.round(fix.accuracy) : "?"}m. Step into the open and wait a moment.`;
  return "Turn on location and stand where it is missing, then try again.";
}

// The location line, and what depends on it. The line's accuracy figure changes with every fix, so it is not a live
// region itself: a separate one is written only when the state turns between good and waiting.
function nearbyMissingSyncLocation(wrapper, fix = nearbyMissingFix()) {
  const line = wrapper.querySelector(".nearby-missing-location");
  if (!line) return;
  const kind = nearbyMissingKind(wrapper);
  const text = nearbyMissingLocationText(fix, kind, nearbyMissingAway(wrapper));
  if (line.textContent !== text) line.textContent = text;
  const here = nearbyMissingHere(wrapper);
  const box = line.parentElement;
  if (box && box.classList) {
    box.classList.toggle("is-good", fix.ok);
    box.classList.toggle("is-wait", !fix.ok);
    box.hidden = kind === "place" && !here;
  }
  const state = fix.ok ? "good" : "wait";
  const announce = wrapper.querySelector(".nearby-missing-announce");
  // A hidden line is not spoken: a place the walker is not at has nothing to say about where they are.
  if (announce && !(box && box.hidden) && wrapper.dataset.fixState && wrapper.dataset.fixState !== state) announce.textContent = text;
  wrapper.dataset.fixState = state;
  nearbyMissingSyncNotice(wrapper, kind === "place" ? here : !nearbyMissingAway(wrapper) || fix.ok);
  if (fix.ok) nearbyMissingClearStatus(wrapper, "location");
  // A place filed where the walker stands carries its name, not the search.
  const note = wrapper.querySelector(".nearby-missing-search-note");
  if (note) note.hidden = kind === "place" && here;
}

// The public notice names a map position only when the report will carry one. Redrawn only when that changes, so
// focus on its link survives the fix ticking over.
function nearbyMissingSyncNotice(wrapper, position) {
  const notice = wrapper.querySelector(".nearby-missing-public");
  if (!notice || typeof communityPublicNoticeHtml !== "function" || notice.dataset.position === String(position)) return;
  notice.dataset.position = String(position);
  notice.innerHTML = communityPublicNoticeHtml({ position });
}

// Clears an error at the foot of the form (only a location one, when `reason` says so); progress and thanks stay.
function nearbyMissingClearStatus(wrapper, reason = "") {
  const status = wrapper.querySelector(".report-status");
  if (!status || !String(status.className).includes("error")) return;
  if (reason && status.dataset.reason !== reason) return;
  status.textContent = "";
  status.className = "report-status";
  delete status.dataset.reason;
}

// A field's message sits directly under it, in the wrapper the two share.
function nearbyMissingFieldHtml(key, fieldHtml) {
  return `<div class="nearby-missing-field">
          ${fieldHtml}
          <p class="report-note nearby-missing-error" id="nearbyMissing${key}Error" hidden></p>
        </div>`;
}

function nearbyMissingClearFieldError(input) {
  if (!input || !input.getAttribute || input.getAttribute("aria-invalid") !== "true") return;
  input.removeAttribute("aria-invalid");
  input.removeAttribute("aria-describedby");
  const message = input.closest(".nearby-missing-field")?.querySelector(".nearby-missing-error");
  if (message) { message.textContent = ""; message.hidden = true; }
}

function nearbyMissingClearErrors(wrapper) {
  wrapper.querySelectorAll?.("[aria-invalid='true']").forEach(nearbyMissingClearFieldError);
  nearbyMissingClearStatus(wrapper);
}

// Keeps the open form's location line in step with each fix, so a walker who opened it on "Turn on
// location" or "Waiting for a GPS fix" sees it change without pressing Send.
function nearbyMissingUpdateLocation() {
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  document.querySelectorAll(".nearby-missing .nearby-missing-location").forEach((line) => nearbyMissingSyncLocation(line.closest(".nearby-missing")));
}

// `search` starts on Place with the query as its name; `kind` and `tag` preset the choice ("I found it").
function nearbyMissingFormHtml(search = false, prefill = "", { kind = search ? "place" : "tree", tag = "", origin = search ? "search" : "nearby" } = {}) {
  const away = origin === "search" || origin === "feedback";
  const online = navigator.onLine;
  const icon = (name, className) => (typeof communityIcon === "function" ? communityIcon(name, `community-icon ${className}`) : "");
  const choices = NEARBY_MISSING_KINDS.map((item) =>
    `<label class="nearby-missing-choice"><input type="radio" name="nearbyMissingKind" value="${item.value}"${item.value === kind ? " checked" : ""}> ${item.label}</label>`).join("");
  const types = `<option value="">Choose a type</option>` + (typeof COMMUNITY_NEW_PLACE_TYPES !== "undefined" ? COMMUNITY_NEW_PLACE_TYPES : ["Other"])
    .map((type) => `<option>${escapeHtml(type)}</option>`).join("");
  return `<div class="report-form">
      <fieldset class="nearby-missing-kinds"><legend class="report-issue-question">What's missing?</legend>${choices}</fieldset>
      <div class="nearby-missing-tree">
        <p class="report-note">We only want trees that have a tag. Stand next to the tree before you send: we record your location with the report.</p>
        ${nearbyMissingFieldHtml("Tag", `<label>Tag number
          <input class="report-input nearby-missing-tag" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" maxlength="20" placeholder="Printed on the tree's tag, e.g. 11383" value="${escapeHtml(tag)}" required>
        </label>`)}
      </div>
      <div class="nearby-missing-place">
        ${nearbyMissingFieldHtml("Name", `<label>Name
          <input class="report-input nearby-missing-name" type="text" autocomplete="off" maxlength="120" placeholder="What is it called?" value="${escapeHtml(search ? prefill : "")}" required>
        </label>`)}
        ${nearbyMissingFieldHtml("Type", `<label>Type of place
          <select class="report-input nearby-missing-type" required>${types}</select>
        </label>`)}
        <label class="nearby-missing-choice"><input type="checkbox" class="nearby-missing-here"${away ? "" : " checked"}> I'm at this place now</label>
        <p class="report-note nearby-missing-where"${away ? "" : " hidden"}>${escapeHtml(NEARBY_MISSING_WHERE_TEXT)}</p>
      </div>
      ${nearbyMissingFieldHtml("Details", `<label><span>Details <span class="community-optional nearby-missing-details-hint">(optional)</span></span>
        <textarea class="report-textarea" placeholder="What is it, and where exactly?"></textarea>
      </label>`)}
      ${search ? `<p class="report-note nearby-missing-search-note">We'll send what you searched for with the report.</p>` : ""}
      ${reportPhotoFieldHtml("nearbyMissingPhoto", "")}
      <div class="community-location">${icon("check", "nearby-missing-fix-good")}${icon("locate", "nearby-missing-fix-wait")}<span class="nearby-missing-location">${escapeHtml(nearbyMissingLocationText(nearbyMissingFix(), kind, away))}</span></div>
      <p class="sr-only nearby-missing-announce" aria-live="polite"></p>
      <p class="report-note">We review every report. The map will not change straight away.</p>
      <div class="nearby-missing-public">${typeof communityPublicNoticeHtml === "function" ? communityPublicNoticeHtml() : ""}</div>
      <p class="report-status" aria-live="polite"></p>
      <p class="report-note report-offline-note"${online ? " hidden" : ""}>You're offline. Your report will be saved and sent automatically when you're back online.</p>
      <div class="report-form-actions">
        <button class="button button-ghost" type="button" data-action="cancel-nearby-missing">Cancel</button>
        <button class="button" type="button" data-action="submit-nearby-missing">Send report</button>
      </div>
    </div>`;
}

// A closed or freshly opened form is a new report: clear the previous send's lock and request id.
function resetNearbyMissingState(wrapper) {
  delete wrapper.dataset.sent;
  delete wrapper.dataset.submitting;
  delete wrapper.dataset.requestId;
  delete wrapper.dataset.requestSignature;
}

// The form is its own panel, appended to <body> beside the app rather than inside the Nearby list's
// body, so the list's GPS-driven rebuilds and reorders never touch it: typed text, the chosen kind and
// focus stay put. Closing returns focus to the footer control.
function nearbyMissingPanel() {
  return typeof document !== "undefined" && document.querySelector ? document.querySelector(".nearby-missing-overlay") : null;
}

function openNearbyMissingForm(toggleButton, { origin = "", kind, tag = "" } = {}) {
  if (typeof document === "undefined") return;
  const existing = nearbyMissingPanel();
  if (existing && !existing.classList.contains("is-closing")) return;
  if (existing) existing.remove(); // a report still sliding out makes way for the new one
  // Opened from the Search results: the query pre-fills the name (or Details), taken once now so later
  // keystrokes in Search never change it, and Place / Something else need no GPS.
  const fromSearch = !!(toggleButton && toggleButton.closest && toggleButton.closest("#mapSearchMissing"));
  const from = origin || (fromSearch ? "search" : (toggleButton && toggleButton.dataset && toggleButton.dataset.origin) || "nearby");
  const query = fromSearch ? String(state.searchQuery || "").trim().slice(0, 120) : "";
  const overlay = document.createElement("div");
  overlay.className = "nearby-missing-overlay";
  overlay.dataset.origin = from;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Report something missing from here");
  overlay.innerHTML = `<header class="nearby-missing-head">
      <h2 class="nearby-missing-title" id="nearbyMissingTitle">Report missing</h2>
      <button class="nearby-missing-close" type="button" data-action="cancel-nearby-missing" aria-label="Close">${typeof communityIcon === "function" ? communityIcon("x", "nearby-missing-close-icon") : ""}</button>
    </header>
    <div class="nearby-missing">${nearbyMissingFormHtml(fromSearch, query, { kind, tag, origin: from })}</div>`;
  const form = overlay.querySelector(".nearby-missing");
  form.dataset.origin = from;
  if (fromSearch) form.dataset.query = query;
  overlay.setAttribute("aria-labelledby", "nearbyMissingTitle");
  overlay.removeAttribute("aria-label");
  overlay.addEventListener("click", (event) => {
    const cancel = event.target.closest("[data-action='cancel-nearby-missing']");
    if (cancel) { cancelNearbyMissingForm(overlay.querySelector(".nearby-missing")); return; }
    const submit = event.target.closest("[data-action='submit-nearby-missing']");
    if (submit) submitNearbyMissingReport(overlay.querySelector(".nearby-missing"));
  });
  overlay.addEventListener("change", (event) => {
    const wrapper = overlay.querySelector(".nearby-missing");
    nearbyMissingClearFieldError(event.target);
    if (event.target.name === "nearbyMissingKind" || event.target.classList.contains("nearby-missing-here")) {
      nearbyMissingClearErrors(wrapper);
      nearbyMissingSyncKind(wrapper);
    }
    if (event.target.classList.contains("nearby-missing-here")) nearbyMissingAnnounceHere(wrapper);
  });
  overlay.addEventListener("input", (event) => nearbyMissingClearFieldError(event.target));
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { cancelNearbyMissingForm(overlay.querySelector(".nearby-missing")); return; }
    if (event.key !== "Tab") return;
    const stops = Array.from(overlay.querySelectorAll("input, textarea, button, select, a[href]"))
      .filter((el) => !el.disabled && !el.closest("[hidden]") && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
    if (!stops.length) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  document.body.appendChild(overlay);
  bindReportPhotoInput(overlay.querySelector(".report-photo-input"));
  nearbyMissingSyncKind(overlay.querySelector(".nearby-missing"));
  // Its own clock, so the location line stays live for everyone, beta member or not.
  const timer = setInterval(() => {
    if (!overlay.isConnected) { clearInterval(timer); return; }
    nearbyMissingUpdateLocation();
  }, 1500);
  document.documentElement.classList.add("nearby-missing-open");
  document.body.classList.add("nearby-missing-open");
  const first = overlay.querySelector("input[type='radio']:checked");
  if (first) first.focus();
}

const NEARBY_MISSING_PHOTO_HINTS = {
  tree: "A photo of the tag helps us check the number. It is kept for the review and not published.",
  place: "A photo of the entrance or sign helps us check the place. It is published with the review, like your note.",
  other: "A photo helps us check. It is published with your report.",
};

// Shows the fields, hints and public notice for the chosen kind, and keeps the location line in step.
function nearbyMissingSyncKind(wrapper) {
  if (!wrapper) return;
  const kind = nearbyMissingKind(wrapper);
  [["tree", ".nearby-missing-tree", ".nearby-missing-tag"], ["place", ".nearby-missing-place", ".nearby-missing-name"]].forEach(([value, blockSelector, inputSelector]) => {
    const block = wrapper.querySelector(blockSelector);
    if (block) block.hidden = kind !== value;
    const inputs = value === "place" ? [inputSelector, ".nearby-missing-type"] : [inputSelector];
    inputs.map((selector) => wrapper.querySelector(selector)).filter(Boolean).forEach((input) => {
      input.disabled = kind !== value;
    });
  });
  // From Search the query is the place's name for Place and the start of the details otherwise; typed text is left alone.
  const query = wrapper.dataset.query || "";
  const details = wrapper.querySelector(".report-textarea");
  if (details && query) {
    if (kind === "place" && details.value === query) details.value = "";
    else if (kind !== "place" && !details.value) details.value = query;
  }
  const hint = wrapper.querySelector(".nearby-missing-details-hint");
  const away = kind === "place" && !nearbyMissingHere(wrapper);
  if (hint) hint.textContent = away || (kind === "other" && !nearbyMissingFromSearch(wrapper)) ? "(needed)" : "(optional)";
  const where = wrapper.querySelector(".nearby-missing-where");
  if (where) where.hidden = !away;
  const photoNote = wrapper.querySelector(".report-photo-note");
  if (photoNote) photoNote.textContent = NEARBY_MISSING_PHOTO_HINTS[kind] || "";
  const notice = wrapper.querySelector(".nearby-missing-public");
  if (notice) notice.hidden = kind === "tree";
  nearbyMissingSyncLocation(wrapper);
}

// Ticking or unticking "I'm at this place now" swaps the line that explains where the place is: say the new one.
function nearbyMissingAnnounceHere(wrapper) {
  const announce = wrapper.querySelector(".nearby-missing-announce");
  const line = wrapper.querySelector(nearbyMissingHere(wrapper) ? ".nearby-missing-location" : ".nearby-missing-where");
  if (announce && line) announce.textContent = line.textContent;
}

function cancelNearbyMissingForm(wrapper) {
  if (!wrapper) return;
  const overlay = wrapper.closest(".nearby-missing-overlay");
  if (overlay && overlay.classList.contains("is-closing")) return;
  const origin = wrapper.dataset.origin;
  document.documentElement.classList.remove("nearby-missing-open");
  document.body.classList.remove("nearby-missing-open");
  const finish = () => {
    if (overlay && !overlay.isConnected) return;
    if (overlay) overlay.remove();
    // The Search control can disappear while the panel is open (query cleared), so find it again rather than keep a reference.
    const restore = () => {
      const toggle = document.querySelector({
        search: "#mapSearchMissing [data-action='nearby-missing']",
        feedback: "[data-action='nearby-missing'][data-origin='feedback']",
        "added-tree": "[data-action='community-confirm-added']",
      }[origin] || "[data-action='nearby-missing']");
      if (toggle) toggle.focus();
      return toggle;
    };
    restore();
    // The Nearby list rebuilds on its own schedule (a GPS tick), which can replace the control after focus has moved to it and
    // drop focus onto the page. Watch the DOM for a second and put focus back on the control whenever it has gone.
    const watch = new MutationObserver(() => {
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) restore();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => watch.disconnect(), 1000);
  };
  if (!overlay) { finish(); return; }
  // Leave with the same short motion it arrived with, then drop out of the page and hand focus back.
  overlay.classList.add("is-closing");
  if (!overlay.getAnimations || overlay.getAnimations().length === 0) { finish(); return; }
  let done = false;
  const once = () => { if (!done) { done = true; finish(); } };
  overlay.addEventListener("animationend", (event) => { if (event.target === overlay) once(); });
  setTimeout(once, 500);
}

function nearbyMissingFilterName() {
  const keys = typeof getActivePointFilterKeys === "function" ? getActivePointFilterKeys() : [];
  const titles = keys.map((key) => (filterMeta(key) || {}).title).filter(Boolean);
  return titles.length ? titles.join(", ") : "all";
}

// The optional photo goes through the same preparation and limits as the other report forms. Returns
// { photo } (null when none was chosen), or { error } with the message to show.
async function nearbyMissingPreparePhoto(wrapper) {
  try {
    return { photo: await prepareReportPhoto(wrapper.querySelector(".report-photo-input")?.files?.[0]) };
  } catch (error) {
    return { error: error.message || "Could not prepare that photo." };
  }
}

function nearbyMissingClearPhoto(wrapper) {
  const input = wrapper.querySelector(".report-photo-input");
  if (!input) return;
  input.value = "";
  const status = input.closest(".report-photo-field")?.querySelector(".report-photo-status");
  if (status) status.textContent = "";
}

// The Details text as the walker's own note. From Search the query pre-fills Details and is already sent
// as the details sentence and locationContext.name, so text equal to it (or cleared) is no note.
function nearbyMissingNote(wrapper, textarea) {
  const text = String(textarea.value || "").trim();
  if (nearbyMissingFromSearch(wrapper) && text === String(wrapper.dataset.query || "").trim()) return "";
  return text;
}

async function submitNearbyMissingReport(wrapper) {
  if (!wrapper || wrapper.dataset.submitting === "true" || wrapper.dataset.sent === "true") return;
  const textarea = wrapper.querySelector(".report-textarea");
  const statusEl = wrapper.querySelector(".report-status");
  const submitButton = wrapper.querySelector("[data-action='submit-nearby-missing']");
  if (!textarea || !statusEl) return;
  const fail = (message, reason = "") => { statusEl.textContent = message; statusEl.className = "report-status error"; statusEl.dataset.reason = reason; };
  const tagInput = wrapper.querySelector(".nearby-missing-tag");
  nearbyMissingClearErrors(wrapper);
  const nameInput = wrapper.querySelector(".nearby-missing-name");
  const typeInput = wrapper.querySelector(".nearby-missing-type");
  const badField = (field, message) => {
    const error = field.closest?.(".nearby-missing-field")?.querySelector(".nearby-missing-error");
    if (!error) return fail(message);
    statusEl.textContent = "";
    statusEl.className = "report-status";
    error.textContent = message;
    error.hidden = false;
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", error.id);
    field.focus();
    error.scrollIntoView({ block: "nearest" });
  };

  const isTree = nearbyMissingIsTree(wrapper);
  const fromSearch = nearbyMissingFromSearch(wrapper);
  const away = nearbyMissingAway(wrapper);
  const here = nearbyMissingHere(wrapper);
  const fix = nearbyMissingFix();
  const chosenKind = nearbyMissingKind(wrapper);
  nearbyMissingSyncLocation(wrapper, fix);
  // A tree, and a place the walker says they are at, need them standing there; so does "Something else" from Nearby.
  const needsFix = isTree || (chosenKind === "place" ? here : !away);
  if (!fix.ok && needsFix) return fail("We need a close, accurate location to send this. " + nearbyMissingLocationText(fix, chosenKind, away), "location");
  if (isTree && tagInput) {
    const tag = String(tagInput.value || "").trim();
    const badTag = (message) => badField(tagInput, message);
    if (!tag) return badTag("A tag number is needed. We only add trees that have a tag: look for the number printed on it.");
    if (communityTagUnusable(tag)) return badTag(COMMUNITY_TAG_UNUSABLE_TEXT);
    const known = communityKnownTreeForTag(tag);
    if (known) return badTag(communityTagKnownText(tag, known));
    const note = nearbyMissingNote(wrapper, textarea);
    wrapper.dataset.submitting = "true";
    if (submitButton) submitButton.disabled = true;
    statusEl.textContent = "Sending report…";
    statusEl.className = "report-status";
    const prepared = await nearbyMissingPreparePhoto(wrapper);
    if (prepared.error) {
      wrapper.dataset.submitting = "false";
      if (submitButton) submitButton.disabled = false;
      return fail(prepared.error);
    }
    try {
      await communitySubmitReport({
        kind: "tree", status: "NEW_TREE", target: undefined,
        targetLat: Number(fix.here.latitude.toFixed(6)), targetLon: Number(fix.here.longitude.toFixed(6)),
        tagNumber: tag, accuracy: Math.round(fix.accuracy), note: note || undefined,
        photo: prepared.photo || undefined, sourceEl: submitButton,
      });
      nearbyMissingClearPhoto(wrapper);
      if (!navigator.onLine) applyReportStatusContent(statusEl, reportQueuedMessage(), "success");
      else applyReportStatusContent(statusEl, "Thank you. We will review it. The map will not change straight away.", "success");
      textarea.value = "";
      tagInput.value = "";
      wrapper.dataset.sent = "true";
      const cancelButton = wrapper.querySelector(".report-form-actions [data-action='cancel-nearby-missing']");
      if (cancelButton) cancelButton.hidden = true;
    } catch {
      fail("Could not submit report. Please try again.");
    } finally {
      wrapper.dataset.submitting = "false";
      if (submitButton && wrapper.dataset.sent !== "true") submitButton.disabled = false;
    }
    return;
  }

  const kind = NEARBY_MISSING_KINDS.find((item) => item.value === chosenKind) || NEARBY_MISSING_KINDS[0];
  const note = nearbyMissingNote(wrapper, textarea);
  const isPlace = kind.value === "place";
  const name = isPlace && nameInput ? String(nameInput.value || "").trim() : "";
  const category = isPlace ? String(typeInput?.value || "") : "";
  if (isPlace && !name) {
    if (nameInput) return badField(nameInput, "Please enter the place's name.");
    return fail("Please enter the place's name.");
  }
  if (isPlace && !category) return badField(typeInput, "Please choose the type of place.");
  if (isPlace && !here && !note) return badField(textarea, "Please say where it is.");
  // From Search the query is sent with every report, so it alone says what is missing.
  if (kind.value === "other" && !note && !fromSearch) return badField(textarea, "Please say what is missing.");

  // Sent: one walker, one report. Send stays off and the header Close is the way out, so a second tap cannot file it
  // again, and the form's own Cancel steps aside rather than duplicating Close.
  const done = () => {
    textarea.value = "";
    if (nameInput) nameInput.value = "";
    if (typeInput) typeInput.value = "";
    nearbyMissingClearPhoto(wrapper);
    delete wrapper.dataset.requestId;
    delete wrapper.dataset.requestSignature;
    wrapper.dataset.sent = "true";
    const cancelButton = wrapper.querySelector(".report-form-actions [data-action='cancel-nearby-missing']");
    if (cancelButton) cancelButton.hidden = true;
  };

  // A place with the walker at it is filed as a new place, the same record from wherever the form was opened.
  if (isPlace && here) {
    wrapper.dataset.submitting = "true";
    if (submitButton) submitButton.disabled = true;
    statusEl.textContent = "Sending report…";
    statusEl.className = "report-status";
    const ready = await nearbyMissingPreparePhoto(wrapper);
    try {
      if (ready.error) return fail(ready.error);
      await communityFileNewPlace({ name, category, note, photo: ready.photo, here: fix.here });
      applyReportStatusContent(statusEl, navigator.onLine ? `${name} sent for review. Thank you! A person will check it before it goes on the map.` : reportQueuedMessage(), "success");
      done();
    } catch {
      fail("Could not submit report. Please try again.");
    } finally {
      wrapper.dataset.submitting = "false";
      if (submitButton && wrapper.dataset.sent !== "true") submitButton.disabled = false;
    }
    return;
  }

  const query = String(wrapper.dataset.query || "");
  const payload = {
    reportType: "missing-from-nearby",
    details: [
      fromSearch ? `${kind.label} missing, searched for “${query}”.` : `${kind.label} missing from the ${wrapper.dataset.origin === "feedback" ? "map" : "Nearby list"}.`,
      name ? `Name: ${name} (${category})` : "",
      note,
    ].filter(Boolean).join("\n\n"),
    // A place the walker is not at carries no position: theirs is not the place's.
    ...(fix.ok && !isPlace ? { location: {
      latitude: Number(fix.here.latitude.toFixed(6)),
      longitude: Number(fix.here.longitude.toFixed(6)),
    } } : {}),
    locationContext: fromSearch ? { type: "search", name: query }
      : wrapper.dataset.origin === "feedback" ? { type: "feedback", name: "Feedback screen" } : { type: "nearby", name: nearbyMissingFilterName() },
    appVersion: state.swVersion || APP_VERSION,
    userAgent: navigator.userAgent,
    pageUrl: window.location.href,
    requestId: "",
  };

  wrapper.dataset.submitting = "true";
  if (submitButton) submitButton.disabled = true;
  statusEl.textContent = "Sending report…";
  statusEl.className = "report-status";
  const prepared = await nearbyMissingPreparePhoto(wrapper);
  if (prepared.error) {
    wrapper.dataset.submitting = "false";
    if (submitButton) submitButton.disabled = false;
    return fail(prepared.error);
  }
  if (prepared.photo) payload.photo = prepared.photo;
  payload.requestId = reportRequestIdForWrapper(wrapper, reportContentSignature(payload.details, prepared.photo));
  try {
    const { queued, response, data } = await sendOrQueueReport(payload);
    if (!queued && !response.ok) return fail(data && data.error ? data.error : `Request failed (${response.status})`);
    const thanks = "Thank you. We will review it. The map will not change straight away.";
    if (queued) applyReportStatusContent(statusEl, reportQueuedMessage(), "success");
    else applyReportStatusContent(statusEl, thanks, "success", data && data.issueUrl);
    done();
  } catch {
    fail("Could not submit report. Please try again.");
  } finally {
    wrapper.dataset.submitting = "false";
    if (submitButton && wrapper.dataset.sent !== "true") submitButton.disabled = false;
  }
}

async function submitLocationIssueReport(wrapper) {
  if (!wrapper || wrapper.dataset.submitting === "true") return;

  const textarea = wrapper.querySelector(".report-textarea");
  const statusEl = wrapper.querySelector(".report-status");
  const submitButton = wrapper.querySelector("[data-action='submit-location-issue']");
  if (!textarea || !statusEl) return;

  const details = String(textarea.value || "").trim();
  if (!details) {
    statusEl.textContent = "Please describe the problem before submitting.";
    statusEl.className = "report-status error";
    return;
  }

  wrapper.dataset.submitting = "true";
  let photo;
  try {
    photo = await prepareReportPhoto(wrapper.querySelector(".report-photo-input")?.files?.[0]);
  } catch (error) {
    wrapper.dataset.submitting = "false";
    statusEl.textContent = error.message || "Could not prepare that photo.";
    statusEl.className = "report-status error";
    return;
  }

  const payload = {
    reportType: "location-issue",
    details,
    location: {
      latitude: Number(Number(wrapper.dataset.reportLat).toFixed(6)),
      longitude: Number(Number(wrapper.dataset.reportLon).toFixed(6)),
    },
    locationContext: {
      type: wrapper.dataset.reportType || "",
      name: wrapper.dataset.reportName || "",
    },
    appVersion: state.swVersion || APP_VERSION,
    userAgent: navigator.userAgent,
    pageUrl: window.location.href,
    requestId: reportRequestIdForWrapper(wrapper, reportContentSignature(details, photo)),
    photo,
  };

  if (submitButton) submitButton.disabled = true;
  statusEl.textContent = "Submitting report…";
  statusEl.className = "report-status";

  try {
    const { queued, response, data } = await sendOrQueueReport(payload);
    if (!queued && !response.ok) {
      const errorText = data && data.error ? data.error : `Request failed (${response.status})`;
      statusEl.textContent = errorText;
      statusEl.className = "report-status error";
      return;
    }

    if (queued) applyReportStatusContent(statusEl, reportQueuedMessage(), "success");
    else applyReportStatusContent(statusEl, "Report submitted successfully.", "success", data && data.issueUrl);
    textarea.value = "";
    const photoInput = wrapper.querySelector(".report-photo-input");
    if (photoInput) photoInput.value = "";
    // The form stays open, so the next report in it is a new one: it needs its own id (the same id
    // would be answered as a duplicate of this one, or replace it in the outbox).
    delete wrapper.dataset.requestId;
    delete wrapper.dataset.requestSignature;
  } catch (error) {
    statusEl.textContent = "Could not submit report. Please try again.";
    statusEl.className = "report-status error";
  } finally {
    wrapper.dataset.submitting = "false";
    if (submitButton) submitButton.disabled = false;
  }
}
