"use strict";

// The TestFlight upload revokes the development certificate its own run made, and nothing else.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { keychainDevelopmentSerials, apiToken, revokeBySerial, main } = require("../native/scripts/revoke-run-certificate.js");

const ROOT = path.join(__dirname, "..");
const API = "https://api.appstoreconnect.apple.com/v1/certificates";

// A throwaway self-signed certificate with a chosen serial number.
function certificate(serial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "efi-cert-"));
  try {
    return execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
      "-keyout", path.join(dir, "key.pem"), "-subj", "/CN=test", "-days", "1", "-set_serial", `0x${serial}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A keychain listing: certificates with `key: true` have a private key, so are identities.
function fakeSecurity(entries) {
  const hash = (i) => String(i + 1).repeat(40).slice(0, 40);
  return (args) => args[0] === "find-identity"
    ? entries.map((e, i) => (e.key ? `  ${i + 1}) ${hash(i)} "${e.name}" (CSSMERR_TP_NOT_TRUSTED)\n` : "")).join("")
    : entries.map((e, i) => `SHA-256 hash: ${"A".repeat(64)}\nSHA-1 hash: ${hash(i)}\n${certificate(e.serial)}`).join("");
}

function fakeFetch(certificates, { status = {} } = {}) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push(`${options.method} ${url}`);
    const code = status[options.method] || 200;
    // Ignores the filter on purpose: the script must check what comes back.
    return { ok: code < 300, status: code, json: async () => ({ data: certificates }) };
  };
  return { fetch, requests };
}

const cert = (id, serialNumber, certificateType) => ({ id, type: "certificates", attributes: { serialNumber, certificateType } });

test("only development identities with a private key in the keychain are read", () => {
  const serials = keychainDevelopmentSerials(fakeSecurity([
    { name: "Apple Development: Created via API (X)", serial: "1A2B", key: true },
    { name: "Apple Distribution: Someone (X)", serial: "3C4D", key: true },
    { name: "Apple Development: No Key (X)", serial: "5E6F", key: false },
  ]));
  assert.deepEqual(serials, ["1A2B"]);
});

test("only the run's development certificate is revoked; distribution and other serials are left alone", async () => {
  const { fetch, requests } = fakeFetch([
    cert("mine", "1A2B", "DEVELOPMENT"),
    cert("someone-elses", "9999", "DEVELOPMENT"),
    cert("dist", "3C4D", "DISTRIBUTION"),
    cert("ios-dist", "7777", "IOS_DISTRIBUTION"),
  ]);
  await revokeBySerial(["01A2B", "3C4D", "7777"], { token: "t", fetch, log: () => {} });
  assert.deepEqual(requests, [
    `GET ${API}?filter[serialNumber]=01A2B,1A2B`,
    `DELETE ${API}/mine`,
    `GET ${API}?filter[serialNumber]=3C4D`,
    `GET ${API}?filter[serialNumber]=7777`,
  ]);
});

test("a refused request warns without failing or printing the token", async () => {
  for (const method of ["GET", "DELETE"]) {
    const lines = [];
    const { fetch } = fakeFetch([cert("mine", "1A2B", "IOS_DEVELOPMENT")], { status: { [method]: 403 } });
    await revokeBySerial(["1A2B"], { token: "secret-token", fetch, log: (line) => lines.push(line) });
    assert.match(lines.join("\n"), /::warning::.*403/);
    assert.ok(!lines.join("\n").includes("secret-token"));
  }
});

test("nothing is read or requested off a GitHub-hosted runner, so a developer's own certificate is safe", async () => {
  const { fetch, requests } = fakeFetch([]);
  let asked = false;
  await main({ env: {}, run: () => { asked = true; return ""; }, fetch, log: () => {} });
  assert.equal(asked, false);
  assert.deepEqual(requests, []);
});

test("a run revokes its certificate with a token signed by the API key, and a missing key only warns", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "efi-home-"));
  try {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const env = { RUNNER_ENVIRONMENT: "github-hosted", HOME: home, KEY_ID: "KID", ISSUER_ID: "issuer" };
    const run = fakeSecurity([{ name: "Apple Development: Created via API (X)", serial: "1A2B", key: true }]);
    const { fetch, requests } = fakeFetch([cert("mine", "1A2B", "DEVELOPMENT")]);
    const lines = [];
    await main({ env, run, fetch, log: (line) => lines.push(line) });
    assert.deepEqual(requests, []);
    assert.match(lines.join("\n"), /::warning::/);

    fs.mkdirSync(path.join(home, ".appstoreconnect", "private_keys"), { recursive: true });
    fs.writeFileSync(path.join(home, ".appstoreconnect", "private_keys", "AuthKey_KID.p8"), privateKey.export({ type: "pkcs8", format: "pem" }));
    await main({ env, run, fetch, log: () => {} });
    assert.equal(requests.at(-1), `DELETE ${API}/mine`);

    const [header, payload, signature] = apiToken({ keyId: "KID", issuerId: "issuer", privateKey, now: 1000000 }).split(".");
    assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "ES256", kid: "KID", typ: "JWT" });
    assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url")), { iss: "issuer", iat: 1000, exp: 1600, aud: "appstoreconnect-v1" });
    assert.ok(crypto.verify("sha256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("the TestFlight upload revokes the certificate even after a failure, before removing the API key", () => {
  const yaml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "testflight.yml"), "utf8");
  const steps = yaml.split(/^      - /m);
  const at = (name) => steps.findIndex((s) => s.startsWith(`name: ${name}`));
  const step = steps[at("Revoke this run's development certificate")];
  assert.match(step, /if: always\(\)/);
  assert.match(step, /continue-on-error: true/);
  assert.match(step, /run: node native\/scripts\/revoke-run-certificate\.js/);
  assert.ok(at("Archive") < at("Revoke this run's development certificate"));
  assert.ok(at("Revoke this run's development certificate") < at("Remove the API key"));
});
