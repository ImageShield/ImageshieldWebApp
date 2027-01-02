# Sign-up A/B test: events and the `flow` field

**For:** whoever sets up Tag Manager and GA4 for `quiz.imageshield.com`, alongside
[GTM_GA4_HANDOFF.md](GTM_GA4_HANDOFF.md).
**Container:** `GTM-NM7B8G3X`
**Status:** in the code, not yet released. The backend it depends on (saved quiz
answers) is not on production yet.

## The test

Half of everyone who finishes the quiz gets each sign-up flow. The API hands them out in
pairs as the quiz ends (`POST /v1/quiz/flow`), and the flow is kept in that browser, so a
returning visitor gets the same one. If the API doesn't answer within 3 seconds, the
browser picks at random.

| Flow | After the quiz |
|---|---|
| `a` (today's) | name, email and phone on one form → 6-digit code → score |
| `b` (new) | name and email → link in an email to verify it → score → phone → 6-digit code → full report |

The split runs only in a build with `NEXT_PUBLIC_SIGNUP_AB_TEST=on`. Without it every
visitor is in flow a and `flow` is always `"a"` - including visitors whose browser was
put in flow b while the test ran, and anyone opening a `?flow=b` link. Switching the
build variable off is therefore a kill switch; switching it back on returns each
browser to the flow it had.

In a build with the switch on, testers can force a flow with `?flow=a` or `?flow=b` on
any page; the choice is kept. These links are for testing only and should never go to
real visitors. Whether they should work at all in a production build with the switch
on is an open owner decision (see `docs/QA/FLOW_AB_QA_REPORT.md`).

## What changes in the data layer

1. **Every event from `quiz_complete` on carries `flow`**, `"a"` or `"b"`: that one,
   `score_shown`, and the four new events below. It is cleared after each event, like
   the other fields. A new visitor has no flow until the quiz ends, so their `quiz_start`
   and `quiz_answer` events carry none; a returning visitor's do. Don't split those two
   events by flow.
2. **Four new events**, one per step after the quiz. They carry only `flow` and the
   attribution fields (`page_variant`, the `utm_*` fields and click IDs), never a
   name, email, phone number or code. `details_submitted` and `code_verified` are sent
   at most once per browser tab; `email_verified` and `score_preview_shown` at most
   once per saved set of answers, across tabs, so a visitor who opens the preview in a
   second tab is not counted twice.

| Event | Flow | Fires when |
|---|---|---|
| `details_submitted` | a, b | **a:** name, email and phone sent, and the code went out. **b:** name and email sent, and the answers were saved |
| `email_verified` | b | the visitor opened the link in the email (seen by the quiz page) |
| `score_preview_shown` | b | the score is on screen, before the phone number |
| `code_verified` | a, b | the 6-digit code was accepted |

Unchanged: `quiz_complete` is "quiz finished" in both flows, and `score_shown` (the
Lead conversion) still fires only after the code: in flow a when the **full** score
page is on screen, in flow b when the "get the app" screen is, which replaced that page. `score_preview_shown` is deliberately a separate event
so the Lead conversion keeps one meaning across both flows.

Example push:

```js
{ event: "email_verified", flow: "b", page_variant: "v3", utm_source: "google" }
```

## Container changes

- **Data Layer Variable** `DLV - flow` → `flow` (Version 2, no default).
- **Trigger** `CE - quiz funnel`: widen the regex to

  ```
  ^(quiz_start|quiz_answer|quiz_complete|details_submitted|email_verified|score_preview_shown|code_verified)$
  ```

- **Tag** `GA4 - Event - quiz funnel`: add the event parameter `flow` → `{{DLV - flow}}`.
- **GA4**: register `flow` as an event-scoped custom dimension.
- **Lead conversion**: add `flow` to whichever tag(s) fire on `score_shown` as well.

The step-by-step version, with checks in GTM Preview, is
[docs/QA/GTM_GA4_CHECKLIST.md](../QA/GTM_GA4_CHECKLIST.md).

## Reading the result

Funnel exploration, broken down by `flow`:

- a: `quiz_complete` → `details_submitted` → `code_verified` → `score_shown`
- b: `quiz_complete` → `details_submitted` → `email_verified` → `score_preview_shown` → `code_verified` → `score_shown`

Compare `code_verified` (a verified phone) and `score_shown` per `quiz_complete`
between the two flows.
