// Deleting what the Community features hold about one person, on request (privacy policy, section 13).
//
// Everything is keyed by the anonymous device id (the recovery code the person gives us), and an account
// is only a set of device ids, so one device id is enough to find everything. With `includeAccount` every
// device linked to the same account goes too, along with the account's link records.
//
// What is removed from the store: the reports, the per-device index (`mine/`), the device's link and the
// account's membership markers, the per-day counters, the reporter-ref records that credit rewards to the
// device, the reward records (`validations`), its paid-coin ledger entries (and a `deleted-coins/<device>` tombstone that stops a rebuild under way, or started moments later, from paying it again), and the device's entry in its score shard. The snapshot is then
// rebuilt, so the overlay and scores no longer include it. With `includeAccount`, the name on each beta invite the account
// used, and any leaderboard name they chose, is removed too; the invite stays used and access is unchanged.
//
// What is only *reported*: the public GitHub issues filed from the person's place changes and feedback. They
// hold no device id (only an opaque reporter reference), but their text is the person's. An issue is not
// necessarily theirs (a second report about a place is a comment on the first), so `github` (a client) edits
// only what carries their reference: it redacts and closes their own issues and redacts their own comments on
// anyone's. Without a client, and for an issue where nothing carries their reference, the number comes back as
// `pending` for a person to handle by hand. The photos deleted are the ids the filer stored against the issue
// (`issues/<device>/<n>`), never one read from the issue's text; an issue that links any other photo comes back in
// `photosToCheck`. Each finished issue is marked on that record, so a retry carries on where the last one stopped.
const { rebuildComputed, scoreShard } = require("./community-computed");
const { mapLimit } = require("./map-limit");
const { isDeviceId } = require("./device-id");
const { dailyKeyHash } = require("./report-rate-limit");
const { PAID_COINS_KEY, writeTombstones } = require("./community-coins");
const { updateKey, readLatest } = require("./community-store");
const { reporterRef, refSecret, lastReporterRef } = require("./reporter-ref");
const { eraseBetaNames, testerNameKey } = require("./beta-access");
const { writeDeviceTombstones, deviceHash } = require("./deleted-devices");
const { SESSION_MS } = require("./auth-session");
const { accountKey } = require("./community-account");

const READ_CONCURRENCY = 25;

const REDACTED_BODY = "_The reporter asked for this report to be removed._";

// A storage failure must stop a deletion, never read as "nothing there": the caller would report `deleted: true`
// with records left behind. So listing errors propagate (the endpoint answers 503 and the request is retried).
// Every read that decides what is deleted goes through `strict`, which throws on a storage error (the Blobs
// wrapper's plain `get` turns one into "not found"). A store without `getStrict` (a test double) is used as is.
const listAll = (store, prefix) => store.list(prefix);
const strict = (store, key) => (store.getStrict ? store.getStrict(key) : store.get(key));
// For what an upload or an earlier attempt may have written a moment ago (`issues/`, `mine/`, `photo-unfiled/`,
// `account-leaving/`): the tombstone is written first and these are read after it, so they must not lag.
const listLatest = (store, prefix) => (store.listLatest ? store.listLatest(prefix) : store.list(prefix));

const PHOTO_LINK = /\?photo=([a-f0-9-]+\.(?:jpg|png|webp))/g;
// No new issue is started this long into a request, so that it can answer within the function's time limit.
const ISSUE_BUDGET_MS = 15000;

// Redacts what one issue holds of the person whose references these are: "redacted" or "pending". Comments go
// first and the body last, so after a failure part-way the body still carries the reference for the retry.
// `flagPhoto` is called before any edit when what is about to be removed links a photo not in `stored`: the edit
// takes the link out of view, so a failure after it must not lose the fact.
async function redactIssue(github, number, refs, stored, flagPhoto) {
  let issue;
  try {
    issue = await github.getIssue(number);
  } catch (error) {
    if (error.status === 404 || error.status === 410) return "pending";
    throw error;
  }
  const theirs = (body) => refs.has(lastReporterRef(body));
  const comments = (await github.listComments(number)).filter((comment) => theirs(comment.body));
  const unknownPhoto = (body) => [...String(body || "").matchAll(PHOTO_LINK)].some((match) => !stored.has(match[1]));
  const own = theirs(issue.body);
  if ([...comments, ...(own ? [issue] : [])].some((item) => unknownPhoto(item.body))) await flagPhoto();
  for (const comment of comments) await github.editComment(comment.id, { body: REDACTED_BODY });
  const title = `Removed report #${number}`;
  if (own) {
    await github.editIssue(number, { body: REDACTED_BODY, title, state: "closed", state_reason: "not_planned" });
    return "redacted";
  }
  // An earlier attempt may already have redacted it, taking the reference with it.
  const alreadyRedacted = issue.body === REDACTED_BODY && issue.title === title;
  return comments.length || alreadyRedacted ? "redacted" : "pending";
}

// The account and every login merged into it, following the alias records.
async function mergedAccounts(store, account, known = []) {
  const aliasKeys = await listAll(store, "accountalias/");
  const aliases = await mapLimit(aliasKeys, READ_CONCURRENCY, (key) => strict(store, key));
  const merged = new Set([account, ...known]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [i, key] of aliasKeys.entries()) {
      const from = key.slice("accountalias/".length);
      if (aliases[i] && merged.has(aliases[i].to) && !merged.has(from)) { merged.add(from); grew = true; }
    }
  }
  return { merged, aliasKeys, aliases };
}

// The provider ids of these logins that are known: kept by a merge (`accountmerged/`), handed in by the request or
// carried over from an earlier attempt. A login merged before they were kept has none.
async function loginSubs(store, logins, known) {
  const subs = [...known];
  for (const into of logins) {
    for (const key of await listAll(store, `accountmerged/${into}/`)) subs.push(...(((await strict(store, key)) || {}).subs || []));
  }
  return [...new Set(subs)].filter((sub) => logins.has(accountKey(sub)));
}

// A person deleting their own account from the app (auth-delete-account.js). Nothing they send chooses what goes:
// the devices are those whose ownership record (`devicelink/`, the only thing trusted) names the account or a login
// merged into it, so a stray membership marker never takes someone else's device. An account with no device still
// loses its beta membership and invite name.
async function deleteAccountData(store, account, options = {}) {
  // What an earlier attempt listed: it may have removed the aliases and links that said so.
  const earlier = (await readLatest(store, `account-leaving/${account}`)) || {};
  const { merged } = await mergedAccounts(store, account, earlier.accounts);
  const keys = await listAll(store, "devicelink/");
  const owners = await mapLimit(keys, READ_CONCURRENCY, (key) => strict(store, key));
  const devices = keys.filter((key, i) => owners[i] && merged.has(owners[i].account)).map((key) => key.slice("devicelink/".length));
  const subs = [...(options.sub ? [options.sub] : []), ...(earlier.subs || [])];
  return deleteCommunityData(store, { ...options, self: { account, devices, logins: [...merged], hashes: earlier.devices || [], subs } });
}

// `photos` (optional) removes a stored photo: { delete(photoId) }. A report's photo that cannot be removed throws,
// and an issue's marks that issue failed; either way the record naming it stays and the request is sent again.
// `self` (deleteAccountData only) replaces `deviceId`: the account and its proven devices. It also ends the account's
// beta membership, and `afterRemoved(logins, deviceHashes, subs)` runs once everything else is gone. All three lists
// are first kept under every login (`account-leaving/<login>`), so a repeat from any of them still has them.
async function deleteCommunityData(store, { deviceId, includeAccount = false, self = null, github = null, redactIssues = false, photos = null, fetchJson = null, clock = Date.now, issueBudgetMs = ISSUE_BUDGET_MS, afterRemoved = null } = {}) {
  if (!self && !isDeviceId(deviceId)) throw new Error("a device id is required");
  if (self) includeAccount = true;
  const started = clock();
  const summary = { complete: true, retained: [], devices: 0, reports: 0, links: 0, refs: 0, rewards: 0, coins: 0, counters: 0, invites: 0, issues: { redacted: [], pending: [], failed: [], photosToCheck: [] } };

  // 1. Which devices: the one asked about, and (if asked) every device on its account.
  const devices = new Set(self ? self.devices : [deviceId]);
  const owner = self ? null : await strict(store, `devicelink/${deviceId}`);
  const account = self ? self.account : owner && owner.account ? owner.account : null;
  if (!self && includeAccount && account) {
    const prefix = `accountdevices/${account}/`;
    for (const key of await listAll(store, prefix)) devices.add(key.slice(prefix.length));
  }
  summary.devices = devices.size;
  // Before anything is listed, so an upload arriving from now on is refused (lib/deleted-devices.js).
  await writeDeviceTombstones(store, devices);

  // 2. The issues to deal with, read from the per-device indexes before they are deleted.
  // number -> the record each device holds for it.
  const issues = new Map();
  const holders = (number) => issues.get(number) || issues.set(number, new Map()).get(number);
  for (const device of devices) {
    // The uncapped per-issue records, plus the older capped log for issues filed before those existed.
    const keys = await listLatest(store, `issues/${device}/`);
    const records = await mapLimit(keys, READ_CONCURRENCY, (key) => readLatest(store, key));
    for (const [i, key] of keys.entries()) { const n = /(\d+)$/.exec(key); if (n) holders(Number(n[1])).set(device, records[i] || {}); }
    for (const entry of (await readLatest(store, `mine/${device}`)) || []) {
      const number = Number(entry && entry.issue);
      if (number && !holders(number).has(device)) holders(number).set(device, {});
    }
  }

  // 3. Reports in the ledger.
  // Read a few at a time rather than one after another, so a large ledger fits the function's time limit.
  const reportKeys = await listAll(store, "reports/");
  const reports = await mapLimit(reportKeys, READ_CONCURRENCY, (key) => strict(store, key));
  for (const [i, key] of reportKeys.entries()) {
    if (reports[i] && devices.has(reports[i].deviceId)) {
      if (reports[i].photoId && photos) await photos.delete(reports[i].photoId);
      await store.delete(key);
      summary.reports += 1;
    }
  }

  // Photos kept for a report GitHub may have accepted although its answer never arrived: no issue record names them.
  if (photos) for (const device of devices) {
    for (const key of await listLatest(store, `photo-unfiled/${device}/`)) {
      await photos.delete(key.slice(`photo-unfiled/${device}/`.length));
      await store.delete(key);
    }
  }

  // 4. Per-device counters. The issue indexes (`mine/`, `issues/`) and references (`refs/`) are NOT deleted here:
  // they are the only record of which public issues to redact and whose they are, so they go after step 7 and a retry after any failure still reaches every issue.
  // The ownership records (`devicelink/`, `accountdevices/`) are what a retry
  // uses to find the account again, so they go last (step 9), only after everything else has been removed.
  const links = [];
  for (const device of devices) {
    const link = await strict(store, `devicelink/${device}`);
    if (link) links.push({ device, account: link.account || null });
    for (const key of await listAll(store, `devices/${device}-`)) { await store.delete(key); summary.counters += 1; }
  }

  // The account's daily report counters (keyed by an HMAC of the account id) go with the account's data.
  // Its beta code tries are under the same HMAC, behind a `beta-try-` prefix (lib/beta-access.js, takeTry).
  if (includeAccount && account) {
    for (const login of self ? (await mergedAccounts(store, account, self.logins)).merged : [account]) {
      const hash = dailyKeyHash(login);
      for (const prefix of [`accounts/${hash}-`, `accounts/beta-try-${hash}-`, `accounts/beta-name-${hash}-`]) {
        for (const key of await listAll(store, prefix)) { await store.delete(key); summary.counters += 1; }
      }
    }
  }

  // 5. Reporter references (they credit rewards to a device) and reward records.
  // The devices' references, to tell which issues and comments are theirs: as stored, and recomputed for any whose
  // record was never written. A stored one is only marked `erased` here (it pays no more rewards) and is deleted at
  // step 8b: after the secret or token it was made with is replaced, it cannot be recomputed.
  const ownRefs = new Set([...devices].map((device) => reporterRef(device, refSecret())));
  const refKeys = await listAll(store, "refs/");
  const refs = await mapLimit(refKeys, READ_CONCURRENCY, (key) => strict(store, key));
  for (const [i, key] of refKeys.entries()) {
    if (!refs[i] || !devices.has(refs[i].deviceId)) continue;
    ownRefs.add(key.slice("refs/".length));
    if (!refs[i].erased) await store.put(key, { ...refs[i], erased: true });
  }
  // A tombstone first, so a rebuild or register check that began before this deletion, or just after it, cannot pay
  // these devices again; then their reward records and coins go with the store's compare-and-set, so a writer saving at
  // the same moment cannot bring them back.
  await writeTombstones(store, devices);
  if (await strict(store, "validations")) {
    await updateKey(store, "validations", (stored) => {
      const items = stored && Array.isArray(stored.items) ? stored.items : [];
      const keptItems = items.filter((item) => !devices.has(item.deviceId));
      // As for the coins below, a re-run on its own saved result has nothing left to remove.
      summary.rewards = Math.max(summary.rewards, items.length - keptItems.length);
      return { ...(stored || {}), items: keptItems };
    });
  }

  // The paid-coin ledger keeps what each device earned; its entries go too, or the recount would keep their points.
  if (await strict(store, PAID_COINS_KEY)) {
    await updateKey(store, PAID_COINS_KEY, (stored) => {
      const entries = stored && Array.isArray(stored.entries) ? stored.entries : [];
      const keptCoins = entries.filter((entry) => !(entry && devices.has(entry.d)));
      // The change can run again on its own saved result, which has nothing left to remove.
      summary.coins = Math.max(summary.coins, entries.length - keptCoins.length);
      return { ...(stored || {}), entries: keptCoins };
    });
  }

  // 6. The device's entry in its score shard, which a rebuild would not rewrite if nothing else lives there.
  for (const device of devices) {
    const shardKey = `scores/${scoreShard(device)}`;
    const shard = await strict(store, shardKey);
    if (shard && shard.scores && Object.prototype.hasOwnProperty.call(shard.scores, device)) {
      delete shard.scores[device];
      await store.put(shardKey, shard);
    }
  }

  // 7. Public issues, and the photos stored for them.
  let attempted = 0;
  for (const [number, held] of issues) {
    if (!Number.isInteger(number)) continue;
    const records = [...held.values()];
    // Finished only when every holder's record says so: another device's comment or photo may not be dealt with yet.
    const done = records.every((record) => record.done) ? (records.find((record) => record.done === "redacted") || records[0]).done : undefined;
    const redactedBefore = records.some((record) => record.done === "redacted");
    let checkPhoto = records.some((record) => record.photoCheck);
    const mark = async (patch) => {
      for (const [device, record] of held) await store.put(`issues/${device}/${number}`, Object.assign(record, patch));
    };
    let result = done;
    if (!result) {
      const redact = Boolean(github && redactIssues);
      if (redact && attempted && clock() - started >= issueBudgetMs) { summary.issues.failed.push(number); continue; }
      try {
        const stored = new Set(records.flatMap((record) => record.photos || []));
        if (photos) for (const id of stored) await photos.delete(id);
        result = "pending";
        if (redact) {
          attempted += 1;
          result = await redactIssue(github, number, ownRefs, stored, async () => { checkPhoto = true; await mark({ photoCheck: true }); });
          // Nothing left to edit after an earlier redaction is still a redacted issue.
          if (redactedBefore) result = "redacted";
          await mark({ done: result });
        }
      } catch {
        result = "failed";
      }
    }
    summary.issues[result].push(number);
    if (checkPhoto) summary.issues.photosToCheck.push(number);
  }

  // 8. The snapshot, so the overlay and scores stop including it. An account with no device has nothing in it.
  if (devices.size) await rebuildComputed(store, { strict: true, fetchJson });

  // 8b. The issue indexes, now that every issue has been redacted or handed back and the snapshot is rebuilt: they are
  // the only record of which issues to deal with, so a failure above (the rebuild included) leaves them for the retry.
  // A device with an unfinished issue keeps its index and references, and with them its ownership records (step 9),
  // so sending the request again from any device on the account reaches it.
  const unresolved = new Set(summary.issues.failed);
  const kept = new Set();
  for (const device of devices) {
    const keys = await listLatest(store, `issues/${device}/`);
    const mine = (await readLatest(store, `mine/${device}`)) || [];
    const holdsFailed = unresolved.size && (keys.some((k) => unresolved.has(Number((/(\d+)$/.exec(k) || [])[1]))) || mine.some((e) => e && unresolved.has(Number(e.issue))));
    if (holdsFailed) { kept.add(device); continue; }
    await store.delete(`mine/${device}`);
    for (const key of keys) await store.delete(key);
  }
  for (const [i, key] of refKeys.entries()) {
    if (refs[i] && devices.has(refs[i].deviceId) && !kept.has(refs[i].deviceId)) { await store.delete(key); summary.refs += 1; }
  }
  summary.retained = [...kept];
  summary.complete = kept.size === 0;

  // 9. Ownership records, last: until now a failed request could be sent again and still find every device.
  // Logins merged into the account leave `accountalias/<from>` and `accountmerged/<into>/<from>` behind; those go with it.
  // The requesting device's own devicelink goes very last: a retry reaches the account only through it, so it must
  // outlive every other device's links and the account-wide cleanup. For other devices, devicelink goes before
  // its accountdevices entry, because that entry is how a retry still finds the device.
  // While any device keeps its index (a failed redaction), the requesting device and every kept device also keep their
  // records, and the account's aliases stay, so a retry from any device on the account still reaches the kept index.
  // A device linked from another phone while this request ran has not had its reports removed: nothing of the account
  // is forgotten, and the next attempt includes it.
  let hashes = [];
  let subs = [];
  if (self) {
    hashes = [...new Set([...self.hashes, ...[...devices].map(deviceHash)])];
    const { merged } = await mergedAccounts(store, account, self.logins);
    subs = await loginSubs(store, merged, self.subs);
    for (const login of merged) await store.put(`account-leaving/${login}`, { accounts: [...merged], devices: hashes, subs, exp: Date.now() + SESSION_MS });
    for (const login of merged) {
      for (const key of await listAll(store, `accountdevices/${login}/`)) {
        const device = key.slice(`accountdevices/${login}/`.length);
        const now = devices.has(device) ? null : await strict(store, `devicelink/${device}`);
        if (now && now.account === login) { kept.add(device); summary.complete = false; }
      }
    }
  }
  const holdOwn = kept.size > 0;
  const keepRecord = (device) => holdOwn && (kept.has(device) || device === deviceId);
  const own = links.filter((l) => l.device === deviceId && !holdOwn);
  for (const { device, account: linked } of links.filter((l) => l.device !== deviceId && !kept.has(l.device))) {
    await store.delete(`devicelink/${device}`);
    if (linked) await store.delete(`accountdevices/${linked}/${device}`);
    summary.links += 1;
  }
  let leftLogins = null;
  if (includeAccount && account) {
    for (const key of await listAll(store, `accountdevices/${account}/`)) if (!keepRecord(key.slice(`accountdevices/${account}/`.length))) await store.delete(key);
    const { merged, aliasKeys, aliases } = await mergedAccounts(store, account, self ? self.logins : []);
    // Their chosen name and the names on their beta invites, while the aliases still say which logins were theirs.
    const leaving = Boolean(self) && !holdOwn;
    summary.invites = await eraseBetaNames(store, merged, { release: leaving });
    if (leaving) {
      for (const login of merged) {
        await store.delete(`beta-user/${login}`);
        // Again now the grant is gone: a save that was still allowed a moment ago must not outlive the account.
        await store.delete(testerNameKey(login));
        for (const key of await listAll(store, `accountdevices/${login}/`)) await store.delete(key);
      }
      leftLogins = [...merged];
    }
    if (!holdOwn) {
      for (const [i, key] of aliasKeys.entries()) if (aliases[i] && merged.has(aliases[i].to)) await store.delete(key);
      // The records of which logins were merged into the account (or into any login merged into it) go with it.
      for (const into of merged) for (const key of await listAll(store, `accountmerged/${into}/`)) await store.delete(key);
    }
  }
  for (const { device, account: linked } of own) {
    if (linked) await store.delete(`accountdevices/${linked}/${device}`);
    await store.delete(`devicelink/${device}`);
    summary.links += 1;
  }
  // Last, so that a request that fails on the way here is never answered "done" when it is sent again.
  if (leftLogins && afterRemoved) {
    await afterRemoved(leftLogins, hashes, subs);
    for (const login of leftLogins) await store.delete(`account-leaving/${login}`).catch(() => {});
  }
  return summary;
}

module.exports = { deleteCommunityData, deleteAccountData, redactIssue, REDACTED_BODY };
