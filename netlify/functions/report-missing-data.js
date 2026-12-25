const DEFAULT_REPO = "simonmcmanus/epping-forest-finds";
const { randomUUID } = require("crypto");
const { openStore, readLatest, updateKey, MINE_LOG_MAX } = require("./lib/community-store");
const { checkRateLimit, clientIp } = require("./lib/report-rate-limit");
const { REPORT_PHOTO_MAX_BYTES, parsePhoto, photoStoreFor } = require("./lib/report-photo");
const { isDeviceId } = require("./lib/device-id");
const { redactIssue } = require("./lib/community-delete");
const { makeGithubIssueEditor } = require("./lib/community-fetch");
const { isProductionDeploy } = require("./lib/deploy-context");
const { reporterRef, lastReporterRef } = require("./lib/reporter-ref");
const { deviceDeleted, deletedDeviceBody, DELETED_DEVICE_STATUS } = require("./lib/deleted-devices");

function reportPhotoUrl(photoId, pageUrl) {
  // `URL` is the production site even during a deploy preview, while Blobs are scoped to
  // the active deploy context. Prefer the deploy's own URL so a preview report points back to
  // the preview function that can read its photo, rather than production returning 405.
  let origin = process.env.DEPLOY_PRIME_URL || process.env.URL || "";
  if (!origin && /^https:\/\//.test(pageUrl)) {
    try { origin = new URL(pageUrl).origin; } catch {}
  }
  return origin ? `${origin.replace(/\/$/, "")}/.netlify/functions/report-missing-data?photo=${encodeURIComponent(photoId)}` : "";
}

async function sendPhoto(event, photoId) {
  if (!/^[a-f0-9-]+\.(jpg|png|webp)$/.test(photoId)) return response(404, { error: "Photo not found" });
  const store = photoStoreFor(event);
  if (!store) return response(404, { error: "Photo not found" });
  try {
    const bytes = await store.get(`photos/${photoId}`, { type: "arrayBuffer" });
    if (!bytes) return response(404, { error: "Photo not found" });
    const contentType = photoId.endsWith(".png") ? "image/png" : photoId.endsWith(".webp") ? "image/webp" : "image/jpeg";
    // A day, not for ever: a photo removed on request has to stop being served from caches.
    return {
      statusCode: 200,
      headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=86400" },
      body: Buffer.from(bytes).toString("base64"),
      isBase64Encoded: true,
    };
  } catch {
    return response(404, { error: "Photo not found" });
  }
}

// Place checks (spec-community.md): a person says a listed place has closed / moved / changed.
// They are never applied automatically: each becomes a GitHub issue for manual review, and a
// second report about the same place is added to that open issue as a comment instead.
const PLACE_CHECK_LABELS = {
  CLOSED: "It's closed",
  MOVED: "It has moved",
  RENAMED: "The name has changed",
  DETAILS_CHANGED: "The details are wrong",
  WRONG_CATEGORY: "Wrong type of place",
  NEW_PLACE: "A place is missing from the map",
};
// Real place ids carry a slash ("node/123", "manual/onest"). A slash is safe inside the quoted
// place-key search term; quotes and spaces stay out, so the term can't break out of its quotes.
const PLACE_KEY_PATTERN = /^[A-Za-z0-9:_./,-]{1,120}$/;

// Every value a caller can put in a one-line field of the public issue: no line breaks (they could forge the
// lines the server writes) and a bounded length.
function oneLine(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

function parsePlaceCheck(raw) {
  if (!raw || typeof raw !== "object") return null;
  const status = String(raw.status || "");
  const key = String(raw.key || "");
  if (!PLACE_CHECK_LABELS[status] || !PLACE_KEY_PATTERN.test(key)) return null;
  // A missing place has no id yet, so its name is what a reviewer has to go on.
  if (status === "NEW_PLACE" && !oneLine(raw.name, 120)) return null;
  return {
    status,
    key,
    label: PLACE_CHECK_LABELS[status],
    name: oneLine(raw.name, 120),
    category: oneLine(raw.category, 60),
  };
}

// Every place-check issue also carries a label naming the place ("place:node/123"), so GitHub's label
// filter lists everything reported about one location. GitHub caps a label name at 50 characters.
function placeLabelName(key) {
  return `place:${String(key).replace(/^place:(id:)?/, "")}`.slice(0, 50);
}

// A reporter is credited later (spec-community.md, Rewards) when their issue is closed as completed.
// The public issue carries only an opaque reference; the server keeps the reference -> device id
// mapping, so nobody can read a device id off GitHub.

// The two records an erasure reads: whose the reference is, and which public issue holds something of theirs.
// Returns whether the issue already had a record. Written before the deletion is checked (withdrawIfDeleted).
async function indexIssue(store, deviceId, ref, issue, photoId) {
  await store.put(`refs/${ref}`, { deviceId });
  // One record per public issue, outside the capped `mine/` log, so a data-deletion request can always find
  // every issue filed from this device however many reports it has made.
  // It also keeps the ids of the photos sent to that issue: a deletion removes these and no others. A new report
  // clears `done`, so an earlier, unfinished deletion looks at the issue again.
  if (!Number.isInteger(issue)) return false;
  const key = `issues/${deviceId}/${issue}`;
  // A record that cannot be read counts as there, so that taking this report back never deletes an earlier one's.
  const existed = await readLatest(store, key).then(Boolean, () => true);
  await updateKey(store, key, (current) => {
    const { done, photos = [], ...rest } = current || {};
    // The change can run again on its own saved result, which already holds this photo.
    const all = photoId && !photos.includes(photoId) ? [...photos, photoId] : photos;
    return { ...rest, ts: Date.now(), ...(all.length ? { photos: all } : {}) };
  });
  return existed;
}

// Whether the account was deleted while a report was being filed. Asked only after the report's records are written:
// a deletion that lists them later finds them, and one that listed them earlier had written its marker first. When it
// was, what was just filed is taken back: redacted or closed on the live site (else left for a person, by number),
// its photo deleted and the records naming the device removed. False when the marker cannot be read, which leaves
// the issue's number in the log for a person.
async function withdrawIfDeleted(event, store, { deviceId, ref, issue, photoId, entry, existed }) {
  const byHand = (numbers) => console.warn("[account-delete] check by hand", JSON.stringify({ pending: numbers, photosToCheck: [] }));
  try {
    if (!(await deviceDeleted(store, deviceId))) return false;
  } catch {
    if (Number.isInteger(issue)) byHand([issue]);
    return false;
  }
  const photos = new Set(photoId ? [photoId] : []);
  let redacted = false;
  const github = isProductionDeploy() ? makeGithubIssueEditor() : null;
  if (github && Number.isInteger(issue)) {
    try { redacted = (await redactIssue(github, issue, new Set([ref]), photos, async () => {})) === "redacted"; } catch {}
  }
  if (!redacted && Number.isInteger(issue)) byHand([issue]);
  try {
    if (photoId) await photoStoreFor(event).delete(`photos/${photoId}`);
    await store.delete(`refs/${ref}`);
    const key = `issues/${deviceId}/${issue}`;
    const record = Number.isInteger(issue) ? await readLatest(store, key) : null;
    // A record from an earlier report stays for the deletion to finish with; only this report's photo comes off it.
    if (record && existed) await store.put(key, { ...record, photos: (record.photos || []).filter((id) => !photos.has(id)) });
    else if (record) await store.delete(key);
    const mine = entry && (await readLatest(store, `mine/${deviceId}`));
    if (Array.isArray(mine)) {
      const rest = mine.filter((m) => !(m && m.id === entry.id && m.issue === entry.issue));
      if (rest.length) await store.put(`mine/${deviceId}`, rest);
      else await store.delete(`mine/${deviceId}`);
    }
  } catch {
    byHand(Number.isInteger(issue) ? [issue] : []);
  }
  return true;
}

// True when the report was taken back because its account was deleted meanwhile.
async function recordReporter(event, deviceId, ref, entry, photoId) {
  let store;
  // True until the index write answers: a failed one may sit beside an earlier report's record, which must stay.
  let existed = true;
  try {
    store = openStore(event);
    existed = await indexIssue(store, deviceId, ref, entry.issue, photoId);
    const record = { ...entry, ts: Date.now() };
    await updateKey(store, `mine/${deviceId}`, (current) => {
      const mine = Array.isArray(current) ? current : [];
      // The change can run again on its own saved result, which already holds this record.
      if (!mine.some((m) => m && m.ts === record.ts && m.id === record.id && m.issue === record.issue)) mine.push(record);
      return mine.slice(-MINE_LOG_MAX);
    });
  } catch {
    // Rewards are a bonus: a storage hiccup must never fail the report itself.
  }
  return Boolean(store) && withdrawIfDeleted(event, store, { deviceId, ref, issue: entry.issue, photoId, entry, existed });
}

// A repeat of a report already on GitHub: the answer to the first send may have been lost, leaving it unrecorded.
// It is recorded only when the issue body or comment carrying this request id ends with this device's own
// reference, since anyone can read a request id off GitHub. Throws when the comments cannot be read, so the
// outbox sends the report again. True as recordReporter's.
async function recordRepeatedReport(event, { issueUrl, headers, issue, deviceId, ref, entry }) {
  try {
    const mine = await openStore(event).get(`mine/${deviceId}`);
    if (Array.isArray(mine) && mine.some((m) => m && m.id === entry.id && m.issue === issue.number)) return false;
  } catch {}
  const marker = new RegExp(`request-id:${entry.id}(?![a-zA-Z0-9-])`);
  const theirs = (body) => marker.test(String(body || "")) && lastReporterRef(body) === ref;
  let found = theirs(issue.body) ? issue.body : "";
  for (let page = 1; !found && page <= COMMENT_PAGES_MAX; page += 1) {
    const answer = await fetch(`${issueUrl}/comments?per_page=100&page=${page}`, { headers });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status} listing comments`);
    const comments = await answer.json();
    found = (comments.find((comment) => theirs(comment.body)) || {}).body || "";
    if (comments.length < 100) break;
  }
  if (!found) return false;
  // The photo sent with the lost attempt was noted against the device (photo-unfiled/): it belongs to this issue.
  const linked = /\?photo=([a-f0-9-]+\.(?:jpg|png|webp))/.exec(found);
  let photoId = null;
  try {
    if (linked && await openStore(event).get(`photo-unfiled/${deviceId}/${linked[1]}`)) photoId = linked[1];
  } catch {}
  return recordReporter(event, deviceId, ref, entry, photoId);
}

// GitHub refuses an issue body over 65,536 characters, and the visitor only ever sees the refusal. A
// message this long is turned away here, with a sentence the visitor can act on, before anything is sent.
const REPORT_DETAILS_MAX = 5000;
// How many hundreds of an issue's comments are read to find a repeated report's own.
const COMMENT_PAGES_MAX = 5;
// What a visitor sees when the report could not be filed for a reason on our side. The developer detail
// (which setting is missing, GitHub's own message) goes to the server log, never into the response.
const REPORT_UNAVAILABLE = "We could not send your report just now. Your text is still here.";

function normalizedToken(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^['\"]|['\"]$/g, "");
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

// Tests swap the store so a rate-limit document never lands on disk.
let rateLimitStoreOverride = null;
// Claims one request id at a time, so two copies of a report in flight (a send that timed out on the
// phone plus the outbox's retry) cannot both file an issue. GitHub's search index lags, so the search
// below cannot be relied on for this on its own. A claim older than REPORT_CLAIM_STALE_MS is taken over.
let claimStoreOverride = null;
const REPORT_CLAIM_STALE_MS = 2 * 60 * 1000;

exports.handler = async (event) => {
  if (event.httpMethod === "GET" && event.queryStringParameters?.photo) {
    return sendPhoto(event, String(event.queryStringParameters.photo));
  }
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cache-Control": "no-store",
      },
      body: "",
    };
  }

  if (event.httpMethod !== "POST") {
    return response(405, { error: "Method not allowed" });
  }

  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return response(400, { error: "Invalid JSON payload" });
  }
  if (!payload || typeof payload !== "object") return response(400, { error: "Invalid JSON payload" });

  const reportType = oneLine(payload.reportType, 60) || "missing-data";
  const details = String(payload.details || "").trim();
  // General feedback never carries a position into a public issue. Cached apps and queued outbox items
  // still send one (and a page URL that can hold one), so both are dropped here as well as in the app.
  const isFeedback = reportType === "feedback";
  const location = !isFeedback && payload.location && typeof payload.location === "object" ? payload.location : null;
  const locationContextRaw = payload.locationContext && typeof payload.locationContext === "object" ? payload.locationContext : null;
  const locationContext = locationContextRaw ? {
    type: oneLine(locationContextRaw.type, 60),
    name: oneLine(locationContextRaw.name, 120),
  } : null;
  const appVersion = oneLine(payload.appVersion, 60);
  const rawPageUrl = oneLine(payload.pageUrl, 500);
  const pageUrl = isFeedback ? rawPageUrl.split(/[?#]/)[0] : rawPageUrl;
  const userAgent = oneLine(payload.userAgent, 400);
  const rawDeviceId = String(payload.deviceId || "").trim();
  const deviceId = isDeviceId(rawDeviceId) ? rawDeviceId : "";
  const rawRequestId = String(payload.requestId || "").trim().slice(0, 100);
  const requestId = /^[a-zA-Z0-9-]+$/.test(rawRequestId) ? rawRequestId : "";
  let photo;
  try {
    photo = parsePhoto(payload.photo);
  } catch (error) {
    return response(400, { error: error.message });
  }

  const isPlaceCheck = reportType === "place-check";
  const placeCheck = isPlaceCheck ? parsePlaceCheck(payload.placeCheck) : null;
  if (isPlaceCheck && !placeCheck) {
    return response(400, { error: "Invalid place check" });
  }
  // A place check's status is the report; the free text is an optional note on top of it.
  if (!isPlaceCheck && !details) {
    return response(400, { error: "Details are required" });
  }
  if (details.length > REPORT_DETAILS_MAX) {
    return response(400, { error: "Your message is too long. Please keep it to 5,000 characters or fewer." });
  }

  const githubToken = normalizedToken(
    process.env.GITHUB_TOKEN
      || process.env.GH_TOKEN
      || process.env.GITHUB_FINE_GRAINED_TOKEN
      || process.env.GITHUB_PAT
  );
  const githubRepo = process.env.GITHUB_REPO || DEFAULT_REPO;

  if (!githubToken) {
    console.error("report-missing-data: GitHub issue integration is not configured at runtime. Set GITHUB_TOKEN (or GH_TOKEN / GITHUB_FINE_GRAINED_TOKEN / GITHUB_PAT) in Netlify Site settings → Environment variables for the active deploy context, then redeploy.");
    return response(503, { error: REPORT_UNAVAILABLE });
  }

  // Queued on a device whose account has since been deleted: refused before anything is stored or published.
  if (deviceId) {
    try {
      if (await deviceDeleted(rateLimitStoreOverride || openStore(event), deviceId)) return response(DELETED_DEVICE_STATUS, deletedDeviceBody());
    } catch {
      const unavailable = response(503, { error: REPORT_UNAVAILABLE });
      unavailable.headers["Retry-After"] = "30";
      return unavailable;
    }
  }

  // Past this point a report costs a GitHub call and may create an issue: cap how many one network,
  // one device and the whole site can send per hour (lib/report-rate-limit.js).
  const limited = await checkRateLimit(rateLimitStoreOverride || openStore(event), { ip: clientIp(event), deviceId });
  if (!limited.ok && limited.unavailable) {
    const unavailable = response(503, { error: REPORT_UNAVAILABLE });
    unavailable.headers["Retry-After"] = String(limited.retryAfter);
    return unavailable;
  }
  if (!limited.ok) {
    const limitedResponse = response(429, { error: "Too many reports right now. Please try again in a little while." });
    limitedResponse.headers["Retry-After"] = String(limited.retryAfter);
    return limitedResponse;
  }

  const isFeature = reportType === "feature-request";
  const isLocationIssue = reportType === "location-issue";
  const titlePrefix = isPlaceCheck ? "Place check" : isFeature ? "Feature request" : isLocationIssue ? "Location issue" : isFeedback ? "Feedback" : "Missing map data";
  const titleSubject = isPlaceCheck
    ? `${placeCheck.name || "Unnamed place"}: `
    : isLocationIssue && locationContext && locationContext.name ? `${locationContext.name}: ` : "";
  const title = `${titlePrefix}: ${titleSubject}${isPlaceCheck ? placeCheck.label : details.slice(0, 80)}`;

  const issueBodyLines = [
    "## Report",
    isPlaceCheck ? `**${placeCheck.label}**${details ? `\n\n${details}` : ""}` : details,
    "",
    "## Metadata",
    `- Type: ${reportType}`,
  ];
  if (isPlaceCheck) {
    issueBodyLines.push(
      `- Place: ${[placeCheck.name, placeCheck.category && `(${placeCheck.category})`].filter(Boolean).join(" ")}`,
      `- Reported status: ${placeCheck.status}`,
      `- Place key: place-key:${placeCheck.key}`
    );
  }

  if (locationContext && (locationContext.type || locationContext.name)) {
    issueBodyLines.push(`- Reported item: ${[locationContext.type, locationContext.name].filter(Boolean).join(" — ")}`);
  }

  issueBodyLines.push(
    `- App version: ${appVersion || "unknown"}`,
    `- Page URL: ${pageUrl || "unknown"}`,
    `- User agent: ${userAgent || "unknown"}`
  );

  if (location && Number.isFinite(Number(location.latitude)) && Number.isFinite(Number(location.longitude))) {
    issueBodyLines.push(`- Reported location: ${Number(location.latitude)}, ${Number(location.longitude)}`);
    issueBodyLines.push(`- Google Maps: https://maps.google.com/?q=${Number(location.latitude)},${Number(location.longitude)}`);
  }

  if (requestId) {
    issueBodyLines.push(`- Request ID: request-id:${requestId}`);
  }
  const ref = deviceId ? reporterRef(deviceId, process.env.COMMUNITY_REF_SECRET || githubToken) : "";
  issueBodyLines.push(`- Reporter ref: reporter-ref:${ref || "none"}`);

  const issuePayload = {
    title,
    body: issueBodyLines.join("\n"),
    labels: [isPlaceCheck ? "place-check" : isFeature ? "feature-request" : isLocationIssue ? "location-issue" : isFeedback ? "feedback" : "missing-data", "user-report", ...(isPlaceCheck ? [placeLabelName(placeCheck.key)] : [])],
  };

  const apiHeaders = {
    Authorization: `Bearer ${githubToken}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  // What the device's log keeps about the report, once an issue holds it.
  const reportEntry = (issue) => (isPlaceCheck
    ? { id: requestId, kind: "place", status: placeCheck.status, target: placeCheck.key, issue }
    : { id: requestId, kind: "feedback", status: "FEEDBACK", issue });

  // The claim (see claimStoreOverride) is made inside the try so a store failure is a 502 and the outbox retries.
  let claimKey = null;
  let claimStore = null;
  const releaseClaim = async () => { if (claimKey) await claimStore.delete(claimKey).catch(() => {}); };
  // The stored photo, until an issue or comment carries it: a report that is not filed leaves none behind.
  let storedPhoto = null;
  let photoStore = null;
  const dropPhoto = async () => { if (storedPhoto) await photoStore.delete(`photos/${storedPhoto}`).catch(() => {}); storedPhoto = null; };
  // Set once a POST's answer is lost or is a server error: GitHub may have accepted it, so the photo it links stays.
  let mayBeFiled = false;
  const post = async (url, body) => {
    try {
      const answer = await fetch(url, { method: "POST", headers: { ...apiHeaders, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (answer.status >= 500) mayBeFiled = true;
      return answer;
    } catch (error) {
      mayBeFiled = true;
      throw error;
    }
  };
  // A kept photo that no issue record names is noted against the device, so that erasure can find it. The note is
  // written before the deletion is checked, as a report's records are (withdrawIfDeleted).
  const dropOrKeepPhoto = async () => {
    if (!mayBeFiled) return dropPhoto();
    if (!deviceId) return;
    try {
      const store = openStore(event);
      const key = `photo-unfiled/${deviceId}/${storedPhoto}`;
      if (storedPhoto) await store.put(key, { ts: Date.now() });
      if (!(await deviceDeleted(store, deviceId))) return;
      console.warn("[account-delete] check by hand: a report sent while its account was deleted may have been filed");
      if (storedPhoto) await store.delete(key);
      await dropPhoto();
    } catch {}
  };
  // The report was taken back, so it was not sent.
  const refuseDeleted = async () => {
    await releaseClaim();
    return response(DELETED_DEVICE_STATUS, deletedDeviceBody());
  };
  // The open place issue a comment is being sent to, while GitHub may or may not hold it.
  let commentingOn = null;
  const finishClaim = async (issue) => {
    if (claimKey) await claimStore.put(claimKey, { status: "filed", at: Date.now(), issueNumber: issue.number, issueUrl: issue.html_url }).catch(() => {});
  };
  try {
    if (requestId) {
      claimStore = claimStoreOverride || openStore(event);
      claimKey = `report-claims/${requestId}`;
      const claim = await claimStore.get(claimKey);
      if (claim && claim.status === "filed") {
        return response(200, { ok: true, duplicate: true, issueNumber: claim.issueNumber, issueUrl: claim.issueUrl });
      }
      if (claim && Date.now() - claim.at < REPORT_CLAIM_STALE_MS) {
        return response(503, { error: "This report is already being sent. Please try again in a moment." });
      }
      await claimStore.put(claimKey, { status: "pending", at: Date.now() });
    }

    // Same report retried (e.g. after a dropped response, or a double-tap
    // that slipped past the client-side guard) carries the same requestId.
    // Look for an issue we already filed for it before creating another.
    if (requestId) {
      const searchQuery = `repo:${githubRepo} in:body,comments "request-id:${requestId}"`;
      const searchResponse = await fetch(
        `https://api.github.com/search/issues?q=${encodeURIComponent(searchQuery)}`,
        { headers: apiHeaders }
      );
      if (searchResponse.ok) {
        const searchData = await searchResponse.json().catch(() => ({}));
        const existingIssue = Array.isArray(searchData.items) ? searchData.items[0] : null;
        if (existingIssue) {
          if (ref && await recordRepeatedReport(event, { issueUrl: `https://api.github.com/repos/${githubRepo}/issues/${existingIssue.number}`, headers: apiHeaders, issue: existingIssue, deviceId, ref, entry: reportEntry(existingIssue.number) })) return refuseDeleted();
          await finishClaim(existingIssue);
          return response(200, {
            ok: true,
            duplicate: true,
            issueNumber: existingIssue.number,
            issueUrl: existingIssue.html_url,
          });
        }
      }
    }

    // Stored before the place search, so that a comment and a new issue can both carry it.
    let photoSection = "";
    if (photo) {
      photoStore = photoStoreFor(event);
      if (!photoStore) {
        await releaseClaim();
        return response(503, { error: "Photo storage is unavailable. Please try again without the photo." });
      }
      const photoId = `${randomUUID()}.${photo.extension}`;
      try {
        await photoStore.set(`photos/${photoId}`, photo.bytes, { metadata: { contentType: photo.contentType } });
      } catch {
        await releaseClaim();
        return response(503, { error: "Could not save the photo. Please try again." });
      }
      storedPhoto = photoId;
      const photoUrl = reportPhotoUrl(photoId, pageUrl);
      if (!photoUrl) { await dropPhoto(); await releaseClaim(); return response(503, { error: "Could not link the photo. Please try again." }); }
      photoSection = `\n\n## Photo\n![Photo attached to report](${photoUrl})`;
    }

    // One open issue per place: a further report about the same place is added to it.
    if (isPlaceCheck) {
      const placeQuery = `repo:${githubRepo} is:issue is:open label:place-check in:body "place-key:${placeCheck.key}"`;
      const placeSearch = await fetch(
        `https://api.github.com/search/issues?q=${encodeURIComponent(placeQuery)}`,
        { headers: apiHeaders }
      );
      if (placeSearch.ok) {
        const placeData = await placeSearch.json().catch(() => ({}));
        const openIssue = Array.isArray(placeData.items) ? placeData.items[0] : null;
        if (openIssue) {
          const commentLines = [`Another report: **${placeCheck.label}** (${placeCheck.status})`];
          if (details) commentLines.push("", details);
          if (location && Number.isFinite(Number(location.latitude)) && Number.isFinite(Number(location.longitude))) {
            commentLines.push("", `- Reported location: ${Number(location.latitude)}, ${Number(location.longitude)}`);
          }
          if (requestId) commentLines.push(`- Request ID: request-id:${requestId}`);
          commentLines.push(`- Reporter ref: reporter-ref:${ref || "none"}`);
          commentingOn = openIssue.number;
          const commentResponse = await post(`https://api.github.com/repos/${githubRepo}/issues/${openIssue.number}/comments`, { body: commentLines.join("\n") + photoSection });
          if (commentResponse.ok) {
            if (ref && await recordReporter(event, deviceId, ref, reportEntry(openIssue.number), storedPhoto)) return refuseDeleted();
            await finishClaim(openIssue);
            return response(200, { ok: true, merged: true, issueNumber: openIssue.number, issueUrl: openIssue.html_url });
          }
          // GitHub may have kept the comment all the same, and a new issue follows below: an erasure has to look at both.
          if (ref && commentResponse.status >= 500) {
            const store = openStore(event);
            const existed = await indexIssue(store, deviceId, ref, openIssue.number, storedPhoto).catch(() => true);
            if (await withdrawIfDeleted(event, store, { deviceId, ref, issue: openIssue.number, photoId: storedPhoto, existed })) return refuseDeleted();
          }
          commentingOn = null;
        }
      }
    }

    issuePayload.body += photoSection;

    // GitHub drops a label it does not know when an issue is created, so the per-place and feedback labels
    // have to exist first. An existing label answers 422, which is fine; any other failure must not stop the report.
    const newLabel = isPlaceCheck ? { name: placeLabelName(placeCheck.key), color: "c5def5", description: "Reports about one place" }
      : isFeedback ? { name: "feedback", color: "d4c5f9", description: "General feedback from the app" }
      : null;
    if (newLabel) {
      await fetch(`https://api.github.com/repos/${githubRepo}/labels`, {
        method: "POST",
        headers: { ...apiHeaders, "Content-Type": "application/json" },
        body: JSON.stringify(newLabel),
      }).catch(() => {});
    }

    const issueResponse = await post(`https://api.github.com/repos/${githubRepo}/issues`, issuePayload);

    const issueData = await issueResponse.json().catch(() => ({}));

    if (!issueResponse.ok) {
      await dropOrKeepPhoto();
      await releaseClaim();
      // GitHub's own status and message are for the log. The visitor's report is not filed, so this is a 502
      // (an upstream failure, which the client outbox retries) rather than GitHub's status passed through.
      console.error(`report-missing-data: GitHub answered ${issueResponse.status} creating an issue: ${(issueData && issueData.message) || "no message"}`);
      return response(502, { error: REPORT_UNAVAILABLE });
    }

    if (ref && await recordReporter(event, deviceId, ref, reportEntry(issueData.number), storedPhoto)) return refuseDeleted();
    await finishClaim(issueData);
    return response(200, {
      ok: true,
      issueNumber: issueData.number,
      issueUrl: issueData.html_url,
    });
  } catch (error) {
    console.error(`report-missing-data: request to GitHub failed: ${error && error.message}`);
    // A comment whose answer was lost may be on the issue: its number is known, so an erasure can be pointed at it.
    if (ref && commentingOn) {
      const store = openStore(event);
      const existed = await indexIssue(store, deviceId, ref, commentingOn, storedPhoto).catch(() => true);
      if (await withdrawIfDeleted(event, store, { deviceId, ref, issue: commentingOn, photoId: storedPhoto, existed })) return refuseDeleted();
    }
    await dropOrKeepPhoto();
    await releaseClaim();
    return response(502, { error: REPORT_UNAVAILABLE });
  }
};

exports.setRateLimitStore = (store) => { rateLimitStoreOverride = store; };
exports.setClaimStore = (store) => { claimStoreOverride = store; };
exports.REPORT_PHOTO_MAX_BYTES = REPORT_PHOTO_MAX_BYTES;
exports.parsePhoto = parsePhoto;
exports.parsePlaceCheck = parsePlaceCheck;
exports.placeLabelName = placeLabelName;
exports.reportPhotoUrl = reportPhotoUrl;
