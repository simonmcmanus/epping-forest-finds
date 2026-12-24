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
// used is removed too; the invite stays used and access is unchanged.
//
// What is only *reported*: the public GitHub issues filed from the person's place changes and feedback. They
// hold no device id (only an opaque reporter reference, which is deleted above), but their text is the
// person's. `github` (an editor) redacts and closes them; without one the issue numbers come back as `pending`
// for a person to handle by hand.
const { rebuildComputed, scoreShard } = require("./community-computed");
const { mapLimit } = require("./map-limit");
const { isDeviceId } = require("./device-id");
const { dailyKeyHash } = require("./report-rate-limit");
const { PAID_COINS_KEY, writeTombstones } = require("./community-coins");
const { updateKey } = require("./community-store");
const { eraseBetaNames } = require("./beta-access");

const READ_CONCURRENCY = 25;

const REDACTED_BODY = "_The reporter asked for this report to be removed._";

// A storage failure must stop a deletion, never read as "nothing there": the caller would report `deleted: true`
// with records left behind. So listing errors propagate (the endpoint answers 503 and the request is retried).
// Every read that decides what is deleted goes through `strict`, which throws on a storage error (the Blobs
// wrapper's plain `get` turns one into "not found"). A store without `getStrict` (a test double) is used as is.
const listAll = (store, prefix) => store.list(prefix);
const strict = (store, key) => (store.getStrict ? store.getStrict(key) : store.get(key));

// `photos` (optional) removes the tag photo a tree report kept: { delete(photoId) }. A failure throws, so the
// report is kept and the request can be sent again, the same as any other storage failure here.
async function deleteCommunityData(store, { deviceId, includeAccount = false, github = null, redactIssues = false, photos = null, fetchJson = null } = {}) {
  if (!isDeviceId(deviceId)) throw new Error("a device id is required");
  const summary = { complete: true, retained: [], devices: 0, reports: 0, links: 0, refs: 0, rewards: 0, coins: 0, counters: 0, invites: 0, issues: { redacted: [], pending: [], failed: [] } };

  // 1. Which devices: the one asked about, and (if asked) every device on its account.
  const devices = new Set([deviceId]);
  const owner = await strict(store, `devicelink/${deviceId}`);
  const account = owner && owner.account ? owner.account : null;
  if (includeAccount && account) {
    const prefix = `accountdevices/${account}/`;
    for (const key of await listAll(store, prefix)) devices.add(key.slice(prefix.length));
  }
  summary.devices = devices.size;

  // 2. The issues to deal with, read from the per-device indexes before they are deleted.
  const issues = new Set();
  for (const device of devices) {
    // The uncapped per-issue records, plus the older capped log for issues filed before those existed.
    for (const key of await listAll(store, `issues/${device}/`)) { const n = /(\d+)$/.exec(key); if (n) issues.add(Number(n[1])); }
    for (const entry of (await strict(store, `mine/${device}`)) || []) if (entry && entry.issue) issues.add(Number(entry.issue));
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

  // 4. Per-device counters. The issue indexes (`mine/`, `issues/`) are NOT deleted here: they are the only record of
  // which public issues to redact, so they go after step 7 and a retry after any failure still reaches every issue.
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
    const hash = dailyKeyHash(account);
    for (const prefix of [`accounts/${hash}-`, `accounts/beta-try-${hash}-`]) {
      for (const key of await listAll(store, prefix)) { await store.delete(key); summary.counters += 1; }
    }
  }

  // 5. Reporter references (they credit rewards to a device) and reward records.
  const refKeys = await listAll(store, "refs/");
  const refs = await mapLimit(refKeys, READ_CONCURRENCY, (key) => strict(store, key));
  for (const [i, key] of refKeys.entries()) {
    if (refs[i] && devices.has(refs[i].deviceId)) { await store.delete(key); summary.refs += 1; }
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

  // 7. Public issues.
  for (const number of [...issues].filter(Number.isInteger)) {
    if (!github || !redactIssues) { summary.issues.pending.push(number); continue; }
    try {
      await github(number, { body: REDACTED_BODY, title: `Removed report #${number}`, state: "closed", state_reason: "not_planned" });
      summary.issues.redacted.push(number);
    } catch {
      summary.issues.failed.push(number);
    }
  }

  // 8. The snapshot, so the overlay and scores stop including it.
  await rebuildComputed(store, { strict: true, fetchJson });

  // 8b. The issue indexes, now that every issue has been redacted or handed back and the snapshot is rebuilt: they are
  // the only record of which issues to deal with, so a failure above (the rebuild included) leaves them for the retry.
  // A device whose issue edit failed keeps its index, and with it its ownership records (step 9), so sending the
  // request again from any device on the account reaches it.
  const unresolved = new Set(summary.issues.failed);
  const kept = new Set();
  for (const device of devices) {
    const keys = await listAll(store, `issues/${device}/`);
    const mine = (await strict(store, `mine/${device}`)) || [];
    const holdsFailed = unresolved.size && (keys.some((k) => unresolved.has(Number((/(\d+)$/.exec(k) || [])[1]))) || mine.some((e) => e && unresolved.has(Number(e.issue))));
    if (holdsFailed) { kept.add(device); continue; }
    await store.delete(`mine/${device}`);
    for (const key of keys) await store.delete(key);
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
  const holdOwn = kept.size > 0;
  const keepRecord = (device) => holdOwn && (kept.has(device) || device === deviceId);
  const own = links.filter((l) => l.device === deviceId && !holdOwn);
  for (const { device, account: linked } of links.filter((l) => l.device !== deviceId && !kept.has(l.device))) {
    await store.delete(`devicelink/${device}`);
    if (linked) await store.delete(`accountdevices/${linked}/${device}`);
    summary.links += 1;
  }
  if (includeAccount && account) {
    for (const key of await listAll(store, `accountdevices/${account}/`)) if (!keepRecord(key.slice(`accountdevices/${account}/`.length))) await store.delete(key);
    const aliasKeys = await listAll(store, "accountalias/");
    const aliases = await mapLimit(aliasKeys, READ_CONCURRENCY, (key) => strict(store, key));
    const merged = new Set([account]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [i, key] of aliasKeys.entries()) {
        const from = key.slice("accountalias/".length);
        if (aliases[i] && merged.has(aliases[i].to) && !merged.has(from)) { merged.add(from); grew = true; }
      }
    }
    // The names on their beta invites, while the aliases still say which logins were theirs.
    summary.invites = await eraseBetaNames(store, merged);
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
  return summary;
}

module.exports = { deleteCommunityData, REDACTED_BODY };
