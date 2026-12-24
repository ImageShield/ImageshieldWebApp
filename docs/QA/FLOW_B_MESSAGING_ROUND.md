# Flow B messaging and conversion round

| | |
|---|---|
| **Date** | 2026-12-24 |
| **Base** | `dd1b9a8`, the merge of `92bf735` with teammate commit `0b1a2e6`. It was pushed and fast-forwarded to `main` this day, and Amplify job 30 deployed it to production. |
| **This round's changes** | `38ad532` (branding test) and `483747f` (messaging), on top of `dd1b9a8`, pushed to `main` |
| **Backend** | The dev API was down all day (the backend engineer confirmed it). Every browser result here is from the local stand-in API, `tools/dev-api`. |

## Requirements

| # | Requirement | Status |
|---|---|---|
| 1 | Mobile-number copy | **Done.** It uses the stakeholder's wording, lightly edited (see D-7). |
| 2a | Only the score is visible on `/preview` | **Already true.** It's now tested together with the new copy. |
| 2b | What is under the score is blurred or locked | **Already true.** It shows placeholder shapes, never the real words. The stack now fades out at the bottom (see "Layout fixes"). |
| 2c | No way into the full report before the code | **Already true.** The report comes only from the claim, which needs the signed-in session the code creates. No factor or recommendation text is on the page before then, and a test checks this. |
| 2d | Clear mobile-number call to action | **Done.** The heading is "Enter your mobile number", followed by why it's needed and what it opens. |
| 2e | App-install option present and working | **Done:** an app card with a QR code and both store badges, as on the full report. One part is **blocked** on D-17: an app installed *without* entering the number has no way to the quiz answers. |
| 2f | Says what you get after verifying | **Done:** a three-item list above the phone field. |
| 3 | Consistent copy across the journey | **Done for `/preview` and `/otp`.** `/email`, `/check-email` and `/score` already explained their step and are unchanged. |

## What changed

- **`/preview`** (`ScorePreview.tsx`):
  - **Card heading:** "Enter your mobile number".
  - **Why it's needed:** "To transfer your score and personalized recommendations from this website to the ImageShield app, we need your mobile number. We'll use it to sign you in to the app."
  - **What you get:** "After you confirm your number with the code we text you:", then three items.
  - **App card** under the locked section: "Get the ImageShield app". It reuses the full report's `DownloadPrompt` and `WARM_CARD` and the same store links. Its copy tells the person to enter the number first, so the score is waiting in the app.
- **`/otp`, Flow B only** (`OtpSubtitle.tsx`, `use-flow-b-claim.ts`, `OtpForm.tsx`):
  - **Subtitle:** "We've texted you a 6-digit code. Enter it within the next 5 minutes to see your full report and move your score to the ImageShield app."
  - **Button:** "See my full report", the same label as the preview's button.
  - **Flow A:** the subtitle and "Get my score" are unchanged, word for word. The screen renders as Flow A on the server and switches after mount (`useSyncExternalStore`, as in `Calculating`), so there's no hydration mismatch.
- **Not touched:**
  - Flow A's screens;
  - the API contracts;
  - CR-1, CR-2 and CR-4;
  - the 50/50 assignment;
  - HubSpot.

## Layout fixes found in the screenshots

- **The shadow stopped in a hard line.** The longer card made the white card's shadow end in a hard line at the locked section's clipped edge. The card now has 64px below it instead of 48px; the shadow reaches about 60px.
- **Placeholder slivers at the edge.** The shape stack fades out at the bottom (`mask-image`), and there are four placeholder cards instead of three. Whatever height the card takes, no sliver of a shape card is left at the section's edge.

## The pull, and the teammate's commit

- **The split.** Before this round the branch had split: local `92bf735` against `0b1a2e6` on origin. That commit is shivani541's own `/check-email` redesign.
- **The merge.** As you chose, the merge `dd1b9a8` keeps `0b1a2e6`'s layout. Its non-layout code is identical to `92bf735`'s.
- **Tests.** My 12 check-email tests now check their layout's wording. These assertions were dropped because their design doesn't have the thing tested:
  - the three numbered steps and the spam hint;
  - the screen-reader "Opens in a new tab" note;
  - `aria-busy` on resend.
- **The branding test.** `0b1a2e6` added a "®" to the `/check-email` subtitle, and `src/lib/branding.test.ts` failed on that commit alone. You chose to push without a fix, so the committed tip has 673 of 674 tests passing. The one-line fix (adding `/check-email` to the test's list) is `38ad532`.

## Checks

| Check | Result | Evidence |
|---|---|---|
| New tests on the old code | 8 added. 5 fail on `dd1b9a8`; the 3 that pass there are guards: Flow A unchanged ×2, nothing shown before the score loads. | `unit/messaging-new-tests-on-old-code.txt` |
| Full suite | **682/682** | `unit/messaging-full-suite.txt` |
| Type check, lint | `tsc --noEmit` 0, ESLint 0 | none |
| Production build, switch on | succeeded, `.env.production` | `results/messaging/build-switch-on.txt` |
| Production build, switch off | succeeded, `.env.production` | `results/messaging/build-switch-off.txt` |
| Screenshots, before and after | Flow B steps 1–5 and Flow A `/otp`, at desktop 1280 and phone 390, against the stand-in | `screenshots/messaging/{before,after}/`, script `scripts/msg-shots.mjs` |
| Flow A `/otp` text | Identical before and after on both sizes (`texts.json`) | `screenshots/messaging/*/texts.json` |

## Production after the deploy (read-only)

Checked with `scripts/prod-smoke.mjs`, after Amplify job 30 succeeded (build, deploy and verify):
- every route answers 200, and `/continue` sends `Referrer-Policy: no-referrer`;
- six fresh browsers, one of them using `?flow=b`, all got Flow A with no flow stored, which means the switch is off in production;
- `/email`, `/check-email` and `/preview` send visitors back to the quiz;
- a made-up `/continue` link is removed from the address bar and shows "This link has expired";
- no write requests were sent.

## Still blocked

- **D-17:** an app-only path that keeps the quiz answers needs a backend and app change.
- **Copy approval:** D-7, for the new rows above.
- **Real-backend checks:** everything in the compliance review's section 9.2. The dev API is down.
