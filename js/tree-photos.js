// "Your photos" on a veteran tree's page (spec/spec.md "Tree photos"): line a tree up against a trunk outline, keep the photo on
// this phone, and match it on a later visit against a faded copy of the last one. Self-contained: the section's markup, the camera
// and photo screens, and the device store. The only hook elsewhere is treePhotosHtml(tree) in showTreeDetails (js/inspector.js).
// Nothing is uploaded or tracked, and every stored photo is redrawn through a canvas, so it carries no EXIF or location.
// Loaded before js/app.js and `require`d by the unit tests.

const TREE_PHOTO_MAX_EDGE = 1600;
const TREE_PHOTO_THUMB_EDGE = 480;
const TREE_PHOTO_QUALITY = 0.9;
const TREE_PHOTO_DB = "ff-tree-photos";
const TREE_PHOTO_STORE = "photos";
/** How long the store may take to open before it counts as unavailable. */
const TREE_PHOTO_DB_TIMEOUT_MS = 5000;

// --- Pure rules -----------------------------------------------------------------------------------------------------------

/** The part of a sourceWidth x sourceHeight picture that shows in an object-fit: cover box of viewWidth x viewHeight. */
function treePhotoCropRect(sourceWidth, sourceHeight, viewWidth, viewHeight) {
  const view = viewWidth > 0 && viewHeight > 0 ? viewWidth / viewHeight : sourceWidth / sourceHeight;
  const wide = sourceWidth / sourceHeight > view;
  const width = wide ? Math.round(sourceHeight * view) : sourceWidth;
  const height = wide ? sourceHeight : Math.round(sourceWidth / view);
  return { x: Math.round((sourceWidth - width) / 2), y: Math.round((sourceHeight - height) / 2), width, height };
}

function treePhotoFitSize(width, height, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function treePhotosOldestFirst(photos) {
  return [...photos].sort((a, b) => a.takenAt - b.takenAt);
}

function treePhotoDateText(at) {
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

function treePhotoHintDate(at, now = Date.now()) {
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return sameYear ? new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" }) : treePhotoDateText(at);
}

function treePhotoFileName(treeName, at) {
  const slug = String(treeName || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "tree";
  const date = new Date(at);
  const two = (n) => String(n).padStart(2, "0");
  return `${slug}-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.jpg`;
}

/** "share" (the phone's share sheet takes the file), "download" (a browser that cannot) or "none" (the app, which has no downloads). */
function treePhotoShareWay(nav, file, native) {
  let shares = false;
  try { shares = Boolean(nav && nav.share && nav.canShare && nav.canShare({ files: [file] })); } catch { shares = false; }
  if (shares) return "share";
  return native ? "none" : "download";
}

/** What the camera screen says when the live camera cannot be used. */
function treePhotoCameraProblem(error, { native = false, platform = "web" } = {}) {
  const name = (error && error.name) || "";
  // The Android app does not declare the camera permission, so the live view cannot work there whatever the person sets.
  if (native && platform === "android") return { title: "The live camera is not available in this app", text: "You can still take the photo with your phone's own camera." };
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      title: "The camera is not allowed",
      text: `To allow it, ${native ? "open your phone's Settings, choose Forest Finds" : "open your browser's settings for this site"} and turn Camera on, then try again. Or take the photo with your phone's own camera.`,
    };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "NotSupportedError") {
    return { title: "No camera can be used here", text: "You can still take the photo with your phone's own camera, or choose a picture." };
  }
  return { title: "The camera did not start", text: "Close other apps that use the camera and try again, or take the photo with your phone's own camera." };
}

// --- The device store -----------------------------------------------------------------------------------------------------
// One record per photo: { id, tree, takenAt, width, height, thumb (a small data: URL), blob (the JPEG) }. The section draws
// thumbnails from data: URLs, so a repaint needs no object URLs and nothing has to be revoked behind it.

let treePhotoDbPromise = null;

function treePhotoDb() {
  if (treePhotoDbPromise) return treePhotoDbPromise;
  treePhotoDbPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("photo store timed out")), TREE_PHOTO_DB_TIMEOUT_MS);
    const settle = (done, value) => { clearTimeout(timer); done(value); };
    try {
      const request = indexedDB.open(TREE_PHOTO_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(TREE_PHOTO_STORE, { keyPath: "id" }).createIndex("tree", "tree");
      request.onsuccess = () => {
        const db = request.result;
        // Let ?nuke=all (nuke.html) delete the database while this page is open.
        db.onversionchange = () => { db.close(); treePhotoDbPromise = null; };
        db.onclose = () => { treePhotoDbPromise = null; };
        settle(resolve, db);
      };
      request.onerror = () => settle(reject, request.error);
    } catch (error) {
      settle(reject, error);
    }
  });
  treePhotoDbPromise.catch(() => { treePhotoDbPromise = null; });
  return treePhotoDbPromise;
}

/** Runs one request in its own transaction and resolves with its result only once the transaction has committed. */
async function treePhotoRequest(mode, run) {
  const db = await treePhotoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TREE_PHOTO_STORE, mode);
    const request = run(tx.objectStore(TREE_PHOTO_STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || request.error);
    tx.onerror = () => reject(tx.error || request.error);
  });
}

const treePhotoList = (key) => treePhotoRequest("readonly", (store) => store.index("tree").getAll(key))
  .then((records) => treePhotosOldestFirst(records));
const treePhotoRead = (id) => treePhotoRequest("readonly", (store) => store.get(id));
const treePhotoAdd = (record) => treePhotoRequest("readwrite", (store) => store.add(record));
const treePhotoDelete = (id) => treePhotoRequest("readwrite", (store) => store.delete(id));

// --- The section on the tree page -----------------------------------------------------------------------------------------

/** What the page last read, so a repaint draws the same section at once: tree key -> { photos } or { failed: true }. */
const treePhotoCache = new Map();

function treePhotosSectionHtml(key, name, known) {
  const photos = (known && known.photos) || [];
  const failed = Boolean(known && known.failed);
  const signature = failed ? "failed" : photos.map((p) => p.id).join(" ");
  const thumbs = photos.map((p) => {
    const date = treePhotoDateText(p.takenAt);
    return `<li><button type="button" class="tree-photo" data-tree-photo-open="${escapeHtml(p.id)}"><img class="tree-photo-thumb" src="${escapeHtml(p.thumb)}" alt="Your photo, "><span class="tree-photo-date">${escapeHtml(date)}</span></button></li>`;
  }).join("");
  const lead = failed
    ? `<p class="tree-photos-text" role="status">Your photos could not be read from this phone.</p>`
    : photos.length ? `<ul class="tree-photo-grid">${thumbs}</ul>`
      : `<p class="tree-photos-text">Line the trunk up with an outline, then come back another season and match it.</p>`;
  const action = photos.length ? "Take another" : "Take a photo of this tree";
  const foot = photos.length ? "Tap a photo to share or delete it." : "Photos stay on this phone.";
  return `<section class="tree-photos" data-tree-photos="${escapeHtml(key)}" data-tree-name="${escapeHtml(name)}" data-signature="${escapeHtml(signature)}"><h3 class="detail-section-heading">Your photos</h3>${lead}<button type="button" class="button tree-photos-take" data-tree-photo-take>${action}</button><p class="tree-photos-text">${foot}</p></section>`;
}

function treePhotoSections(key) {
  return [...document.querySelectorAll("#inspectorBody [data-tree-photos]")].filter((el) => el.dataset.treePhotos === key);
}

function treePhotosPaint(key) {
  for (const section of treePhotoSections(key)) {
    const holder = document.createElement("template");
    holder.innerHTML = treePhotosSectionHtml(key, section.dataset.treeName, treePhotoCache.get(key));
    const next = holder.content.firstElementChild;
    if (next.dataset.signature !== section.dataset.signature) section.replaceWith(next);
  }
}

function treePhotosRefresh(key) {
  return treePhotoList(key)
    .then((records) => treePhotoCache.set(key, { photos: records.map(({ id, takenAt, thumb }) => ({ id, takenAt, thumb })) }))
    .catch(() => treePhotoCache.set(key, { failed: true }))
    .then(() => treePhotosPaint(key));
}

/** The "Your photos" section for showTreeDetails (js/inspector.js); "" for a tree with no key. */
function treePhotosHtml(tree) {
  const key = treeVisitKey(tree);
  if (!key) return "";
  treePhotosRefresh(key);
  return treePhotosSectionHtml(key, treeDisplayName(tree), treePhotoCache.get(key));
}

// --- Pictures -------------------------------------------------------------------------------------------------------------

function treePhotoCanvasBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no picture"))), "image/jpeg", TREE_PHOTO_QUALITY));
}

/** The one way a picture becomes a photo: redrawn onto a new canvas, so only its pixels are kept (no EXIF, no GPS). */
async function treePhotoRender(source, crop) {
  const draw = (maxEdge) => {
    const size = treePhotoFitSize(crop.width, crop.height, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d").drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, size.width, size.height);
    return canvas;
  };
  const full = draw(TREE_PHOTO_MAX_EDGE);
  const thumb = draw(TREE_PHOTO_THUMB_EDGE).toDataURL("image/jpeg", TREE_PHOTO_QUALITY);
  return { blob: await treePhotoCanvasBlob(full), thumb, width: full.width, height: full.height };
}

/** A picture from the phone's own camera. The browser applies its EXIF rotation when it decodes it. */
async function treePhotoFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await treePhotoRender(image, { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// --- The full-screen dialog shared by the camera and one photo ------------------------------------------------------------

let treePhotoScreen = null; // the open dialog's session

const TREE_PHOTO_OUTLINE = `<svg class="tree-camera-outline" viewBox="0 0 390 520" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false"><path d="M135 470C165 445 164 380 160 290C158 245 150 215 130 190"/><path d="M265 470C233 445 228 380 230 290C231 245 240 215 262 190"/><path class="tree-camera-ground" d="M95 470H305"/></svg>`;

function treePhotoEl(html) {
  const holder = document.createElement("template");
  holder.innerHTML = html.trim();
  return holder.content.firstElementChild;
}

/** Opens the dialog. `screen.close()` is safe to call twice; `screen.onClose` collects what has to be let go. */
function treePhotoOpenScreen({ key, title, closeLabel, opener }) {
  if (treePhotoScreen) treePhotoScreen.close();
  const dialog = treePhotoEl(`<dialog class="tree-camera" aria-labelledby="treeCameraTitle"><div class="tree-camera-top"><button type="button" class="button button-ghost button-small" data-camera-close>${closeLabel}</button><h2 class="tree-camera-title" id="treeCameraTitle">${escapeHtml(title)}</h2></div><div class="tree-camera-view"></div><div class="tree-camera-bar"></div></dialog>`);
  const screen = {
    key, dialog, closed: false, onClose: [], urls: [],
    view: dialog.querySelector(".tree-camera-view"),
    bar: dialog.querySelector(".tree-camera-bar"),
    url(blob) { const url = URL.createObjectURL(blob); this.urls.push(url); return url; },
    close() {
      if (this.closed) return;
      this.closed = true;
      this.onClose.forEach((done) => done());
      this.urls.forEach((url) => URL.revokeObjectURL(url));
      if (dialog.open && dialog.close) dialog.close();
      dialog.remove();
      if (treePhotoScreen === this) treePhotoScreen = null;
      // The section may have been repainted meanwhile: fall back to its own button.
      const target = opener && opener.isConnected ? opener : treePhotoSections(key)[0]?.querySelector("[data-tree-photo-take]");
      if (target) target.focus({ preventScroll: true });
    },
  };
  // Leaving the tree page, however it happens, closes the dialog. A repaint of the same tree keeps the section, so keeps the dialog.
  const leave = () => screen.close();
  const body = document.getElementById("inspectorBody");
  const watcher = new MutationObserver(() => { if (!treePhotoSections(key).length) screen.close(); });
  watcher.observe(body, { childList: true, subtree: true });
  window.addEventListener("popstate", leave);
  window.addEventListener("hashchange", leave);
  screen.onClose.push(() => {
    watcher.disconnect();
    window.removeEventListener("popstate", leave);
    window.removeEventListener("hashchange", leave);
  });
  dialog.addEventListener("close", leave);
  // The map's and panel's keyboard shortcuts stay out of the dialog.
  dialog.addEventListener("keydown", (event) => event.stopPropagation());
  dialog.querySelector("[data-camera-close]").addEventListener("click", leave);
  document.body.append(dialog);
  if (dialog.showModal) dialog.showModal();
  else dialog.setAttribute("open", "");
  treePhotoScreen = screen;
  return screen;
}

// --- The camera -----------------------------------------------------------------------------------------------------------

async function openTreeCamera(key, name, opener) {
  const screen = treePhotoOpenScreen({ key, title: name, closeLabel: "Cancel", opener });
  const { view, bar, dialog } = screen;
  const picker = treePhotoEl(`<input type="file" accept="image/*" capture="environment" hidden>`);
  dialog.append(picker);
  let stream = null;
  let asked = 0; // a camera that answers after it stopped being wanted is turned off at once
  let mode = "live"; // live | review | problem
  let shot = null;
  let previous = null; // the latest kept photo, faded over the live view
  let showPrevious = true;
  let saving = false;

  const stop = () => {
    asked += 1;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
  };
  const onHidden = () => {
    if (document.visibilityState === "hidden") stop();
    else if (mode === "live" && !stream) showLive();
  };
  document.addEventListener("visibilitychange", onHidden);
  window.addEventListener("pagehide", stop);
  screen.onClose.push(() => {
    stop();
    document.removeEventListener("visibilitychange", onHidden);
    window.removeEventListener("pagehide", stop);
  });
  const focusOn = (element) => { if (!dialog.contains(document.activeElement) || document.activeElement === document.body) element.focus({ preventScroll: true }); };

  function hint() {
    const ghost = previous && showPrevious;
    view.querySelector(".tree-camera-ghost")?.toggleAttribute("hidden", !ghost);
    view.querySelector(".tree-camera-hint").textContent = !stream ? "Starting the camera..."
      : previous ? `Match your photo from ${treePhotoHintDate(previous.takenAt)}` : "Stand back until the trunk fits between the lines";
  }

  function showGhost() {
    if (mode !== "live" || !previous || view.querySelector(".tree-camera-ghost")) return;
    view.querySelector("video").after(treePhotoEl(`<img class="tree-camera-picture tree-camera-ghost" alt="" src="${previous.url}">`));
    const toggle = treePhotoEl(`<button type="button" class="button button-ghost button-small tree-camera-toggle">${showPrevious ? "Hide old" : "Show old"}</button>`);
    toggle.addEventListener("click", () => {
      showPrevious = !showPrevious;
      toggle.textContent = showPrevious ? "Hide old" : "Show old";
      hint();
    });
    bar.prepend(toggle);
    hint();
  }

  function showLive() {
    mode = "live";
    shot = null;
    const video = treePhotoEl(`<video class="tree-camera-picture" autoplay playsinline aria-label="Camera view"></video>`);
    video.muted = true;
    view.replaceChildren(video, treePhotoEl(TREE_PHOTO_OUTLINE), treePhotoEl(`<p class="tree-camera-hint" role="status"></p>`));
    const shutter = treePhotoEl(`<button type="button" class="tree-camera-shutter" aria-label="Take photo" disabled></button>`);
    shutter.addEventListener("click", () => capture(video));
    bar.replaceChildren(shutter);
    const ready = () => {
      if (!video.videoWidth) return;
      shutter.disabled = false;
      focusOn(shutter);
    };
    video.addEventListener("loadeddata", ready);
    video.addEventListener("resize", ready);
    const attach = () => {
      video.srcObject = stream;
      Promise.resolve(video.play()).catch(() => {});
    };
    if (stream) attach();
    else start(attach);
    hint();
    showGhost();
  }

  async function start(attach) {
    stop();
    const request = asked;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no camera"), { name: "NotSupportedError" });
      const got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      if (screen.closed || request !== asked || document.visibilityState === "hidden") {
        got.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = got;
      got.getVideoTracks()[0]?.addEventListener("ended", () => { if (stream === got && mode === "live") showProblem({ name: "NotReadableError" }); });
      attach();
      hint();
    } catch (error) {
      if (!screen.closed && request === asked && mode === "live") showProblem(error);
    }
  }

  function showProblem(error) {
    mode = "problem";
    stop();
    const { title, text } = treePhotoCameraProblem(error, { native: Native.isNative, platform: Native.platform });
    view.replaceChildren(treePhotoEl(`<div class="tree-camera-message" role="alert"><p class="tree-camera-message-title">${escapeHtml(title)}</p><p>${escapeHtml(text)}</p><button type="button" class="button" data-camera-picker>Use your phone's camera</button><button type="button" class="button button-ghost" data-camera-retry>Try again</button></div>`));
    bar.replaceChildren();
    view.querySelector("[data-camera-picker]").addEventListener("click", () => picker.click());
    view.querySelector("[data-camera-retry]").addEventListener("click", showLive);
    focusOn(view.querySelector("[data-camera-picker]"));
  }

  async function capture(video) {
    if (mode !== "live" || !video.videoWidth) return;
    mode = "review";
    const box = video.getBoundingClientRect();
    try {
      showReview(await treePhotoRender(video, treePhotoCropRect(video.videoWidth, video.videoHeight, box.width, box.height)), () => showLive());
    } catch {
      showProblem({ name: "NotReadableError" });
    }
  }

  function showReview(picture, retake) {
    if (screen.closed) return;
    mode = "review";
    shot = picture;
    view.replaceChildren(treePhotoEl(`<img class="tree-camera-picture is-whole" alt="The photo you just took" src="${screen.url(picture.blob)}">`));
    const again = treePhotoEl(`<button type="button" class="button button-ghost">Retake</button>`);
    const keep = treePhotoEl(`<button type="button" class="button">Keep photo</button>`);
    again.addEventListener("click", retake);
    keep.addEventListener("click", () => save(keep));
    bar.replaceChildren(again, keep);
    focusOn(keep);
  }

  async function save(keep) {
    if (saving || !shot) return;
    saving = true;
    keep.disabled = true;
    view.querySelector(".tree-camera-message")?.remove();
    const picture = shot;
    const takenAt = Date.now();
    try {
      await treePhotoAdd({ id: `${takenAt}-${Math.random().toString(36).slice(2, 10)}`, tree: key, takenAt, ...picture });
      await treePhotosRefresh(key);
      screen.close();
    } catch {
      if (screen.closed) return;
      // The photo stays on screen: it can be tried again, or saved somewhere else.
      const message = treePhotoEl(`<div class="tree-camera-message is-over" role="alert"><p class="tree-camera-message-title">The photo could not be saved</p><p>This phone's storage may be full or blocked. Your photo is still here.</p></div>`);
      const copy = treePhotoShareControl(screen, picture.blob, treePhotoFileName(name, takenAt), "Save a copy");
      if (copy) message.append(copy);
      view.append(message);
      keep.disabled = false;
      keep.textContent = "Try again";
    } finally {
      saving = false;
    }
  }

  picker.addEventListener("change", async () => {
    const file = picker.files && picker.files[0];
    picker.value = "";
    if (!file) return;
    stop();
    try {
      showReview(await treePhotoFromFile(file), () => picker.click());
    } catch {
      if (screen.closed) return;
      showProblem({ name: "NotReadableError" });
      view.querySelector(".tree-camera-message-title").textContent = "That picture could not be read";
    }
  });

  showLive();
  try {
    const latest = (await treePhotoList(key)).at(-1);
    if (latest && !screen.closed) {
      previous = { takenAt: latest.takenAt, url: screen.url(latest.blob) };
      showGhost();
    }
  } catch {
    // No faded copy to line up with; the outline still works.
  }
}

/** A Share button, a download link where the browser cannot share a file, or null where neither would do anything. */
function treePhotoShareControl(screen, blob, fileName, downloadLabel) {
  const file = new File([blob], fileName, { type: "image/jpeg" });
  const way = treePhotoShareWay(navigator, file, Native.isNative);
  if (way === "none") return null;
  const download = () => {
    const link = treePhotoEl(`<a class="button" data-photo-download>${downloadLabel}</a>`);
    link.href = screen.url(blob);
    link.download = fileName;
    return link;
  };
  if (way === "download") return download();
  const button = treePhotoEl(`<button type="button" class="button">Share</button>`);
  button.addEventListener("click", async () => {
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      if (error && error.name === "AbortError") return;
      if (!Native.isNative) button.replaceWith(download());
    }
  });
  return button;
}

// --- One photo ------------------------------------------------------------------------------------------------------------

async function openTreePhoto(key, name, id, opener) {
  const known = treePhotoCache.get(key)?.photos?.find((p) => p.id === id);
  if (!known) return;
  const screen = treePhotoOpenScreen({ key, title: treePhotoDateText(known.takenAt), closeLabel: "Close", opener });
  const { view, bar, dialog } = screen;
  const remove = treePhotoEl(`<button type="button" class="button button-ghost" aria-live="polite">Delete</button>`);
  const note = treePhotoEl(`<p class="tree-camera-note" role="status"></p>`);
  let armed = false;
  let deleting = false;
  remove.addEventListener("click", async () => {
    if (deleting) return;
    if (!armed) {
      armed = true;
      remove.textContent = "Tap again to delete";
      return;
    }
    deleting = true;
    try {
      await treePhotoDelete(id);
      await treePhotosRefresh(key);
      screen.close();
    } catch {
      armed = false;
      deleting = false;
      remove.textContent = "Delete";
      note.textContent = "The photo could not be deleted. Try again.";
    }
  });
  bar.append(remove);
  dialog.append(note);
  try {
    const record = await treePhotoRead(id);
    if (screen.closed) return;
    view.replaceChildren(treePhotoEl(`<img class="tree-camera-picture is-whole" alt="Your photo of this tree" src="${screen.url(record.blob)}">`));
    const share = treePhotoShareControl(screen, record.blob, treePhotoFileName(name, record.takenAt), "Download");
    if (share) {
      bar.append(share);
      note.textContent = share.tagName === "A" ? "The downloaded copy carries no location." : "The shared copy carries no location.";
    } else {
      note.textContent = "This app cannot share photos yet.";
    }
  } catch {
    if (!screen.closed) view.replaceChildren(treePhotoEl(`<div class="tree-camera-message" role="alert"><p class="tree-camera-message-title">This photo could not be opened</p></div>`));
  }
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", (event) => {
    const button = event.target?.closest?.("[data-tree-photo-take], [data-tree-photo-open]");
    const section = button && button.closest("[data-tree-photos]");
    if (!section) return;
    const { treePhotos: key, treeName: name } = section.dataset;
    if (button.hasAttribute("data-tree-photo-take")) openTreeCamera(key, name, button);
    else openTreePhoto(key, name, button.dataset.treePhotoOpen, button);
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { treePhotoCropRect, treePhotoFitSize, treePhotosOldestFirst, treePhotoDateText, treePhotoHintDate, treePhotoFileName, treePhotoShareWay, treePhotoCameraProblem };
}
