# Deleting someone's Community data

The privacy page (`/terms.html`, section 13) says a person can ask us to delete their Community reports, score and account link. This is the procedure. The code is `netlify/functions/community-delete.js` and `lib/community-delete.js`; it is covered by unit tests.

## In-app deletion
A signed-in person can delete their own account in Settings → Your account → Delete account, with no action from us, or in the iOS App Clip with its Account button (`netlify/functions/auth-delete-account.js`; behaviour in `spec/spec-community.md`, "Data deletion"). It covers everything section 3 lists, plus beta membership. The rest of this page is for requests by email. Two things can still need a person:
- **Auth0:** with the management key set (below), the live site deletes the login records itself. Delete a record by hand in the Auth0 dashboard if they ask and it is still there (no key yet, or a sign-in merged before its identifier was kept).
- **Function log line `[account-delete] Auth0 logins to check by hand: <n>`:** that many merged sign-ins had no stored identifier, so their Auth0 records remain. The line names nobody; find them only if the person asks.
- **Function log lines `[account-delete] check by hand`:** issue numbers that could not be tied to them, or that linked a photo with no stored id. Handle them as in section 4. Netlify keeps function logs only briefly.

Unhashed sign-in identifiers: a merge record (`accountmerged/`) has no expiry and goes when the account is deleted. A deletion that did not finish can leave `account-leaving/` with the identifiers of the login that asked and any merged ones, merged or not; the daily prune removes it about 31 days after the last attempt.

On the live site it needs `GITHUB_TOKEN`: without it, anyone who has filed a place change or feedback is told the deletion could not finish.

### Setting up Auth0 removal (once)
App Store guideline 5.1.1(v) expects Delete account to remove the login too.
1. Auth0 Dashboard > Applications > Applications > Create Application > **Machine to Machine**.
2. Select the **Auth0 Management API**, choose the permission `delete:users` only, then **Authorize**.
3. In Netlify, add `AUTH0_MGMT_CLIENT_ID` and `AUTH0_MGMT_CLIENT_SECRET` (the new application's Client ID and Client Secret), scoped to **Production** only, then redeploy. If `AUTH0_DOMAIN` is a custom domain, also set `AUTH0_MGMT_DOMAIN` to the tenant domain (`<tenant>.<region>.auth0.com`).
4. Check it with a throwaway sign-in: delete the account in the app and confirm the user has gone from Auth0 Dashboard > User Management > Users.

A wrong key or missing permission makes Delete account say it could not finish (the app data is already gone by then); the function log shows `[account-delete] not finished: Auth0 token 401` or `Auth0 delete 403`. Fix the key and the person can try again. Deleting your own community account also deletes the Auth0 user you sign in to `/admin` with, if it is the same one: a new sign-in may get a new subject id, which then has to go in `ADMIN_SUBJECTS`.

## Deleted devices
Both routes leave `deleted-device/<hash of the device id>` for 12 months. Anything sent from a deleted device id is refused (`410`) and the app discards it, then carries on under a new id. So someone deleted by request whose app is still installed starts afresh without doing anything.

## 1. Check who is asking
Email requests come to the address on the privacy page with "Privacy request" in the subject. Ask for the **recovery code** shown on their Community screen (Back up or restore your progress). Possession of the code is the proof, the same trust the app itself uses. If they are signed in and have several devices, one code is enough: use `includeAccount` below.

## 2. Run the deletion
`ADMIN_PASSWORD` is the same one the admin dashboard uses. Use the production site for real requests.

```
curl -X POST https://<site>/api/community/delete \
  -H "Authorization: Bearer $ADMIN_PASSWORD" \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"<recovery code, no dashes>","confirm":"delete","includeAccount":true,"redactIssues":true}'
```

- `confirm` must be `"delete"`: this cannot be undone.
- `includeAccount: true` also removes every other device on the same account and its link records. Leave it out to remove only the one device.
- `redactIssues: true` removes their words from the public GitHub issues their place changes and feedback went to, deciding by the reference (`reporter-ref:`) written in each issue and comment. An issue they filed has its body replaced with "The reporter asked for this report to be removed.", is retitled and closed; other people's comments on it stay. The old title stays visible in the issue's timeline on GitHub ("changed the title"), and the old text in its edit history, so delete those by hand if they hold something that must not remain. Where their report was added as a comment to someone else's issue, only that comment is replaced and the issue is left alone. It is honoured only on the production deploy and needs `GITHUB_TOKEN`; otherwise the issue numbers are returned under `issues.pending`.
- The photos sent to those issues (on the issue or on their comment) are deleted whether or not `redactIssues` is set, by the ids stored when they were filed. A photo id written in an issue's text is never trusted.

The recovery code is shown with dashes in the app; remove them (and lowercase it) before sending.

## 3. What it removes
From the Community store: the reports, the per-device index, the device's link and the account's membership markers, the per-day counters, the reporter references that credit rewards, the reward records, the photos attached to their reports and to their public issues (including one kept because GitHub's answer to a send was lost; such a photo sent with no device id cannot be traced to anyone), and the device's entry in its score shard. With `includeAccount`, it also removes any leaderboard name they chose, and the name from every beta invite the account (or a login merged into it) used: the greeting goes and your private note on the code becomes "Deleted account". The invite stays used and beta access is unchanged; an invite they never used is not found this way, so revoke or ignore it by hand. It then rebuilds the snapshot, so the overlay (the combined results other people see) and the scores no longer include them. The response is a count of each, plus `issues.redacted`, `issues.pending`, `issues.failed` and `issues.photosToCheck`, `complete` (true only when every issue edit succeeded), `retained` (devices whose data is kept because an edit failed) and `deleted` (the same as `complete`).

The deleted device id is kept for up to a day as a marker only, so a running rebuild cannot pay it again; it holds no other data.

One request stops starting new issues after about 15 seconds and lists the rest under `issues.failed`; finished issues are remembered, so sending it again carries on from there.

If an issue edit fails or is left for later, the request is not finished. The retained devices' issue indexes and reporter references (which no longer earn rewards), and the requesting device's and the retained devices' `devicelink` and `accountdevices` markers and the account's `accountalias` and `accountmerged` records are kept until a retry succeeds, so the request can be sent again. The endpoint still returns HTTP 200 when `complete` is false, so read the body.

## 4. What you have to do by hand
- **`complete` is false:** send the same request again with the same recovery code after fixing the cause (for example the `GITHUB_TOKEN`; replacing the token does not lose track of their issues). If `failed` only holds what the request had no time for, just send it again. Until then the listed `retained` devices stay linked and merged logins still resolve. Do not send the section 5 "done" reply until `complete` is true. If an issue edit keeps failing, handle it by hand and then resend.
- **Issues listed under `pending` or `failed`:** open each on GitHub and check it, including its comments. `pending` means nothing carried the person's reference (an older report, or the issue has gone or cannot be read), so nothing was changed: it may not be theirs alone, so edit only their part. If it links a photo of theirs, delete `photos/<id>` (the id is after `?photo=` in the link) from the `report-photos` store in Netlify Blobs. After a retry, an issue already dealt with can be listed here again. They contain no device id, but their text is the person's.
- **Numbers under `issues.photosToCheck`:** the person's text linked a photo with no stored id (an issue filed before ids were stored, or a link someone typed), so nothing was deleted for that link. Note the numbers from every response. Open each issue (its edit history, if it has been redacted), find the `?photo=<id>` link and, only if the photo is theirs, delete `photos/<id>` from the `report-photos` store. Copies already cached by a browser can last up to a day (photos filed before that limit was set were cached for a year).
- **Auth0:** if they signed in, delete their user in the Auth0 dashboard. This endpoint removes our link to it, not Auth0's record, and with it the merge records that name other sign-ins: ask which sign-ins they used.
- **Not covered by this endpoint, handled by hand:** usage tracking data held under their anonymous ID (privacy page section 1, own retention; a manual erasure covers both the `tracking` and `tracking-dev` Blobs stores, including the raw batches copied from one to the other, `raw/<type>/<day>/copy-tracking-dev.json`), beta membership records (`beta-user` and the code's claim; the in-app deletion removes these itself), Google Analytics, and the mailing list (Brevo, section 12). Handle those through their own routes if the request includes them.

## 5. Reply
Tell the person it is done and what was and was not covered. Keep no copy of the recovery code.

## Open policy questions (owner / legal)
The retention wording on the privacy page ("kept until you ask us to delete them") is a commitment, as is the promise to act on a request. Whether to add a retention period, and any response-time promise, are decisions for the owner. The usage-tracking data's 24-month retention (section 5) is a separate, older commitment with no purge job in this repository.
