#!/usr/bin/env node
"use strict";
// Revokes the Apple development certificate(s) this CI run created. See spec/spec-native.md "TestFlight signing".
//
// Xcode automatic signing makes a new development certificate on each fresh runner; its private key is lost with
// the runner, and a later run that looks like the same machine to Apple then cannot archive. Only certificates
// whose private key is in this runner's keychain are revoked, and only development ones. Every failure warns and
// exits 0. It never prints the API key or the token.
//
// Usage (GitHub-hosted runner only): KEY_ID=... ISSUER_ID=... node native/scripts/revoke-run-certificate.js

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const API = "https://api.appstoreconnect.apple.com/v1/certificates";
const DEVELOPMENT_TYPES = new Set(["DEVELOPMENT", "IOS_DEVELOPMENT", "MAC_APP_DEVELOPMENT"]);
const DEVELOPMENT_NAME = /^(Apple Development|iPhone Developer|Mac Developer):/;

const normaliseSerial = (serial) => String(serial || "").toUpperCase().replace(/^0+/, "");

const security = (args) => execFileSync("security", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });

// Serial numbers of the development certificates that have a private key in the keychain (an "identity").
function keychainDevelopmentSerials(run = security) {
  const identities = new Set();
  for (const [, hash, name] of run(["find-identity", "-p", "codesigning"]).matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]*)"/gm)) {
    if (DEVELOPMENT_NAME.test(name)) identities.add(hash);
  }
  if (!identities.size) return [];
  const serials = new Set();
  const listing = run(["find-certificate", "-a", "-Z", "-p"]);
  let hash = null;
  for (const [, sha1, pem] of listing.matchAll(/SHA-1 hash: ([0-9A-F]{40})|(-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----)/g)) {
    if (sha1) hash = sha1;
    else if (identities.has(hash)) serials.add(new crypto.X509Certificate(pem).serialNumber.toUpperCase());
  }
  return [...serials];
}

// App Store Connect API token: ES256 JWT, at most 20 minutes long.
function apiToken({ keyId, issuerId, privateKey, now = Date.now() }) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const issued = Math.floor(now / 1000);
  const body = `${encode({ alg: "ES256", kid: keyId, typ: "JWT" })}.${encode({ iss: issuerId, iat: issued, exp: issued + 600, aud: "appstoreconnect-v1" })}`;
  const signature = crypto.sign("sha256", Buffer.from(body), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${body}.${signature.toString("base64url")}`;
}

async function revokeBySerial(serials, { token, fetch = globalThis.fetch, log = console.log }) {
  const request = async (url, method) => {
    const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`${method} returned HTTP ${response.status}`);
    return response;
  };
  for (const serial of serials) {
    try {
      const wanted = normaliseSerial(serial);
      // Apple may or may not keep a leading zero, so ask for both spellings.
      const spellings = [...new Set([serial, wanted])].join(",");
      const { data } = await (await request(`${API}?filter[serialNumber]=${spellings}`, "GET")).json();
      const matches = data.filter((c) => normaliseSerial(c.attributes.serialNumber) === wanted);
      if (!matches.length) log(`::warning::No certificate with serial ${serial} found in App Store Connect.`);
      for (const { id, attributes } of matches) {
        if (!DEVELOPMENT_TYPES.has(attributes.certificateType)) {
          log(`Leaving certificate ${serial} alone: its type is ${attributes.certificateType}.`);
          continue;
        }
        await request(`${API}/${encodeURIComponent(id)}`, "DELETE");
        log(`Revoked the development certificate ${serial} made by this run.`);
      }
    } catch (error) {
      log(`::warning::Could not revoke the development certificate ${serial}: ${error.message}. Revoke it in the Apple Developer portal if a later run cannot sign.`);
    }
  }
}

async function main({ env = process.env, run = security, fetch = globalThis.fetch, log = console.log } = {}) {
  try {
    // On anyone's own Mac, or a self-hosted runner, the keychain holds certificates this run did not make.
    if (env.RUNNER_ENVIRONMENT !== "github-hosted") {
      log("::warning::Not a GitHub-hosted runner: no certificate is revoked.");
      return;
    }
    const serials = keychainDevelopmentSerials(run);
    if (!serials.length) {
      log("No development certificate with a private key in the keychain: nothing to revoke.");
      return;
    }
    const privateKey = fs.readFileSync(path.join(env.HOME, ".appstoreconnect", "private_keys", `AuthKey_${env.KEY_ID}.p8`), "utf8");
    await revokeBySerial(serials, { token: apiToken({ keyId: env.KEY_ID, issuerId: env.ISSUER_ID, privateKey }), fetch, log });
  } catch (error) {
    // Only the error's code or name: a message could quote key material.
    log(`::warning::Could not revoke this run's development certificate (${error.code || error.name}).`);
  }
}

module.exports = { keychainDevelopmentSerials, apiToken, revokeBySerial, main };

if (require.main === module) main();
