// The beta testers' leaderboard (GET /api/community/leaderboard): signed-in members only, current members only,
// invite greetings or a Walker code for names, and nothing that identifies an account or device.
"use strict";

process.env.BRANCH = "beta-leaderboard-test";
delete process.env.CONTEXT;
delete process.env.NETLIFY;
delete process.env.AWS_LAMBDA_FUNCTION_NAME;
process.env.AUTH0_DOMAIN = "tenant.example.auth0.test";
process.env.AUTH0_CLIENT_ID = "id";
process.env.AUTH0_CLIENT_SECRET = "s";
process.env.AUTH_SECRET = "k".repeat(40);

const test = require("node:test");
const holdClockMidHour = require("./helpers/hold-clock");
const assert = require("node:assert/strict");
const auth = require("../netlify/functions/lib/auth-session");
const { accountKey, mergeAccounts } = require("../netlify/functions/lib/community-account");
const { deleteCommunityData } = require("../netlify/functions/lib/community-delete");
const nameApi = require("../netlify/functions/community-name");
const { rebuildComputed } = require("../netlify/functions/lib/community-computed");
const { revokeCode } = require("../netlify/functions/lib/beta-access");
const { writeTombstones } = require("../netlify/functions/lib/community-coins");
const { dailyKeyHash } = require("../netlify/functions/lib/report-rate-limit");
const board = require("../netlify/functions/community-leaderboard");
const deleteAccount = require("../netlify/functions/auth-delete-account");

function memoryStore() {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async getStrict(key) { return this.get(key); },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

const deviceOf = (who) => `${who}-device_padpadpadpadpadpadpadpad`;
let seq = 0;

// A person with `checks` counted tree checks (two coins each: the check and the first check). `member` gives
// them a redeemed invite.
async function person(store, who, { checks = 1, member = true, linked = true, invite = {} } = {}) {
  const account = accountKey(`auth0|${who}`);
  const device = deviceOf(who);
  if (linked) await store.put(`devicelink/${device}`, { account });
  for (let i = 0; i < checks; i += 1) {
    seq += 1;
    await store.put(`reports/${seq}`, { id: `report-${String(seq).padStart(6, "0")}`, deviceId: device, kind: "tree", target: `tree:${seq}`, status: "VERIFIED", targetLat: 51.64, targetLon: 0.01, lat: 51.64, lon: 0.01, ts: 1000 + seq });
  }
  if (member) {
    const code = `a${who.slice(0, 4).padEnd(4, "x")}`.replace(/[^a-hj-km-np-z2-9]/g, "a");
    await store.put(`beta-code/${code}`, { note: `NOTE about ${who}`, createdAt: 1, ...invite });
    await store.put(`beta-claim/${code}`, { account, at: 2 });
    await store.put(`beta-user/${account}`, { code, at: 2 });
  }
  return { account, device, code: member ? (await store.get(`beta-user/${account}`)).code : null };
}

const cookieFor = (who) => `ff_session=${encodeURIComponent(auth.sign({ sub: `auth0|${who}`, name: `SIGNIN ${who}`, email: `${who}@example.test`, exp: Date.now() + 60000 }, process.env.AUTH_SECRET))}`;

async function ask(store, who, method = "GET") {
  board.setStore(store);
  try {
    const response = await board.handler({ httpMethod: method, headers: who ? { cookie: cookieFor(who) } : {} });
    return { status: response.statusCode, headers: response.headers, body: JSON.parse(response.body), text: response.body };
  } finally { board.setStore(null); }
}

test("only a signed-in beta member can read the board, and it is never cached", async () => {
  const store = memoryStore();
  await person(store, "ann");
  await person(store, "outsider", { member: false });
  await rebuildComputed(store);
  for (const [who, status] of [[null, 401], ["outsider", 403], ["ann", 200]]) {
    const answer = await ask(store, who);
    assert.equal(answer.status, status, String(who));
    assert.equal(answer.headers["Cache-Control"], "no-store");
    assert.equal("rows" in answer.body, status === 200);
  }
  assert.equal((await ask(store, "ann", "POST")).status, 405);
});

test("a revoked tester is refused and drops off everyone else's board at once, before any rebuild", async () => {
  const store = memoryStore();
  await person(store, "ann");
  const bob = await person(store, "bob", { checks: 3, invite: { greeting: "Bob" } });
  await rebuildComputed(store);
  assert.equal((await ask(store, "ann")).body.total, 2);
  assert.equal((await revokeCode(store, bob.code)).ok, true);
  assert.equal((await ask(store, "bob")).status, 403);
  const after = (await ask(store, "ann")).body;
  assert.equal(after.total, 1);
  assert.ok(!JSON.stringify(after).includes("Bob"));
});

test("a revoke whose clean-up never ran still takes the tester off the board", async () => {
  const store = memoryStore();
  await person(store, "ann");
  const bob = await person(store, "bob");
  await rebuildComputed(store);
  // The revoke record alone: the grant is left behind, as after a failure part-way through revoking.
  await store.put(`beta-revoked/${bob.code}`, { at: 5 });
  assert.equal((await ask(store, "bob")).status, 403);
  assert.equal((await ask(store, "ann")).body.total, 1);
});

test("a deleted device stops counting before the board is rebuilt", async () => {
  const store = memoryStore();
  await person(store, "ann");
  const bob = await person(store, "bob");
  await rebuildComputed(store);
  await writeTombstones(store, [bob.device]);
  assert.equal((await ask(store, "ann")).body.total, 1);
});

test("people who are not beta members, or have no coins, are never listed", async () => {
  const store = memoryStore();
  await person(store, "ann", { checks: 0 });
  await person(store, "outsider", { member: false, checks: 5 });
  await person(store, "anonymous", { member: false, linked: false, checks: 5 });
  await rebuildComputed(store);
  assert.deepEqual((await ask(store, "ann")).body.rows, []);
});

test("a tester is named by their invite greeting or a Walker code, never the note, sign-in name, email or an id", async () => {
  const store = memoryStore();
  const people = [
    await person(store, "ann", { checks: 4, invite: { greeting: "Ann" } }),
    await person(store, "bob", { checks: 3 }),
    await person(store, "cat", { checks: 2, invite: { greeting: "cat@example.test" } }),
    await person(store, "dee", { checks: 1, invite: { greeting: "Dee", erasedAt: 5 } }),
  ];
  await rebuildComputed(store);
  const answer = await ask(store, "bob");
  assert.equal(answer.body.rows[0].name, "Ann");
  for (const row of answer.body.rows.slice(1)) assert.match(row.name, /^Walker [0-9a-f]{8}$/);
  assert.deepEqual(answer.body.rows.map((r) => r.you), [false, true, false, false]);
  assert.deepEqual(Object.keys(answer.body.rows[0]).sort(), ["coins", "name", "rank", "rankName", "you"]);
  for (const secret of ["NOTE", "SIGNIN", "@", "example", "padpad", "Dee", ...people.flatMap((p) => [p.account, p.device, p.code])]) {
    assert.ok(!answer.text.includes(secret), secret);
  }
});

test("devices on one account are one row, and a merged account is counted with the one it joined", async () => {
  const store = memoryStore();
  const ann = await person(store, "ann", { checks: 1 });
  const old = await person(store, "older", { checks: 2, member: false });
  await rebuildComputed(store);
  await store.put(`accountalias/${old.account}`, { to: ann.account });
  const { rows } = (await ask(store, "ann")).body;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].coins, 6);
});

test("the top twenty are listed, with the reader's own row added when they are further down", async () => {
  const store = memoryStore();
  for (let i = 0; i < 23; i += 1) await person(store, `p${i}`, { member: false, checks: 30 - i });
  // Members need distinct invite codes.
  for (let i = 0; i < 23; i += 1) {
    const account = accountKey(`auth0|p${i}`);
    const code = `zz${"abcdefghjkmnpqrstuvwxyz"[i]}zz`;
    await store.put(`beta-code/${code}`, { note: "n", createdAt: 1 });
    await store.put(`beta-claim/${code}`, { account, at: 2 });
    await store.put(`beta-user/${account}`, { code, at: 2 });
  }
  await rebuildComputed(store);
  const { total, rows } = (await ask(store, "p22")).body;
  assert.equal(total, 23);
  assert.deepEqual(rows.map((r) => r.rank), [...Array.from({ length: 20 }, (_, i) => i + 1), 23]);
  assert.equal(rows[20].you, true);
  assert.equal((await ask(store, "p0")).body.rows.length, 20);
});

test("a store that cannot be read answers an error with no board", async () => {
  const store = memoryStore();
  await person(store, "ann");
  await rebuildComputed(store);
  for (const broken of ["beta-user/", "member-leaderboard", "beta-code/", "beta-revoked/", "beta-name/"]) {
    const failing = { ...store, async getStrict(key) { if (key.startsWith(broken)) throw new Error("unavailable"); return store.get(key); } };
    const answer = await ask(failing, "ann");
    assert.equal(answer.status, 503, broken);
    assert.ok(!("rows" in answer.body), broken);
  }
});

// --- A tester's own name (GET and POST /api/community/name) --------------------------------------------------------

async function call(store, who, { method = "GET", body, raw } = {}) {
  nameApi.setStore(store);
  try {
    const response = await nameApi.handler({ httpMethod: method, headers: who ? { cookie: cookieFor(who) } : {}, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.statusCode, headers: response.headers, body: JSON.parse(response.body), text: response.body };
  } finally { nameApi.setStore(null); }
}
const save = (store, who, name) => call(store, who, { method: "POST", body: { name } });
const namesOnBoard = async (store, who) => (await ask(store, who)).body.rows.map((row) => row.name);
const stored = (store) => [...store.data.keys()].filter((key) => key.startsWith("beta-name/"));

test("only a signed-in beta member can read or set a name, and no answer is cached", async () => {
  const store = memoryStore();
  await person(store, "ann");
  await person(store, "outsider", { member: false });
  const bob = await person(store, "bob");
  await revokeCode(store, bob.code);
  for (const [who, status] of [[null, 401], ["outsider", 403], ["bob", 403], ["ann", 200]]) {
    for (const method of ["GET", "POST"]) {
      const answer = await call(store, who, { method, body: method === "POST" ? { name: "Robin" } : undefined });
      assert.equal(answer.status, status, `${method} ${who}`);
      assert.equal(answer.headers["Cache-Control"], "no-store");
    }
  }
  assert.deepEqual(stored(store), [`beta-name/${accountKey("auth0|ann")}`]);
  assert.equal((await call(store, "ann", { method: "DELETE" })).status, 405);
});

test("a chosen name replaces the invite greeting on the board at once, and clearing it brings the default back", async () => {
  const store = memoryStore();
  await person(store, "ann", { invite: { greeting: "Ann" } });
  const bob = await person(store, "bob");
  await rebuildComputed(store);
  const walker = (await call(store, "bob")).body.shown;
  assert.match(walker, /^Walker [0-9a-f]{8}$/);
  assert.deepEqual((await call(store, "ann")).body, { name: "", shown: "Ann", fallback: "Ann" });

  assert.deepEqual((await save(store, "ann", "  Annie   O’Neil ")).body, { name: "Annie O’Neil", shown: "Annie O’Neil", fallback: "Ann" });
  assert.deepEqual((await save(store, "bob", "Bobby")).body, { name: "Bobby", shown: "Bobby", fallback: walker });
  assert.deepEqual((await namesOnBoard(store, "ann")).sort(), ["Annie O’Neil", "Bobby"]);
  assert.equal((await call(store, "ann")).body.name, "Annie O’Neil");

  assert.deepEqual((await save(store, "ann", "  ")).body, { name: "", shown: "Ann", fallback: "Ann" });
  await save(store, "bob", "");
  assert.deepEqual((await namesOnBoard(store, "ann")).sort(), ["Ann", walker].sort());
  assert.deepEqual(stored(store), []);
  assert.ok(bob.account);
});

test("a name that is not a plain name is refused and the saved one is left as it was", async () => {
  const store = memoryStore();
  await person(store, "ann");
  await save(store, "ann", "Robin");
  for (const bad of ["ann@example.test", "www.example.com", "x".repeat(31), "R2D2", "\u3164", "Ro\u200bbin", "...", "<b>"]) {
    const answer = await save(store, "ann", bad);
    assert.equal(answer.status, 400, JSON.stringify(bad));
    assert.equal(answer.body.field, "name");
  }
  for (const raw of ["not json", "{}", "null", JSON.stringify({ name: null }), JSON.stringify({ name: 5 })]) {
    assert.equal((await call(store, "ann", { method: "POST", raw })).status, 400, raw);
  }
  assert.equal((await call(store, "ann")).body.name, "Robin");
  assert.equal((await save(store, "ann", "x".repeat(30))).status, 200);
});

test("a name is only ever the caller's own, whatever the request says", async () => {
  const store = memoryStore();
  const ann = await person(store, "ann");
  const bob = await person(store, "bob");
  const answer = await call(store, "bob", { method: "POST", body: { name: "Mallory", account: ann.account, sub: "auth0|ann" } });
  assert.equal(answer.status, 200);
  assert.deepEqual(stored(store), [`beta-name/${bob.account}`]);
  assert.equal((await call(store, "ann")).body.name, "");
  assert.ok(!answer.text.includes(bob.account));
});

test("the name follows a merged account, and the surviving account's own name wins", async () => {
  const store = memoryStore();
  const ann = await person(store, "ann");
  const old = await person(store, "older", { member: false });
  await store.put(`beta-name/${old.account}`, { name: "Old Name" });
  await mergeAccounts(store, old.account, ann.account);
  assert.deepEqual(stored(store), [`beta-name/${ann.account}`]);
  // The merged-away sign-in reads and writes the surviving account's name.
  assert.equal((await call(store, "older")).body.name, "Old Name");
  await save(store, "older", "New Name");
  assert.equal((await call(store, "ann")).body.name, "New Name");

  const third = await person(store, "third", { member: false });
  await store.put(`beta-name/${third.account}`, { name: "Third" });
  await mergeAccounts(store, third.account, ann.account);
  assert.deepEqual(stored(store), [`beta-name/${ann.account}`]);
  assert.equal((await call(store, "ann")).body.name, "New Name");
});

test("deleting account data removes the chosen name", async () => {
  const store = memoryStore();
  const ann = await person(store, "ann");
  await person(store, "bob");
  await save(store, "ann", "Robin");
  await save(store, "bob", "Bobby");
  await deleteCommunityData(store, { deviceId: ann.device, includeAccount: true });
  assert.deepEqual(stored(store), [`beta-name/${accountKey("auth0|bob")}`]);
  assert.ok(![...store.data.keys()].some((key) => key.startsWith("accounts/beta-name-") && key.includes(dailyKeyHash(ann.account))));
});

test("deleting your own account in the app takes your chosen name and your row off the board at once", async () => {
  const store = memoryStore();
  store.putIfNew = async function (key, value) { if (this.data.has(key)) return false; await this.put(key, value); return true; };
  await person(store, "ann");
  const bob = await person(store, "bob");
  const old = accountKey("auth0|bob-old");
  await mergeAccounts(store, old, bob.account);
  await save(store, "bob", "Bobby");
  // Left under the merged-away login by a merge that stopped part-way, with that login's name changes counted.
  await store.put(`beta-name/${old}`, { name: "Robert", at: 1 });
  await store.put(`accounts/beta-name-${dailyKeyHash(old)}-1-0-2026-12-25`, { at: 1 });
  await rebuildComputed(store);
  assert.deepEqual((await namesOnBoard(store, "ann")).includes("Bobby"), true);

  deleteAccount.setStore(store);
  let response;
  try {
    response = await deleteAccount.handler({ httpMethod: "POST", headers: { host: "example.test", "content-type": "application/json", cookie: cookieFor("bob") }, body: JSON.stringify({ confirm: "delete" }) });
  } finally { deleteAccount.setStore(null); }
  assert.equal(JSON.parse(response.body).deleted, true);

  const board = await ask(store, "ann");
  assert.equal(board.body.total, 1);
  assert.ok(!board.text.includes("Bobby"));
  assert.deepEqual(stored(store), []);
  assert.deepEqual([...store.data.keys()].filter((key) => key.includes("beta-name-")), []);
  // The sign-in that was deleted reads neither.
  assert.equal((await ask(store, "bob")).status, 401);
  assert.equal((await call(store, "bob")).status, 401);
  assert.equal((await save(store, "bob", "Bobby")).status, 401);
  assert.deepEqual(stored(store), []);
});

test("a revoked tester's chosen name is never shown", async () => {
  const store = memoryStore();
  await person(store, "ann");
  const bob = await person(store, "bob");
  await save(store, "bob", "Bobby");
  await rebuildComputed(store);
  await revokeCode(store, bob.code);
  assert.ok(!(await ask(store, "ann")).text.includes("Bobby"));
});

test("name changes are limited to twenty an hour, and a store failure saves nothing", async (t) => {
  holdClockMidHour(t);
  const store = memoryStore();
  await person(store, "ann");
  for (let i = 0; i < 20; i += 1) assert.equal((await save(store, "ann", "Robin")).status, 200, String(i));
  const limited = await save(store, "ann", "Wren");
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers["Retry-After"]) > 0);
  assert.equal((await call(store, "ann")).body.name, "Robin");
  const failing = { ...store, async getStrict() { throw new Error("unavailable"); } };
  assert.equal((await save(failing, "ann", "Wren")).status, 503);
});
