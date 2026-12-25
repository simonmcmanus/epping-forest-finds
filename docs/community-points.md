# Community coins: how the game works

Every number below lives in one file: `netlify/functions/lib/community-points.js`. Change it there and the scoring, the reward check and the ranks follow. After editing, update the same numbers in `contribute/index.html` (the public explainer) and run `npm run test:unit`, which checks the Community screen's ranks still match.

## Coins you earn straight away

| Action | Coins | Config key | Notes |
|---|---|---|---|
| Verify a tree you are standing next to | 1 | `verify` | Must be within 10 m (`NEAR_METRES`). "Pin a bit off" earns the same from where the tree really is (within 30 m of the listed spot, fix accurate to 30 m). |
| Complete the first nearby-tree adventure | 10 | `adventure` | One-time reward for verifying the tree suggested on first location. |
| ...and a different person independently confirms the same tree | +1 | `verifyConfirmed` | Paid to whoever verifies it second or later too: the server pays it to any near verify when a different person's near verify already exists, including trees already confirmed by two or more. The app therefore shows 2 coins for any tree others have verified, and adds both coins to the optimistic score. This is paid even when the tree is in conflict (some people said it is wrong), and its row shows it. |
| ...and you are the first person to check a tree nobody had checked | +1 | `firstCheck` | Paid once per tree, to the first counted near verify (the earliest counted near verify in the whole history, ties broken by report id, so a repeat by the same person or a later change of mind never moves it). A later verifier, a far report or a problem report never earns it. Because it counts as a coin, it also gets ranks reached a little faster. If the first verifier's report is the adventure one it earns this on top of the adventure reward. Points only: the verified and confirmed counts do not change. The check card says "Be the first to check this tree" and promises 2 coins, but the running total only adds the verify coin: the server alone knows who was first (the overlay can be an hour old and two walkers can both see a tree unchecked), so the total rises when the server answers and never falls. |
| Add a missing tree (tag number and an accurate GPS fix, 30 m or better) | 1 | `newTree` | Tag "0" is not valid. |
| ...and a second person finds the same new tree | +3 | `newTreeSecondFinder` | Paid to **both** finders once two different people have found the same tree (matched by tag number), so a pair each end up with 1 + 3 = 4. No extra rank for being first. |
| Report a problem (not here, different tree, moved...) that others agree with | 2 | `correction` | Two independent people must agree. |
| Stand at the spot where others say a tree really is, and confirm it is there | 10 | `movedConfirm` | Only counts once two people have reported the tree as moved to that spot (the tree shows as "questioned" at the reported position). You must be within 10 m (`NEAR_METRES`) of that reported spot, not the listed one, with a GPS fix accurate to 30 m or better. Paid once per person per tree, as pending until the server accepts it. The people who reported the move cannot also confirm it; they already earn the correction points. Only the first 2 confirmations per tree (earliest first, `MOVED_CONFIRM_PAID_MAX`) earn the 10 points; later ones still count and show as confirmed but earn nothing. |

## Coins that arrive later (after a person or the City of London acts)

| Action | Coins | Config key | How it is checked |
|---|---|---|---|
| The City of London updates its register and it agrees with your report | 10 | `register` | Daily check against the new register: a new tree's tag now exists, a "not here" tree has gone, a moved tree now sits where you put it. |
| Feedback or a bug report you sent is fixed | 1 | `fix` | The GitHub issue is closed as completed. |
| You report a place (pub, cafe, shop...) as wrong and a person confirms it | 3 | `placeConfirmed` | The GitHub issue is closed as completed. |

A register reward needs a report that counts as a check: made within 10 m of the tree (and, for a moved or new tree, with a GPS fix of 30 m or better). A far report, or one with no location, earns nothing from the register.

The register must really have changed. The daily check keeps a compact copy of the register it last saw (`register-snapshot`: every tag and each record's position) and compares it with the new one: a new tree pays only if its tag was not in the old register and is now, a "not here" tree only if the record was in the old register and is gone, a moved tree only if the record's position changed by 10 m or more and the new position is within 30 m of where the reporter stood. The copy is saved after the rewards it produced, so if saving fails the next check finds the same change, but the validations have already saved, so their signature matches, the rewards are not derived again, and only the copy is rewritten. A register that is simply published again with the same contents pays nothing. The first register check only records a baseline, and so does the first check after the copy began to be kept (it saves one and pays nothing that run). Only reports made at or before the previous check can earn the reward, so waiting for an update and then reporting what it says does not.

One reward per person: a new tree is paid once however many reports were sent for it, and linked devices of one account share each reward (the same new tree, or the same closed issue, pays the account once, and the leaderboard and score counts agree with the coins). If the check cannot read what it has stored, it stops and changes nothing, and tries again next time; it never treats a failed read as "no rewards yet".

## Your Finds rows add up to your total

The server decides what was paid and the app shows it: each row lists the coins the server paid for that report (the verify coin, "First to check this tree", "Another person confirmed the same tree", the adventure +10). If you verify a tree and later report a problem on it, the first-check coin stays with you and shows on that tree's row. Coins paid to another device on the same account are listed too: each report the server paid (the first-check coin, a confirmation or the adventure reward) keeps its own row on every device of the account, even when a newer report on the same tree replaced it, so the rows always add up to the total. If you report a tree as not here and later verify it on the same device, and the register then drops the tree, the not-here report keeps its own row with the register reward, so the rows still add up to your total.

The total on the screen never depends on the phone's clock: the server tells the app its own time for an accepted report, and that is compared with the server's snapshot time. The check card promises what a verify pays on the server: a tree others have questioned or have in conflict still pays the confirmation coin (or the first-check coin when nobody had checked it), so the card says 2 there, not 1; a tree whose first checker changed their mind and nobody else checked pays only the verify coin, and the card says 1.

## Scores are recounted every hour, and earned coins are kept

Every hour the server recounts what the whole history would pay, so a new or changed rule applies to past reports too. The first-check coin was paid this way on 2026-12-10: everyone who had been first to verify a tree was paid for it at once, which is why some totals jumped overnight. A test pins this replay (`test/community-paid-coins.test.js`), so changing it is deliberate.

A recount can only add. Every coin paid goes into a ledger of paid coins (`paid-coins`, entries of device, reason and coins) that is never reduced: a person's total is what the ledger credits to their devices. If a later event would no longer pay a coin (the same person's other device verifies the tree the adventure was judged on, the City drops that tree, other walkers verify a tree that was reported moved, two accounts are merged), the coin stays. A coin counts as the same coin when the same person holds it, a device standing for the account it is linked to, so linking devices later never pays one person twice. Deleting someone's data removes their ledger entries too, and a rebuild that was already running cannot bring them back. A rebuild that could not read every report adds no new coins to the ledger that hour, because a missing early report could make the wrong person the first to check a tree.

## Coins you do not earn

- Confirming a place is still right earns nothing. It only hides that place's check card on your device.
- Place reports (closed, renamed, wrong details, wrong type, a missing place) earn no coins when others agree. They count as a check from within 40 m of the place (a tree needs 10 m) and feed the admin map only; the +3 comes later, when the issue they open is closed as completed.
- Reports made from more than 10 m away (or with location off; you can still send them, the app says they won't earn coins), and your own repeat reports about the same thing.

## Badges and streaks

Badges and the streak are worked out on the device from the score and the reports kept there; no coins attach to them. The list is `COMMUNITY_BADGES` in `js/community.js` (first check, ten checks, fifty checks, second opinion, tree finder, place spotter, week streak). A streak is days in a row (local time) with at least one report on this device; it stays alive until a full day passes with nothing. Reports restored from a recovery code do not count towards it. The first time a badge is earned or a rank reached, a card celebrates it once (`js/badge-moment.js`; the device keeps which badges and ranks it has celebrated, nothing more), and the Community screen says how many calendar weeks the walker has made a check in. Three more badges come from checking every plaque in Loughton, in Epping and in the whole Forest (the device keeps which are earned), and a smaller "Patch cleared" card marks a tree that completes every tree within 200 m (at least five); see `js/collections.js`. None awards coins or changes a threshold.

## Ranks

| Rank | From |
|---|---|
| Seedling | 0 |
| Sapling | 25 |
| Woodward | 60 |
| Warden | 120 |
| Verderer | 250 |
| Conservator | 500 |
| Master of the Forest | 1000 (the top rank) |

Nobody loses a rank when the targets go up. Coins paid before the targets above replaced the earlier ones (Sapling 5, Woodward 20, Warden 50, Verderer 100, Conservator 250, Master of the Forest 500) keep the rank they had reached under those (`KEPT_RANK_MINS`): a walker holds that rank or the one their coins reach now, whichever is higher.

Each rank also has a `coin` id: its level coin picture in `data/icons/coin/levels/` (`<id>-front-<16|32|64|128|256>.png`), which is the coin shown beside the walker's coins at that level and large on the Community screen and the rank-up card. (The Community hero's big total is the one exception: it shows the plain coin, `coin-simple`.)

Config key: `RANKS` in the same file (the Community screen mirrors it in `COMMUNITY_RANKS`, `js/community.js`; a unit test fails if they drift).

## Forcing a rebuild while testing
The overlay and scores are rebuilt hourly. To see a change at once: admin, Community panel, **Rebuild snapshot now** (needs `ADMIN_PASSWORD`). On previews you can also set `COMMUNITY_TTL_MINUTES=1`. The public overlay is then cached for up to 5 minutes, so add `?x=1` to the URL or hard-refresh to bypass your browser's copy.

## Running the reward check

It runs daily (`community-validate-scheduled`). To run it now: the **Run reward check now** button on the admin Community panel. It is safe to run twice. Issue rewards need a GitHub token in the Netlify environment (`GITHUB_TOKEN`); without one, only register rewards are paid.
