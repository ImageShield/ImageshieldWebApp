# Flow A/B sign-up test: GTM and GA4 configuration checklist

| | |
|---|---|
| **For** | Whoever manages GTM container `GTM-NM7B8G3X` and the quiz's GA4 property |
| **Background** | [SIGNUP_AB_TEST_EVENTS.md](../quiz-analytics/SIGNUP_AB_TEST_EVENTS.md) (what the site sends) and [GTM_GA4_HANDOFF.md](../quiz-analytics/GTM_GA4_HANDOFF.md) (the existing setup this extends) |
| **Status** | Nothing configured yet. The site code is ready on `feat/quiz-flow-b-ab-testing`, but not released. |

Configure the container **before** the switch goes on anywhere real visitors can reach. GA4 custom dimensions aren't retroactive: an event that arrives before its dimension exists is never broken down by flow.

## What the site sends

Every funnel event from `quiz_complete` on carries `flow` (`"a"` or `"b"`). That covers `quiz_complete`, `score_shown` and the four new step events. A new visitor gets a flow only as the quiz ends, so their `quiz_start` and `quiz_answer` carry none (a forced `?flow=` run does). The site clears `flow` after each push, like the other fields.

| Event | Flow | Counted |
|---|---|---|
| `details_submitted` | a, b | once per tab |
| `email_verified` | b | **once per saved code**, across tabs (since `e28baea`) |
| `score_preview_shown` | b | **once per saved code**, across tabs (since `e28baea`) |
| `code_verified` | a, b | once per tab |

No step event carries a name, email, phone number or resume code. With analytics consent refused, the site sends nothing, so **both arms are measured only among visitors who accepted analytics.**

## 1. Tag Manager

| ✓ | Step | Detail |
|---|---|---|
| ☐ | 1.1 Variable | Data Layer Variable `DLV - flow` → name `flow`, Version 2, no default value |
| ☐ | 1.2 Trigger | `CE - quiz funnel`: widen the event-name regex to `^(quiz_start\|quiz_answer\|quiz_complete\|details_submitted\|email_verified\|score_preview_shown\|code_verified)$` (in GTM, type it without the backslashes) |
| ☐ | 1.3 Funnel tag | `GA4 - Event - quiz funnel`: add the event parameter `flow` → `{{DLV - flow}}` |
| ☐ | 1.4 Lead tag(s) | Find every tag fired by `score_shown`, the Lead conversion (GA4, and any Ads or Meta tag that uses it), and add `flow` → `{{DLV - flow}}` where the tag supports parameters. The repo doesn't record which tags these are. |
| ☐ | 1.5 Consent | The new events go through the same tags, so the existing consent requirement still applies (`analytics_storage` on the GA4 tags, handoff step 6a). Add no new tag without it. |
| ☐ | 1.6 Scope | Don't add `DLV - flow` to the Google tag's shared settings, and don't attach Ads, Meta or HubSpot tags to `CE - quiz funnel` (handoff rule). |
| ☐ | 1.7 Version | Publish as a named container version, e.g. "Sign-up A/B: flow parameter + step events", so it can be rolled back. |

## 2. GA4

| ✓ | Step | Detail |
|---|---|---|
| ☐ | 2.1 Custom dimension | Admin → Data display → Custom definitions → Create: name `flow`, scope **Event**, event parameter `flow`. Do it **before** the switch goes on. |
| ☐ | 2.2 Key events | Decide whether `code_verified` should also be a key event (the primary-metric decision below). `quiz_complete` stays as it is. |
| ☐ | 2.3 Exploration, flow A | Funnel: `quiz_complete` → `details_submitted` → `code_verified` → `score_shown`, filtered to `flow = a` |
| ☐ | 2.4 Exploration, flow B | Funnel: `quiz_complete` → `details_submitted` → `email_verified` → `score_preview_shown` → `code_verified` → `score_shown`, filtered to `flow = b` |
| ☐ | 2.5 Comparison | Free-form table, rows `flow`, values: event counts of `quiz_complete`, `code_verified`, `score_shown`, plus rates per `quiz_complete` |
| ☐ | 2.6 Retention | Check the data retention setting covers the planned length of the test |

## 3. Decisions to make before launch

| ✓ | Decision | Notes |
|---|---|---|
| ☐ | **Primary metric** | `code_verified` (verified phone) or `score_shown` (full score, the Lead) per `quiz_complete`. Fix this before launch, not after looking at the data. |
| ☐ | Sample size and duration | From the current `quiz_complete` volume and the smallest lift worth detecting |
| ☐ | Consent bias | Both arms count only consenting visitors. State this in the readout. |
| ☐ | Stop rule | What result, or what problem, ends the test early. The kill switch is the build variable `NEXT_PUBLIC_SIGNUP_AB_TEST` (rebuild without it) |

## 4. Verify in GTM Preview (on a switch-on test build, never on production)

Use the test build agreed in [BACKEND_INTEGRATION_TEST_PLAN.md](BACKEND_INTEGRATION_TEST_PLAN.md) section 3. Add `?flow=a` or `?flow=b` to force a flow.

| ✓ | Check | Expected |
|---|---|---|
| ☐ | 4.1 Flow A run | `quiz_start`, `quiz_answer` ×n, `quiz_complete`, `details_submitted`, `code_verified`, `score_shown`, all with `flow = a` |
| ☐ | 4.2 Flow B run | `quiz_start`, `quiz_answer` ×n, `quiz_complete`, `details_submitted`, `email_verified`, `score_preview_shown`, `code_verified`, `score_shown`, all with `flow = b` |
| ☐ | 4.3 Cleared | The unnamed Message after each event shows `DLV - flow` as *undefined* |
| ☐ | 4.4 Second tab | Opening `/preview` again in another tab sends no second `email_verified` or `score_preview_shown` |
| ☐ | 4.5 No PII | No event or parameter holds a name, email, phone or resume code (check the Data Layer tab) |
| ☐ | 4.6 Consent refused | Nothing is sent after "Reject all" |
| ☐ | 4.7 GA4 DebugView | The same events arrive with the `flow` parameter |
| ☐ | 4.8 Kill switch | On a switch-**off** build every event says `flow = a`, even in a browser that had `b` stored |

## 5. After launch

- Watch the first day for a split far from 50/50. Some drift is expected, because only consenting visitors are counted.
- Look for events with no `flow`. Only `quiz_start` and `quiz_answer` should lack it, for new visitors. If any other event does, a tag is reading a stale variable.
