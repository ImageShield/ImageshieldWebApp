# Flow A/B sign-up test: QA and production-readiness report

| | |
|---|---|
| **Branch** | `feat/quiz-flow-b-ab-testing` |
| **Initial audit** | `c5d3e5c1c07cc83ae81718ed028118118e311130` (on top of `main` = `a8db477`) |
| **Fix round** | `85308c6` *fix(funnel): close the five flow b qa defects with regression tests*, re-tested in full |
| **Low fixes** | `e28baea` *fix(funnel): close the three low flow b qa issues with regression tests*, re-tested in full |
| **Contract round** | `a66d022` *fix(funnel): bring flow b in line with the saved-answers contract* and `99ad031` *fix(continue): send no referrer from the continue page's first request on*, re-tested in full, and the first steps run against the **real dev backend** |
| **Dates** | Initial audit and fix round both 2026-12-24 |
| **Scope** | Flow B (email first) beside flow A (today's), the 50/50 assignment, HubSpot, analytics, security |
| **Verdict** | **READY FOR DEV INTEGRATION** (section 16). Not ready for staging or production. |

The branch was pushed to `origin` at `e28baea` on the owner's instruction, then again after the contract round. Nothing was merged or deployed, and the experiment was not switched on in any shared environment. No production code was changed during the initial audit. The fixes in section 2 were made afterwards, with the owner's approval, on this feature branch only.

---

## 1. Executive summary

**Latest (2026-12-24, afternoon):**
- **Low fixes (`e28baea`):** F-10, F-11 and F-14 fixed test-first (section 2.7).
- **Contract round (`a66d022`):** the owner supplied the contract this branch was built from (`WEB-CONTRACT-2026-12-23-SAVED-QUIZ-ANSWERS.md`, including §7, added 2026-12-24). Checking against it found four gaps, now fixed (section 2.8):
  - **F-21, Critical against the real backend:** the save sent `marketing_email_opt_in`, which the contract doesn't allow. Dev refused **every** flow B save with `400`, and the screen said "Enter a valid email address".
  - **F-22:** the 18+ box was on the phone step; the contract puts it on `/email`.
  - **F-17:** the first name was required; the contract makes both names optional.
  - **F-23:** §7's `/continue` page for marketing's "come back and finish" link didn't exist.
  - **F-24**, found by the new `/continue` browser checks: the page's own fonts and scripts were fetched with the token in their `Referer`. Fixed with a response header in `99ad031`.
- **Browser suite on `a66d022` + `99ad031`:** 177 checks, 163 pass, 12 observations; the only 2 failures are pre-existing on `main` (A3.4, A3.5). Unit tests 634 / 634; `tsc`, ESLint and `next build` clean.
- **The backend is on dev.** After the fix, a save against dev answers `201`, and waiting for the link polls `/check` correctly (section 15). The steps after the email link still need a real inbox and an OTP test number.

The rest of this section describes the earlier rounds.

The **initial audit** of `c5d3e5c` found that flow B worked end to end, but it was **NOT READY**. It had three High and two Medium technical defects, plus four Medium issues that need decisions.

**The fix round** (`85308c6`) closed the five technical defects:

| Finding | Defect | Status |
|---|---|---|
| F-01 | The build switch did not keep flow B out of production | **Fixed** |
| F-02 | The "Welcome back" gate left `/quiz/questions` blank | **Fixed** |
| F-03 / P-01 | Back from `/score` posted the answers again; in flow B this overwrote "keep my earlier answers" | **Fixed in both flows** |
| F-05 | Check-email polling multiplied and outlived the page | **Fixed** |
| F-06 | Blocked storage dead-ended flow B | **Fixed** |

Each fix has regression tests that failed on the old code and pass now. The **complete** browser suite was re-run in real Chrome against fresh production builds:
- of the fix, with the switch off;
- of the fix, with the switch on;
- of `main`, for comparison.

**Results:**
- **166 browser checks** on the fixed branch: 148 pass and 14 are recorded observations. 4 fail, none of them in the five fixed areas:
  - 2 are pre-existing and also fail on `main`;
  - 2 are known Low findings outside this round's scope (F-10, F-11).
- Unit tests: **601 / 601**. That is 580 before this round, plus 22 new regression tests, less 1 old test replaced because it asserted the removed `?flow=b`-with-switch-off behaviour.
- `tsc` and ESLint are clean, and `next build` passes.

**What still stands between this branch and staging:**
1. Owner, privacy and backend decisions (section 14).
2. The real backend's saved-answers routes on dev, and a run against them.
3. Real email delivery.
4. The GTM and GA4 changes.
5. The remaining Low findings, of which F-10, F-11 and F-14 are best fixed before data collection.

## 2. Fix round (`85308c6`)

Each fix followed the same order:
1. reproduce the failure;
2. write the regression test and see it **fail** on the old code;
3. make the smallest fix;
4. see the test **pass**;
5. re-run the browser suite.

The failing run on the old code is saved as `flow-ab-evidence/unit/before-fix.txt`: **20 failed / 581 passed**. Two of the 22 new tests already passed on the old code because they guard behaviour that was correct: "flow a: still posts answers the visitor went back and changed" and "asks no more once the page has gone". The passing runs are saved as `unit/after-fix-regression-files.txt` and `unit/after-fix-full-suite.txt` (**601 / 601**).

### 2.1 F-01: the switch is now an absolute kill switch (High)

**Original failure** (browser P4.bypass, P4.rollback):
- `currentFlow()` read `?flow=` and the stored value **before** checking the switch.
- One visit to `/?flow=b` put a browser in flow B for good in a switch-off build.
- A browser assigned `b` while the switch was on stayed in flow B after it was switched off.

**Fix:**
- `src/lib/flow.ts`: with `NEXT_PUBLIC_SIGNUP_AB_TEST` off, `currentFlow()` returns `a` before looking at the URL or storage. The stored value is **left in place**, not deleted, so switching the test back on returns each browser to its own flow.
- New `src/components/funnel/FlowBOnly.tsx` wraps `/email`, `/check-email` and `/preview`:
  - only a browser in flow B sees them;
  - anyone else is handed to flow A's `/details` (which sends them to the quiz if their answers are incomplete);
  - nothing mounts first, so no saved-answers call is made.
- **Side effect, deliberate:** with the switch off, `?flow=b` no longer works for testing. **Testing flow B now needs a build with the switch on** (e.g. dev).
- `.env.example` and `docs/quiz-analytics/SIGNUP_AB_TEST_EVENTS.md` were updated to say so.
- Whether `?flow=` should work in a **production build with the switch on** is still an owner decision (section 14). It is unchanged and still works there.

**Regression tests:**
- `src/lib/flow.test.ts`, "with the split switched off":
  - ignores `?flow=b`;
  - ignores a stored `b`;
  - leaves the stored assignment alone.
- `src/components/funnel/FlowBKillSwitch.test.tsx`: each of the three screens, with a stored `b` and saved code and the switch off, hands over to `/details` and calls nothing.
- The old test "still lets ?flow=b force flow b for testing" was **replaced**, because it asserted the behaviour this fix removes.

**Browser evidence after the fix** (switch-off build):

| ID | Result |
|---|---|
| P4.bypass | `?flow=b` stores nothing; the visitor stays in flow A |
| P4.rollback | Stored `b` → the quiz goes to `/details`, every event has `flow:"a"`, and the stored `b` is kept for re-enabling |
| P4.off/email, P4.off/check-email, P4.off/preview | Each hands over to flow A |
| P4.offcalls | 0 saved-answers calls |
| P4.offgate | No "Welcome back" |
| P4.7 | 40 fresh browsers, none in B |
| P4.1 (switch on) | 149 a / 151 b over 300 fresh browsers |

### 2.2 F-02: the resume gate now finishes its check (High)

**Original failure** (browser BB.9, BB.22):
- `ResumeGate`'s effect depended on `stage` and set `stage = "checking"` before the request.
- That ran the effect's cleanup, so the answer was thrown away, and the effect never ran again.
- `/quiz/questions` stayed blank with an invisible "Loading" indefinitely, and `/quiz` never offered to resume.
- The unit tests passed because their mocked API answered in the same microtask.

**Fix:** `src/components/funnel/ResumeGate.tsx`
- The `"checking"` stage is removed; `"idle"` already held the page while the check runs.
- The request is no longer sent after cleanup. In development, React's double-mount (StrictMode) used to make it ask twice.

**Regression tests:** `ResumeGate.test.tsx`, "when the check takes a moment", using a **30 ms delayed** API answer:
- `/quiz/questions` ends on Welcome back, for both unverified and ready codes;
- `/quiz` shows the landing page, then the prompt;
- a gone code is dropped and the quiz shown;
- the API is asked once.

**Browser evidence after the fix:**

| ID | Result |
|---|---|
| BB.9 | New tab `/quiz` → Welcome back |
| BB.9b | Continue (unverified) → `/check-email` |
| BB.9c | `/quiz/questions` shows Welcome back, not a blank page (`after-fixes/B-resume-gate-questions.png`) |
| BB.9d | "Start again" → question 1, code dropped |
| BB.22 / BB.23 | Browser restart → Welcome back → `/preview` |

### 2.3 F-03 and P-01: no duplicate submission after the score (High), in both flows

**Original failure:**
- **Flow B** (BE.10, BE.keep.4): Back from `/score` landed on `/calculating`, which POSTed `/v1/quiz/responses` again. After "No, keep my earlier answers", this **replaced the answers the visitor chose to keep**.
- **Flow A** (A4.1): the same duplicate POST happened, and also happens on `main`.

**Fix:**
- `src/lib/funnel-state.ts`: a new `scoredAnswers` field records the answers settled in this tab, keyed the same way whatever order they were written in.
- `src/lib/quiz-submit.ts`: the record is written by a successful submit, a successful (or already-done) claim, and "keep my earlier answers". A new `alreadySettled()` returns true when there is a session and the tab's answers equal the settled ones.
- `src/components/quiz/Calculating.tsx`: when the answers are already settled, it does `router.replace('/score')` and posts nothing.
- **Answers the visitor actually changed are still posted.** Flow A deliberately lets a visitor go back and correct an answer.
- **Flow A otherwise unchanged:** navigation is the same (Back still returns to the score, as before); only the duplicate POST is gone.

**Regression tests:** `src/components/quiz/Calculating.resubmit.test.tsx`

| Case | Before the fix | After |
|---|---|---|
| Flow A, same answers twice | failed (2 POSTs) | 1 POST, then `replace('/score')` |
| Flow A, changed answer | passed | still posts the change |
| Flow B, claim then remount | failed (1 POST) | 0 POSTs |
| Flow B, keep then remount | failed (1 POST) | 0 POSTs |

**Browser evidence after the fix:**

| ID | Result |
|---|---|
| A4.1 | Flow A Back from `/score`: **+0** POST (`main`: **+1**) |
| A4.2 | A changed answer is still posted (+1) on both builds |
| BE.10 | Flow B Back after a claim: +0 |
| BE.keep.4 | Back after "keep": +0 |

### 2.4 F-05: check-email polling is single-flight and cleans up (Medium)

**Original failure:**
- **BB.5:** a return to the page during an in-flight check started a second polling chain. The test measured 9 checks in 12 s against ≤4 expected.
- **BB.3:** a check scheduled before the page was hidden still fired.
- **Late answers** (found by reading the code): an answer arriving after the page had gone could still redirect.

**Fix:** `src/components/funnel/CheckEmail.tsx`
- One `inFlight` guard: timers and visibility changes wait for the request on the wire, which schedules the next one.
- Hiding the page cancels the scheduled check, and showing it again asks at once.
- A `mounted` ref drops answers that arrive after unmount, for both polling and the "I've opened the link" button.

**Regression tests:** `CheckEmail.test.tsx`, "polling lifecycle":
- one request at a time through repeated visibility flips, then exactly one check per interval;
- nothing while hidden, including the already-scheduled check;
- no navigation from an answer after unmount;
- no checks after unmount.

**Browser evidence after the fix:**

| ID | Result |
|---|---|
| BB.2 | Every ~3 s while visible |
| BB.3 | 0 checks while hidden |
| BB.4 | Immediate on return |
| BB.5 | ≤4 checks in 12 s with visibility flips during a slow check |
| BB.26–BB.30 | Offline/reconnect and the 30-minute stop still work |

### 2.5 F-06: unavailable storage is handled gracefully (Medium)

**Original failure** (ST.1–ST.2):
- With localStorage blocked, `flow.ts` kept flow B in memory, but the resume code could not be kept.
- The visitor was sent to `/check-email`, found nothing there, and was silently bounced back to `/email`.

**Fix:**
- `src/lib/flow.ts`: flow B only if this browser can keep it. Unreadable storage, or a pick that can't be stored, means flow A. This replaces the old in-memory fallback, which also re-picked on every call when writes failed.
- `src/lib/saved-answers.ts`:
  - `writeSaved` now reports success;
  - new `canKeepSaved()` probe;
  - new message: *"Your browser isn't letting this site save your progress, which this step needs. Allow cookies and site data for this site, then try again."* (**copy needs approval**).
- `src/components/funnel/EmailForm.tsx`:
  - checks `canKeepSaved()` **before** saving, so nothing is saved or emailed;
  - shows the message, and stays on the page if the code can't be written afterwards;
  - never navigates to a page without a code.
- **Not a blank screen:** a storage-blocked browser opening `/email` by URL is in flow A and is handed to `/details`.

**Regression tests:**
- `flow.test.ts` "without working localStorage": flow A when storage throws (even with `?flow=b`), and when the pick can't be stored, with no re-pick per call.
- `EmailForm.test.tsx`: when the device can't keep the code, the message is shown, nothing is sent, and the page stays.

**Browser evidence after the fix:**

| ID | Result |
|---|---|
| ST.1 | localStorage blocked + `?flow=b` (switch on) → flow A `/details` |
| ST.2 | No saved-answers call, no email, no page error |
| ST.3 | `/email` by URL → flow A |
| ST.4 | Code write refused → message on `/email`, nothing saved or emailed, no redirect (`after-fixes/B-storage-blocked-message.png`) |

### 2.6 What the fix round did not change

These were left alone, as instructed, pending decisions (section 14):
- SMS consent persistence;
- HubSpot processing versus the marketing-email opt-in;
- the shared-device resume-code policy;
- production availability of `?flow=` when the switch is on;
- whether names are optional.

No backend contract was invented, and no consent behaviour changed.

### 2.7 Low fixes (`e28baea`): F-10, F-11, F-14

Same order as section 2: the regression tests were seen to fail on the old code (`unit/low-fixes-before-f10-f11.txt`, `unit/low-fixes-before-f14.txt`), then pass (`unit/low-fixes-after-*.txt`).

| Finding | Fix | Tests | Browser |
|---|---|---|---|
| F-10 | When flow B sends a visitor back to question 1, the quiz says why, once: "The quiz has been updated. Please answer it again." or "Your saved answers are no longer available. Please take the quiz again." Held in memory (`src/lib/restart-notice.ts`); set by `/email`, `/check-email`, `/preview` and the claim (whose retake now carries an explicit `why`). Not set when the visitor chose "Start again", and never in flow A. | `RestartNotice.test.tsx`: 6 failed first; 2 guards passed before and after | BA.18 now **PASS** (`after-low-fixes/B-restart-notice-updated.png`) |
| F-11 | "Try again" after a failed replace retries the replace instead of asking again. Each write's outcome is acted on once (an identity check on the pending promise), so a quiz definition that loads after a claim no longer navigates a second time. Button writes are ignored once the page has gone. | `Calculating.replace.test.tsx`: both failed first | BE.replace.3 now **PASS** |
| F-14 | `email_verified` and `score_preview_shown` count once per saved code, across tabs. `track` and `trackStep` report whether the event is on record; the mark is written beside the code only then, so a tab without consent leaves it for one that has it. HubSpot's sent mark is written only if the device still holds the same code. | `StepEventsPerCode.test.tsx`: 2 failed first; 3 guards passed before and after | BB.21 is now a check, and **PASS** |

### 2.8 Contract round (`a66d022`)

The contract was available only as the implementer's summary until the owner supplied it on 2026-12-24. Checked section by section, the branch matched it except for the following.

| Finding | Contract | Branch before | Fix |
|---|---|---|---|
| **F-21** (Critical against dev) | §1: send `quiz_version`, `answers`, `email`, `first_name`, `last_name`; "an unknown field is refused (`400`)" | Also sent `marketing_email_opt_in`, from an "Email me tips and offers" box. **Dev answered `400 VALIDATION_FAILED "Unrecognized key(s) in object: 'marketing_email_opt_in'"`** and, because the message contains "email", the screen said "Enter a valid email address". | The box and the field are gone. An email-field error is now matched on the field the message names, so an unknown-field error shows the generic save message. The stand-in now refuses unknown fields too, so the browser suite would catch this. |
| **F-22** (High) | §1: the 18+ box is on the name and email step, required, "See my score" disabled until it is ticked; not asked again at the phone step | On the phone step | Moved to `/email`; the phone step needs only the SMS consent. A "Change email" starts with the box ticked, since the code could only be saved with it. |
| **F-17** (Low; was a decision) | §1: first and last name are optional | First name required | Both optional; a blank one is not sent; the preview greets "There" |
| **F-24** (Medium; found by the new browser check CN.4) | §7: "The page sends no referrer" | The `<meta name="referrer">` is read after the `<head>` has started fetching fonts, styles and scripts, which went out with the full `/continue?t=…` URL as `Referer` | `99ad031`: a `Referrer-Policy: no-referrer` response header for `/continue` (`next.config.ts`). CN.4 passes after it. |
| **F-23** (Missing feature) | §7: `/continue?t=<token>` from marketing's email, on any browser or device | No page | New `/continue` page. An inline script takes `t` out of the address bar while the HTML is parsed, before React, analytics, the Pixel or HubSpot run. `<meta name="referrer" content="no-referrer">`. The token goes only in the continue route's body. On `200` the code is stored (replacing any), the browser is put in flow B, and it carries on via `check` to the preview, or to `/check-email` if still unverified. `404` or `400` shows "This link has expired" with "Take the quiz". With the switch off the token isn't spent (D-11). A continued code has no name or email, so no HubSpot form is sent from it. |

**Matches the contract** (checked): the check-email screen (mail buttons by domain, 30 s resend cooldown, Change email, 3 s polling, at once on `visibilitychange`, 30-minute stop and "I've opened the link"); every resend, check, score and claim status and error; the replace/keep prompt; `PATCH /v1/me/profile` with the first name before the claim; no `POST /v1/me/email` and no phone to HubSpot after the code; local storage only for the code; both flow B forms excluded from HubSpot capture; the step events with their flow.

**Differences kept, for decision:** the HubSpot form send is gated on cookie-banner marketing consent (D-2), and the code is kept after a claim answer that still needs it (D-12).

**Tests:** `ContinueLink.test.tsx` (11), plus updated `EmailForm`, `PhoneStepForm`, `saved-answers` (including the dev error message and `continueSaved`), `robots` and `RestartNotice` tests. The browser scripts now tick 18+ on `/email`, assert the save body has only the contract's fields (BA.10, BA.16), accept a blank name (BA.3), assert the phone step has no 18+ box (BD.4–BD.6), and add CN.1–CN.9 for `/continue`, opened as a second device.

## 3. Environment and tools

| Item | Detail |
|---|---|
| Machine | macOS (Darwin 25.6), Node 24.22.1 |
| Browser | **Google Chrome (installed app), headless**, driven by `playwright-core` (installed in a scratch folder, not the project) |
| App under test | Production builds (`next build` + `next start`).<br>**Initial audit:** branch with the switch off (3100), `main` (3200), branch with the switch on (3300).<br>**Fix round:** `85308c6` with the switch off (3100), `85308c6` with the switch on (3300), `main` (3200).<br>**Low fixes:** `e28baea`, same three builds.<br>**Contract round:** `a66d022`, same three builds, plus `a66d022` with the switch on against the **real dev API** at `http://localhost:3000` (an origin dev allows). |
| API | `tools/dev-api/server.mjs` (the local stand-in) on port 5199, with `DEV_API_INSIGHTS=fixture` for the risk factors and recommendations. From the contract round, the stand-in refuses unknown save fields and serves `/continue`.<br>**Real dev API** (`https://dev.imageshield.com`) for the first steps of flow B, contract round only (section 15) |
| Third parties | Every non-localhost request was **blocked and logged**. HubSpot Forms API calls were intercepted and answered locally, so **no data reached HubSpot, Google or Meta**. A placeholder form GUID (`test-form-guid`) was built in. |
| Code review | Full diff against `main`, plus an independent read-only review by a second agent |
| Automated | Vitest, `tsc --noEmit`, ESLint, `next build` |

All personal data used in testing was invented (`@example.test` addresses, 202-555 numbers).

**Where flow B runs:**
- **Initial audit:** flow B was tested via `?flow=b` on the switch-off build.
- **Fix round:** after the fix that is impossible by design, so flow B runs on the switch-on build, and the switch-off build is used for flow A and the kill-switch checks.

## 4. Coverage by phase

| Phase | Covered | How |
|---|---|---|
| 1 Implementation audit | Yes | Diff review plus an independent review (section 8) |
| 2 Flow A regression | Yes | 26 browser checks on the branch **and** `main`, plus Back-from-score (A4.1–A4.2) on both |
| 3 Flow B end to end | Yes, except steps needing the real backend or real email | 102 browser checks |
| 4 A/B assignment | Yes | 300 fresh browsers with the switch on; switch-off, bypass, rollback and screen hand-over checks |
| 5 API contract | Partly | Requests checked against the stand-in; **responses not verified against the real backend** (section 13) |
| 6 HubSpot and privacy | Partly | Capture exclusion, send timing and body verified with the placeholder GUID; real portal behaviour not verified |
| 7 Analytics | Yes | Full event sequences with consent accepted |
| 8 Real browser | Yes | Chrome headless: desktop 1280×900, mobile 390×844 (touch), tablet 820×1180 |
| 9 Security | Yes | Code review plus browser checks for code exposure |
| 10 Performance and accessibility | Partly | Bundle comparison, polling cleanup, keyboard, labels. No Lighthouse or screen-reader run. |
| 11 Automated | Yes | Section 5.7 |

## 5. Test cases executed

The raw results are in `docs/QA/flow-ab-evidence/results/`, with `initial-audit/` and `after-fixes/` kept separate. The scripts are in `docs/QA/flow-ab-evidence/scripts/`: the current versions at the top, the originals as run in `scripts/initial-audit/`.

### 5.1 Totals

| Run | Checks | Pass | Fail | Observations |
|---|---|---|---|---|
| Initial audit, branch (`c5d3e5c`) | 156 | 127 | 14 | 15 |
| Initial audit, `main` (flow A) | 26 | 20 | 4 (2 for the not-yet-existing events, 2 pre-existing) | 2 |
| **After fixes, branch (`85308c6`)** | **166** | **148** | **4** | **14** |
| After fixes, `main` (flow A) | 26 | 20 | 4 (same as before) | 2 |
| Low fixes, branch (`e28baea`) | 166 | 151 | 2 (A3.4, A3.5, pre-existing) | 13 |
| **Contract round, branch (`a66d022` + `99ad031`)** | **177** | **163** | **2 (A3.4, A3.5, pre-existing)** | **12** |
| Contract round, real dev API | see section 15 | | | |
| Back from `/score` (A4.1–A4.2) | 2 per build | fixed: 2/2; `main`: A4.2 pass, A4.1 +1 POST | | |

**The remaining failures on the branch** are A3.4 and A3.5: pre-existing on `main` (flow A's typed details are lost on Back→Forward and refresh). BA.18 (F-10) and BE.replace.3 (F-11) pass since `e28baea`.

**Contract round:** 11 new checks (BA.1a, BA.1b, CN.1–CN.9), BB.21 turned from an observation into a check, and BA.3, BA.10, BA.16, BB.24, BD.4–BD.6 and AX.3 reworded to the contract. flowB1 was run twice: in the first run CN.4 failed (F-24) and CN.5 read the preview before it had loaded (a script timing fault, corrected). The second run, after `99ad031`, is the one counted: `results/after-contract/flowB1-rerun-after-referrer-fix.log`.

**Run faults in this round, not product faults:**
- The first `e28baea` run read the stand-in's log from the wrong folder, so flowB1, flowB2 and ux stopped early; they were re-run.
- The first `a66d022` run used builds whose API URL had been mangled by a shell-quoting mistake; every API call failed; the builds were redone and the run repeated.

**Initial-run failures that were test faults, now corrected:**
- **BD.9:** the OTP body's key is `phone_e164`.
- **BE.7:** with cookies rejected, no events are pushed, which is correct. Event coverage is AN.1–AN.3.

### 5.2 Flow A (fixed branch, compared with `main`)

| ID | Case | Fixed branch | `main` |
|---|---|---|---|
| A1.1 | Quiz completion → `/details` | PASS | PASS |
| A1.2–A1.5 | Button disabled until SMS consent **and** 18+; promotional box optional | PASS | PASS |
| A1.6–A1.7 | HubSpot hidden phone field present; form still collectable | PASS | PASS |
| A1.8 | OTP → calculating → score shows 62 | PASS | PASS |
| A1.9–A1.10 | `details_submitted`, `code_verified`; every event has `flow:"a"` | PASS | n/a (new) |
| A1.11–A1.12 | No flow B events; no duplicate step events | PASS | PASS |
| A1.13–A1.15 | No saved-answers routes, no code stored, no HubSpot Forms API | PASS | PASS |
| A1.16–A1.17 | Refresh on `/score` keeps the score, re-fires no step events | PASS | PASS |
| A1.18 | Signed-in visitor finishing the quiz again → `/details` | same | same |
| A2.1–A2.2 | Wrong OTP → "That code isn't right", no `code_verified` | PASS | PASS |
| A2.3 | Existing account with completed quiz → `/score` | same | same |
| A3.1–A3.2 | OTP send network failure → error, no `details_submitted` | PASS | PASS |
| A3.3 | Back from `/details` → last question | PASS | PASS |
| A3.4–A3.5 | Typed details kept after Back/Forward or refresh | FAIL | FAIL (pre-existing) |
| **A4.1** | Back from `/score` posts the same answers again | **+0 (fixed)** | +1 |
| **A4.2** | A changed answer after the score is posted | PASS (+1) | PASS (+1) |

Before the first commit, the flow A details and OTP screens were checked to render **byte-identical** HTML to `main` in four states. The fix round does not touch those screens.

### 5.3 Flow B: A. Email form (fixed branch)

| ID | Case | Result |
|---|---|---|
| BA.0 | Quiz completion → `/email` | PASS |
| BA.1–BA.2 | Empty or invalid input blocked, nothing sent | PASS |
| BA.3 | Blank first name | Rejected ("Enter your first name"). Decision F-17. |
| BA.4–BA.6 | 500, 429 ("Too many attempts. Try again in 2 minutes."), network failure → message, stays | PASS |
| BA.7 | Failed submits fire no `details_submitted` | PASS |
| BA.8–BA.9 | Slow network: "Sending…", disabled; double click → one save | PASS |
| BA.10/16 | `marketing_email_opt_in` true or false, as ticked | PASS |
| BA.11 | Blank last name omitted | PASS |
| BA.12 | Code in localStorage only | PASS |
| BA.13–BA.15 | `details_submitted` once with `flow:"b"`; no HubSpot before verification; `data-hs-do-not-collect` | PASS |
| BA.17 | `QUIZ_VERSION_INACTIVE` → question 1, definition re-fetched | PASS |
| BA.18 | …with an explanation | **FAIL** (F-10, open) |
| ST.4 | Device can't keep the code → message, nothing sent | PASS (new) |
| — | Email delivery failure | Not testable: no error code in the surviving copy of the contract, and the stand-in can't produce it |

### 5.4 Flow B: B. Email verification (fixed branch)

| ID | Case | Result |
|---|---|---|
| BB.1 | Address and "Open Gmail" shown | PASS |
| BB.2 / BB.4 | Every ~3 s while visible; immediate on return | PASS |
| BB.3 | No polling while hidden | **PASS** (was FAIL) |
| BB.5 | Visibility flips during an in-flight check don't multiply polling | **PASS** (was FAIL: 9 in 12 s) |
| BB.6–BB.8 | Resend; 30 s cooldown; refresh keeps state | PASS |
| BB.9 / BB.9b–d | Welcome back on `/quiz` and `/quiz/questions`; Continue; Start again | **PASS** (was FAIL) |
| BB.10–BB.11 | The prompt shows no personal data; another browser has no code | PASS |
| BB.12–BB.15 | Bogus token → 410 (stand-in page); link verifies; no code in the link; → `/preview` within one poll | PASS |
| BB.16 | Re-opening the link before the claim | 200 on the stand-in (real backend unverified) |
| BB.17–BB.19 | HubSpot Forms API once, after verification; only `firstname` and `email`; not re-sent by a second tab | PASS |
| BB.20 | `email_verified`, `score_preview_shown` once in the tab | PASS |
| BB.21 | A **second tab** sends `email_verified` again | Observation, now reachable: confirms **F-14** |
| BB.22–BB.23 | Restart → Welcome back → `/preview` | **PASS** (was FAIL) |
| BB.24–BB.25 | Change email pre-fills and saves with a new code | PASS |
| BB.26–BB.27 | Offline 7 s, no crash; resumes on reconnect | PASS (no offline message: F-20) |
| BB.28–BB.30 | 30-minute stop; "I've opened the link" works | PASS |
| — | Expired or already-used link | Real backend only |

### 5.5 Flow B: C. Preview, D. Phone and OTP, E. Claim (fixed branch)

| ID | Case | Result |
|---|---|---|
| BC.1–BC.2 | Score 62, "Moderate", first name | PASS |
| BC.3–BC.6 | No factor or recommendation text, quiz answers or resume code in the DOM; score API called once | PASS |
| BC.7–BC.8 | Refresh keeps the preview; no event re-fired in the tab | PASS |
| BC.9–BC.11 | Invalid code dropped; expired code dropped without being sent; unverified → `/check-email` | PASS |
| BC.12 | The three screens with no state → `/quiz/questions` | PASS |
| BD.1–BD.2 | Phone form `data-hs-do-not-collect`, no HubSpot phone field | PASS |
| BD.3–BD.6 | SMS + 18+ required, promotional box optional (same as flow A) | PASS |
| BD.7–BD.8 | Invalid number message; OTP 429 message (server's text, P-03) | PASS |
| BD.9 | OTP body carries only `phone_e164` | PASS |
| BD.10 | SMS consents recorded anywhere | **No** (F-04, decision) |
| BD.11–BD.13 | Wrong code; resend countdown; "Use a different number" → `/preview` | PASS |
| BE.1–BE.3 | Claim → score; 401 → refresh → one retry; bearer token, code in the body only | PASS |
| BE.4–BE.5 | Profile PATCH `first_name` (+ placeholder DOB) only; no `/v1/me/email` or `/v1/quiz/responses` | PASS |
| BE.6 | Code cleared after the claim | PASS |
| BE.7 | Cookies rejected → no analytics events at all | PASS |
| BE.8–BE.9 | No PII or code in `dataLayer`; refresh keeps the score | PASS |
| **BE.10** | Back from `/score` after a claim posts nothing | **PASS** (was FAIL) |
| BE.11 | Spent code → "gone" handled | PASS |
| BE.keep.1–3 | "You took the quiz before" → keep → `/score`, code cleared | PASS |
| **BE.keep.4** | Back after "keep" posts nothing | **PASS** (was FAIL) |
| BE.replace.2 | Replace fails → error, code kept | PASS |
| BE.replace.3 | "Try again" retries the replace | **FAIL** (F-11, open) |
| BE.replace.4 | Replace → score, code cleared | PASS |
| BE.inuse.1–2 | "This email is already on another ImageShield account…" | PASS |

### 5.6 Assignment, analytics, consent, layout, accessibility, storage (fixed branch)

| ID | Case | Result |
|---|---|---|
| P4.1 | Switch on, 300 fresh browsers | **149 a / 151 b** (within the 95% interval) |
| P4.2–P4.3 | Kept across pages, refresh and restart | PASS |
| P4.6 | `?flow=` forces and overwrites (switch on) | PASS |
| P4.9 / P4.9b | Invalid values ignored; only `a`/`b` stored | PASS |
| P4.7 | Switch off: 40 fresh browsers, none in B | PASS |
| **P4.bypass** | Switch off: `?flow=b` does nothing | **PASS** (was FAIL) |
| **P4.rollback** | Switch off with a stored `b` → flow A | **PASS** (was FAIL) |
| **P4.off/\*, P4.offcalls, P4.offgate** | Switch off: the three screens hand over; no calls; no prompt | **PASS** (new) |
| AN.1–AN.3 | Flow B event sequence, each event once, all `flow:"b"` | PASS |
| AN.4–AN.6 | No PII in `dataLayer` or Meta Pixel calls; HubSpot once | PASS |
| PR.a / PR.b | No third-party requests before a consent choice | PASS |
| RS.* | No horizontal overflow at mobile or tablet sizes | PASS |
| AX.1–AX.4 | Accessible names; tab order; keyboard toggle; `role="alert"` | PASS |
| AX.5 | `aria-invalid` and focus on the field in error | Neither (F-18) |
| **ST.1–ST.4** | Blocked or refused storage handled (section 2.5) | **PASS** (new) |

### 5.7 Automated checks

| Check | Result |
|---|---|
| Vitest (`99ad031`) | **634 / 634** (49 files): 601 after the fix round, 15 added with the Low fixes, then the contract round's new and rewritten tests |
| Vitest (`85308c6`) | 601 / 601 (45 files). Before the fixes: 20 failed / 581 passed. |
| `tsc --noEmit` | clean |
| ESLint | clean: 0 errors, 0 warnings |
| `next build` | succeeds, both with the switch off and on; `/email`, `/check-email`, `/preview` static |
| Browser suite | sections 5.1–5.6 |

## 6. Passed tests (summary)

**Flow A** behaves as on `main`, apart from three intended changes:
- the `flow` field on every event;
- the `details_submitted` and `code_verified` events;
- the approved fix: Back from `/score` no longer re-posts.

**Flow B:**
- the main path, error handling on every step, token refresh and "email in use";
- the replace/keep prompt;
- the resume gate;
- polling;
- the kill switch and blocked-storage handling.

**Privacy:**
- SMS gating is identical in both flows.
- No resume code was found in a URL, the DOM, `dataLayer`, the Meta Pixel queue, the HubSpot body or sessionStorage.
- The HubSpot Forms API is called once, after verification.
- No third-party requests before consent.

## 7. Failed tests and open findings

| ID | Severity | Status | Note |
|---|---|---|---|
| A3.4, A3.5 | Pre-existing (P-02) | Open | Same on `main` |

## 8. Findings

Each finding is marked **[browser]** if it was reproduced in Chrome, or **[code]** if it was confirmed by reading only.

| ID | Severity | Finding | Status |
|---|---|---|---|
| F-01 | High | The build switch was not a guard: `?flow=b` and stored `b` overrode "off" [browser] | **Fixed** (2.1) |
| F-02 | High | The resume gate never finished; blank `/quiz/questions` [browser] | **Fixed** (2.2) |
| F-03 | High | Back from `/score` re-posted, overwriting "keep my earlier answers" [browser] | **Fixed** (2.3) |
| F-04 | Medium | Flow B records neither SMS consent [browser + code] | **Open: decision** |
| F-05 | Medium | Polling multiplied and outlived the page [browser] | **Fixed** (2.4) |
| F-06 | Medium | Blocked storage dead-ended flow B [browser] | **Fixed** (2.5) |
| F-07 | Medium | HubSpot send gated on the cookie banner; no `legalConsentOptions`; `markHubspotSent` race [code + browser] | **Open: decision** (D-2). The "Email me" box is gone (2.8); the race was fixed with F-14 |
| F-08 | Medium | The resume code works as a 30-day bearer credential on the device: shared-device continuation and email attachment; readable by same-origin scripts [code, design] | **Open: decision** |
| F-09 | Low | Client JS **+54 KB gzip** total (242 → 296 KB; the fix round added about 1 KB). Flow A pages load flow B modules through shared imports. | Open |
| F-10 | Low | "Quiz updated" and "gone" send the visitor to question 1 with no explanation [browser BA.18] | **Fixed** (2.7) |
| F-11 | Low | After a failed replace, "Try again" re-asks; no `live` guard on the button [browser BE.replace.3] | **Fixed** (2.7) |
| F-12 | Low | A check fired after the page was hidden [browser BB.3] | **Fixed** with F-05 |
| F-13 | Low | Flow B screens used `readSaved()` while OTP and Calculating used `savedAnswersInPlay()`, so a flow A browser could reach `/email` by URL [code] | **Fixed** with F-01 (`FlowBOnly`) |
| F-14 | Low | The step events dedupe **per tab**; a second tab re-sends `email_verified` [browser BB.21, now reachable] | **Fixed** (2.7) |
| F-15 | Low | A save response without `expires_at` is stored, then dropped on the next read [code] | Open. `/check-email` then bounces the visitor back to `/email`; this path is not changed by the fix round. |
| F-16 | Low | Back from `/preview` → `/email` in "change" mode; submitting re-saves and re-emails a verified address [code] | Open |
| F-17 | Low | First name is required, but the contract makes names optional [browser BA.3] | **Fixed** (2.8) |
| F-18 | Low | Field errors not tied to fields (no `aria-invalid`, no focus move); same pattern as flow A | Open |
| F-19 | Low | Possible `/check-email` ↔ `/preview` loop if `/check` says ready but `/score` says unverified (replica lag) [code] | Open |
| F-20 | Low | No offline message on `/check-email` [browser BB.26] | Open |
| F-21 | Critical (against dev) | The save sent `marketing_email_opt_in`; dev refused every flow B save, and the screen blamed the email [dev] | **Fixed** (2.8) |
| F-22 | High | The 18+ box was on the phone step, not on `/email` as the contract puts it [code] | **Fixed** (2.8) |
| F-23 | Missing feature | No `/continue` page for marketing's link (contract §7) [code] | **Fixed** (2.8) |
| F-24 | Medium | `/continue`'s own subresources carried the token in `Referer` [browser CN.4] | **Fixed** (2.8) |
| P-01 | Pre-existing | Flow A Back from `/score` re-posted (also on `main`) | **Fixed** with F-03 |
| P-02 | Pre-existing | Flow A typed details lost on refresh and Back→Forward | Open (as on `main`) |
| P-03 | Pre-existing | OTP send errors show the server's `message` text | Open (as on `main`) |

## 9. Severity classification (current)

| Severity | Open | Fixed |
|---|---|---|
| Critical | 0 | 1 (F-21, found against dev) |
| High | 0 | 4 (F-01, F-02, F-03, F-22) |
| Medium | 3, all awaiting decisions (F-04, F-07, F-08) | 3 (F-05, F-06, F-24) |
| Low | 6 (F-09, F-15, F-16, F-18, F-19, F-20) | 6 (F-10, F-11, F-12, F-13, F-14, F-17) |
| Missing feature | 0 | 1 (F-23) |
| Pre-existing | 2 (P-02, P-03) | 1 (P-01) |

## 10. Security findings

| Area | Finding |
|---|---|
| Resume-code storage | localStorage only, key `imageshield.saved-answers.v1`. Client expiry honoured (BC.10). Readable by any same-origin script: F-08 (decision). |
| Resume-code exposure | Not found in the URL, DOM, sessionStorage, `dataLayer`, Meta Pixel queue, HubSpot body, console output or the verify link (BA.12, BB.14, BB.18, BC.6, BE.3, BE.8). Sent only in POST bodies. The saved test results contain no codes. |
| XSS | No `dangerouslySetInnerHTML` or HTML injection added; names and email render escaped. |
| CSRF | The claim uses a bearer `Authorization` header, not cookies. The anonymous routes need the code in the body. Server-side CORS is the backend's job. |
| Authentication / authorization | The claim requires a session; a 401 is refreshed and retried once (BE.2). The client never names whose data to touch. Server enforcement unverified. |
| Kill switch | **New:** off now overrides URL and storage. A leaked `?flow=b` link can't reach real visitors in a switch-off build (P4.bypass). |
| Open redirects | None. Every redirect target is a constant path. |
| Error leakage | Flow B uses its own messages. P-03 is pre-existing. |
| Rate limits | The client cooldowns are UX only. **Server-side limits are unverified.** Polling is now single-flight, which caps `/check` at one request in flight per tab. |
| Replay / duplicates | Double submit prevented (BA.9). A spent code is handled (BE.11). **Back from `/score` no longer re-posts in either flow.** Claim idempotency on the real backend is unverified. |
| Account takeover | F-08 (shared device), awaiting decision. |

## 11. Privacy and HubSpot findings

| # | Requirement | Result |
|---|---|---|
| 1 | Email form excluded from automatic capture | **Verified**: `data-hs-do-not-collect="true"` (BA.15) |
| 2 | Flow B phone form excluded | **Verified** (BD.1–BD.2) |
| 3 | No premature contact creation | **Verified client-side** (BA.14). Backend sync unverified. |
| 4 | Marketing consent respected | **Decision needed** (D-2): the send is gated on the cookie banner. The "Email me" box was removed (not in the contract; dev refused it) |
| 5 | Sent at the right stage | **Verified**: first "ready", once (BB.17–BB.19) |
| 6 | No duplicate contacts from backend sync | **Unverified** |
| 7 | Names not overwritten | The client sends `firstname` + `email`; the profile PATCH omits `last_name` (BE.4). HubSpot and backend merge are **unverified**. |
| 8 | Email and phone attribution | **Unverified.** Flow B's phone isn't captured from the page, so it reaches HubSpot only through backend sync, if at all. |
| 9 | No resume codes in HubSpot | **Verified** (BB.18) |
| 10 | No codes in analytics, Pixel, URLs or logs | **Verified** |
| 11 | Consent banner consistent | Same in both flows |
| 12 | No third-party tracking before consent | **Verified** (PR.a, PR.b) |

**HubSpot form ID still missing.** `NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID` is unset, so nothing would be sent. These remain unverified:
- whether the real form accepts `firstname` / `email` with this context;
- whether it requires `legalConsentOptions`;
- how it dedupes and merges contacts;
- which workflows it triggers.

## 12. Analytics findings

- `flow` is on every event in both flows (A1.10, AN.2).
- Step events fire once each and in order (A1.9, AN.3).
- Failed submits fire nothing.
- No PII in any payload.
- With cookies rejected, nothing is pushed (BE.7). Every A/B comparison therefore covers only visitors who accepted analytics.
- **F-14, fixed:** `email_verified` and `score_preview_shown` now count once per saved code, across tabs (BB.21).
- **The kill switch** sets every event to `flow:"a"` when off, including for browsers that hold `b` (P4.rollback).
- `docs/quiz-analytics/SIGNUP_AB_TEST_EVENTS.md` was updated for the kill switch. It should also say that `score_shown`'s own conversion tag needs the `flow` parameter.

**Required in GTM / GA4 before launch:**
1. A Data Layer Variable `DLV - flow`.
2. Widen the `CE - quiz funnel` trigger regex to the four new events.
3. Add `flow` to `GA4 - Event - quiz funnel` **and** the `score_shown` / Lead conversion tag.
4. Register `flow` as an event-scoped custom dimension in GA4.
5. Build the per-flow funnel explorations.
6. Choose the primary metric (`code_verified` or `score_shown`).
7. Check in GTM Preview that `flow` arrives on every event.

## 13. Browser testing evidence

**Screenshots** (invented data only):
- `docs/QA/flow-ab-evidence/screenshots/initial-audit/`: the original run, including `B-resume-gate.png` showing the old F-02 failure.
- `docs/QA/flow-ab-evidence/screenshots/after-fixes/`: the re-run, including:
  - `B-resume-gate-questions.png` (Welcome back on `/quiz/questions`);
  - `B-storage-blocked-message.png`;
  - `B-replace-prompt.png`;
  - all flow A and flow B screens;
  - `mobile-*` and `tablet-*`.

- `docs/QA/flow-ab-evidence/screenshots/after-low-fixes/`: the `e28baea` run, including `B-restart-notice-updated.png` (F-10).
- `docs/QA/flow-ab-evidence/screenshots/after-contract/`: the `a66d022` run, including the new `/email` with the 18+ box, `B-continue-preview.png` (a continued code on a second device) and `B-continue-expired.png`.

**Console and network:**
- **No JavaScript page errors** in any run.
- The console logged "Failed to load resource" entries only for requests the tests deliberately blocked or stubbed: third-party hosts (`net::ERR_FAILED`), and the simulated 429, 401 and 404 responses.
- **Correction:** the initial version of this report said "no console errors". That should have said no JavaScript errors.

**Separation of evidence:**
1. **Run against the local stand-in:** everything in sections 2 and 5.
2. **Needs the real dev backend:**
   - every response shape, error code and rate limit;
   - expired or used verify links;
   - claim idempotency;
   - email-in-use detection;
   - profile merge;
   - quiz-version changes;
   - CORS.
3. **Needs real email:** delivery, content, the email's button, link expiry, spam placement and delivery failure. **None tested.**

**Browser testing still to do:**
- real phones and tablets (sizes were emulated in desktop Chrome);
- Safari (including iOS private mode, which has historically refused storage writes) and Firefox;
- a screen reader;
- Lighthouse.

## 14. Remaining product decisions

**The current list is [OPEN_DECISIONS.md](OPEN_DECISIONS.md) (D-1 to D-12).** Name optionality (D-6) has been settled by the contract. The table below is the earlier round's, kept for reference.

| Decision | Owner | What's needed | Proposal (for discussion only, not implemented) |
|---|---|---|---|
| **SMS consent persistence** (F-04) | Owner + privacy | Flow B must record the verification and promotional SMS consents somewhere | Send both booleans with the OTP start or the claim (needs a backend field), or as HubSpot Forms API fields once that form exists. Flow A's record today is HubSpot collected-forms. |
| **HubSpot processing vs the marketing-email opt-in** (F-07) | Owner + privacy | Should name and email go to HubSpot when the "Email me" box is unticked, provided cookies were accepted? | Gate on both, or on the box only, and add `legalConsentOptions` if the real form uses GDPR consent. The real form GUID is needed either way. |
| **Shared-device resume-code policy** (F-08) | Owner + backend + privacy | Accept or mitigate a 30-day code that lets the next device user continue and attach the email | A shorter lifetime, asking for the email again before continuing, or confirming the email at the claim. All need backend agreement. |
| **`?flow=` in production with the switch on** | Owner | Should testers' overrides work in a live production build? | Limit them to non-production builds via a separate build variable. Today they work wherever the switch is on. |
| **Name optionality** (F-17) | Owner | Are first and last name optional on `/email`? | Today the first name is required and the last name optional. |
| **Copy** | Owner | The new blocked-storage message (2.5), plus the existing flow B copy | — |

## 15. Remaining backend and environment blockers

**Current status and the full case list: [BACKEND_INTEGRATION_TEST_PLAN.md](BACKEND_INTEGRATION_TEST_PLAN.md).** In short, as of 2026-12-24 afternoon:
- The routes are on dev (all seven answer), and dev's CORS allows `http://localhost:3000`.
- Against dev from `a66d022`: `GET /v1/quiz` `200`; save `201` with only the contract's fields; `/check` `unverified` every 3 s; `/continue` with a malformed token `400`, shown as "This link has expired".
- Not yet run against dev: anything after the email link (needs an inbox the testers can open), the claim (needs an OTP test number), and `/continue` with a real token.

The earlier list follows, kept for reference. Items 1, 3, 4, 5 and 8–10 are answered by the contract and the dev probes:

1. **Routes deployed:** the saved-answers routes (`feat/quiz-drafts`) are on dev, with CORS for the quiz origin.
2. **Save request:** `POST /v1/quiz/saved-answers` accepts `{quiz_version, answers, email, first_name, last_name?, marketing_email_opt_in}`.
3. **Save responses:**
   - success: `201 {resume_code, expires_at}`;
   - errors: `400 QUIZ_VERSION_INACTIVE`, `VALIDATION_FAILED`, `429` with `retry_after`;
   - the error code for email delivery failure.
4. **`/resend` and `/check` statuses:** `sent|unverified|ready|gone|retake`. A malformed code on `/check` is `400`.
5. **`/score`:** `404 SAVED_ANSWERS_NOT_FOUND`, `409 SAVED_ANSWERS_EMAIL_UNVERIFIED | QUIZ_VERSION_INACTIVE`; the body matches `/v1/me/score`.
6. **`/claim` responses:** `201` with `email_result: added|kept|in_use`; `409 QUIZ_ALREADY_TAKEN` without `replace:true`.
7. **`/claim` idempotency and replace:** a second claim is `404`, and `replace:true` overwrites.
8. **Verify page:** expired, used and unknown tokens behave sensibly. There is no link back carrying the code.
9. **Server-side rate limits** on save, resend and check.
10. **Resume code:** its lifetime, and single use after the claim.
11. **Profile PATCH:** `PATCH /v1/me/profile` with `first_name` alone doesn't blank `last_name`.
12. **HubSpot sync** on the claim doesn't duplicate contacts or overwrite names.
13. **Version changes:** a quiz-version change mid-flow returns `QUIZ_VERSION_INACTIVE` consistently.
14. **Testing environment:** flow B now needs `NEXT_PUBLIC_SIGNUP_AB_TEST=on` in that environment's build. In dev this also splits dev visitors 50/50.

## 16. Production-readiness verdict

## **READY FOR DEV INTEGRATION**

Integration with the real dev backend has started (section 15), and the first steps pass.

**Why:**
- Every High and Critical defect found so far is fixed, including F-21, which blocked every flow B save on the real backend.
- The branch now matches the contract, apart from two documented differences awaiting decisions (D-2, D-12).
- The full browser suite passes except for two failures that are pre-existing on `main`.
- With the switch off, nothing of flow B is exposed, and `/continue` doesn't spend a token.

**Not ready for staging, because:**
1. Flow B after the email link has not been run against dev: it needs an inbox the testers can open, an OTP test number for the claim, and a real continue token ([integration plan](BACKEND_INTEGRATION_TEST_PLAN.md) section 2).
2. No real email has been read.
3. Owner, privacy and backend decisions are open ([OPEN_DECISIONS.md](OPEN_DECISIONS.md)), including consent questions that must be settled before real visitors enter flow B.
4. GTM and GA4 aren't configured ([GTM_GA4_CHECKLIST.md](GTM_GA4_CHECKLIST.md)), and the HubSpot form ID is missing (D-3).
5. The contract isn't in this repo.

**Next steps:**
1. Get an inbox and an OTP test number for dev, then run the rest of the integration plan from `http://localhost:3000`.
2. Make the decisions in OPEN_DECISIONS.md.
3. Configure GTM and GA4, and set the HubSpot form ID in a test build.

Then reassess for **READY FOR STAGING**.
