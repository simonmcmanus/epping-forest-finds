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
const assert = require("node:assert/strict");
const auth = require("../netlify/functions/lib/auth-session");
const { accountKey } = require("../netlify/functions/lib/community-account");
const { rebuildComputed } = require("../netlify/functions/lib/community-computed");
const { revokeCode } = require("../netlify/functions/lib/beta-access");
const { writeTombstones } = require("../netlify/functions/lib/community-coins");
const board = require("../netlify/functions/community-leaderboard");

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
  for (const broken of ["beta-user/", "member-leaderboard", "beta-code/", "beta-revoked/"]) {
    const failing = { ...store, async getStrict(key) { if (key.startsWith(broken)) throw new Error("unavailable"); return store.get(key); } };
    const answer = await ask(failing, "ann");
    assert.equal(answer.status, 503, broken);
    assert.ok(!("rows" in answer.body), broken);
  }
});
