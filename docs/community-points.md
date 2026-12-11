# Community stars: how the game works

Every number below lives in one file: `netlify/functions/lib/community-points.js`. Change it there and the scoring, the reward check and the ranks follow. After editing, update the same numbers in `contribute/index.html` (the public explainer) and run `npm run test:unit`, which checks the Community screen's ranks still match.

## Stars you earn straight away

| Action | Stars | Config key | Notes |
|---|---|---|---|
| Verify a tree you are standing next to | 1 | `verify` | Must be within 10 m (`NEAR_METRES`). |
| Complete the first nearby-tree adventure | 10 | `adventure` | One-time reward for verifying the tree suggested on first location. |
| ...and a different person independently confirms the same tree | +1 | `verifyConfirmed` | Paid to whoever verifies it second or later too: the server pays it to any near verify when a different person's near verify already exists, including trees already confirmed by two or more. The app therefore shows 2 stars for any tree others have verified, and adds both stars to the optimistic score. |
| ...and you are the first person to check a tree nobody had checked | +1 | `firstCheck` | Paid once per tree, to the first counted near verify (the earliest counted near verify in the whole history, ties broken by report id, so a repeat by the same person or a later change of mind never moves it). A later verifier, a far report or a problem report never earns it. Because it counts as a star, it also gets ranks reached a little faster. If the first verifier's report is the adventure one it earns this on top of the adventure reward. Points only: the verified and confirmed counts do not change. The app shows 2 stars up front on a tree nobody has checked and "Be the first to check this tree" on its check card. |
| Add a missing tree (tag number and an accurate GPS fix, 30 m or better) | 1 | `newTree` | Tag "0" is not valid. |
| ...and a second person finds the same new tree | +3 | `newTreeSecondFinder` | |
| Report a problem (not here, different tree, moved...) that others agree with | 2 | `correction` | Two independent people must agree. |
| Stand at the spot where others say a tree really is, and confirm it is there | 10 | `movedConfirm` | Only counts once two people have reported the tree as moved to that spot (the tree shows as "questioned" at the reported position). You must be within 10 m (`NEAR_METRES`) of that reported spot, not the listed one, with a GPS fix accurate to 30 m or better. Paid once per person per tree, as pending until the server accepts it. The people who reported the move cannot also confirm it; they already earn the correction points. Only the first 2 confirmations per tree (earliest first, `MOVED_CONFIRM_PAID_MAX`) earn the 10 points; later ones still count and show as confirmed but earn nothing. |

## Stars that arrive later (after a person or the City of London acts)

| Action | Stars | Config key | How it is checked |
|---|---|---|---|
| The City of London updates its register and it agrees with your report | 10 | `register` | Daily check against the new register: a new tree's tag now exists, a "not here" tree has gone, a moved tree now sits where you put it. |
| Feedback or a bug report you sent is fixed | 1 | `fix` | The GitHub issue is closed as completed. |
| You report a place (pub, cafe, shop...) as wrong and a person confirms it | 3 | `placeConfirmed` | The GitHub issue is closed as completed. |

The first register check only records a baseline, so differences that already exist never pay out. Only reports made at or before the previous check can earn the reward, so waiting for an update and then reporting what it says does not. A report made after a register was first seen cannot claim a reward from it.

## Stars you do not earn

- Confirming a place is still right earns nothing. It only hides that place's check card on your device.
- Place reports (closed, renamed, wrong details, wrong type, a missing place) earn no stars when others agree. They count as a check from within 40 m of the place (a tree needs 10 m) and feed the admin map only; the +3 comes later, when the issue they open is closed as completed.
- Reports made from more than 10 m away (or with location off; you can still send them, the app says they won't earn stars), and your own repeat reports about the same thing.

## Badges and streaks

Badges and the streak are worked out on the device from the score and the reports kept there; no stars attach to them. The list is `COMMUNITY_BADGES` in `js/community.js` (first check, ten checks, fifty checks, second opinion, tree finder, place spotter, week streak). A streak is days in a row (local time) with at least one report on this device; it stays alive until a full day passes with nothing. Reports restored from a recovery code do not count towards it.

## Ranks

| Rank | From |
|---|---|
| Seedling | 0 |
| Sapling | 5 |
| Woodward | 20 |
| Warden | 50 |

Config key: `RANKS` in the same file (the Community screen mirrors it in `COMMUNITY_RANKS`, `js/community.js`; a unit test fails if they drift).

## Forcing a rebuild while testing
The overlay and scores are rebuilt hourly. To see a change at once: admin, Community panel, **Rebuild snapshot now** (needs `ADMIN_PASSWORD`). On previews you can also set `COMMUNITY_TTL_MINUTES=1`. The public overlay is then cached for up to 5 minutes, so add `?x=1` to the URL or hard-refresh to bypass your browser's copy.

## Running the reward check

It runs daily (`community-validate-scheduled`). To run it now: the **Run reward check now** button on the admin Community panel. It is safe to run twice. Issue rewards need a GitHub token in the Netlify environment (`GITHUB_TOKEN`); without one, only register rewards are paid.
