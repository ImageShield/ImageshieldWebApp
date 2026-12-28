"use client";

import { demoFlow, inDemo, setDemoFlow } from "./demo/demo";

/**
 * Which sign-up flow this browser is in, for the 50/50 test.
 *
 *   a   today's flow: name, email, phone and the code, then the score.
 *   b   name and email, a link to verify the email, the score, then the phone and the
 *       code to see the rest (WEB-CONTRACT-2026-12-23-SAVED-QUIZ-ANSWERS).
 *
 * The API hands it out when the visitor finishes the quiz (contract §0; `assignFlow` in
 * ./flow-assign.ts), and it is kept in localStorage, so a visitor who comes back gets
 * the same flow. Until then the browser has no flow: the quiz is the same in both.
 * Only `a` or `b` is ever stored.
 *
 * `?flow=a` and `?flow=b` force one, for testing, and the forced one is kept: the
 * parameter is gone by the next screen. That it was forced is kept too, because a
 * tester's flow must not reach HubSpot (`countedFlow`). Never put either in a link sent
 * to people - it would move them out of the group they were given.
 *
 * THE SWITCH. Flow b exists only when `NEXT_PUBLIC_SIGNUP_AB_TEST` is "on" at build
 * time. Off (or unset) is a kill switch: every visitor is in flow a, whatever their
 * browser stored while the test ran and whatever `?flow=` says (QA F-01). What is
 * stored is left alone, so switching the test back on returns each visitor to their
 * own flow, and nothing is stored for new visitors, so they are split fresh. It is off
 * by default because flow b depends on backend routes (`/v1/quiz/saved-answers/*`)
 * that must be live before any real visitor is sent there - and a push to main
 * deploys to production. Testing flow b therefore needs a build with the switch on.
 *
 * NO STORAGE, NO FLOW B. Flow b keeps its place (the resume code) in localStorage. A
 * browser that can't keep this flow in localStorage can't keep that either, so it is
 * in flow a rather than one that dead-ends after the email (QA F-06).
 */
export type Flow = "a" | "b";

/**
 * Whether the 50/50 split is running. Read at build time, like every NEXT_PUBLIC_ value -
 * or in demo mode (./demo/demo.ts), where the flow is the one the demo shows and flow b's
 * screens work whatever the switch says, because nothing they call leaves the browser.
 */
export function splitRunning(): boolean {
  return process.env.NEXT_PUBLIC_SIGNUP_AB_TEST?.trim().toLowerCase() === "on" || inDemo();
}

const KEY = "imageshield.flow.v1";
/** "1" once `?flow=` has forced this browser's flow. */
const FORCED_KEY = "imageshield.flow.forced.v1";

export const isFlow = (value: unknown): value is Flow => value === "a" || value === "b";

/** What is stored: a flow, nothing, or `unavailable` when localStorage refuses to be read. */
function readStored(): Flow | null | "unavailable" {
  try {
    const value = window.localStorage.getItem(KEY);
    return isFlow(value) ? value : null;
  } catch {
    return "unavailable";
  }
}

/** Stores the flow and reads it back: true only if it will still be there next screen. */
function store(flow: Flow): boolean {
  try {
    window.localStorage.setItem(KEY, flow);
    return window.localStorage.getItem(KEY) === flow;
  } catch {
    return false;
  }
}

/** Whether localStorage takes a write at all, tried on a throwaway key. */
function canStore(): boolean {
  try {
    window.localStorage.setItem(`${KEY}.probe`, "1");
    window.localStorage.removeItem(`${KEY}.probe`);
    return true;
  } catch {
    return false;
  }
}

/** Whether the URL forces a flow. Case and surrounding space are ignored. */
export function forcedFlow(search: string): Flow | null {
  const value = new URLSearchParams(search).get("flow")?.trim().toLowerCase();
  return isFlow(value) ? value : null;
}

/**
 * This browser's flow, or null while it has none: the split is running and the visitor
 * hasn't finished the quiz. Always `a` with the split off or without a localStorage that
 * works. With it running, the address bar's `?flow=` wins and replaces what is stored.
 */
export function knownFlow(
  search: string = typeof window === "undefined" ? "" : window.location.search,
): Flow | null {
  if (typeof window === "undefined") return "a";
  /* A demo shows the flow it was started for, and stores nothing of a visitor's own. */
  const demo = demoFlow();
  if (demo !== null) return demo;
  if (!splitRunning()) return "a";
  const stored = readStored();
  if (stored === "unavailable") return "a";
  const forced = forcedFlow(search);
  if (forced !== null) {
    if (stored !== forced && !store(forced)) return "a";
    markForced();
    return forced;
  }
  if (stored !== null) return stored;
  return canStore() ? null : "a";
}

/**
 * The flow whose screens to show. A browser that has none yet is shown flow a's, and
 * nothing is stored for it. Server render has no storage and gets `a`, which no screen
 * acts on: every caller runs in an effect, an event handler or a client snapshot.
 */
export function currentFlow(search?: string): Flow {
  return knownFlow(search) ?? "a";
}

/** Keeps the flow this browser was given. `a` if it can't be kept (see above). */
export function keepFlow(flow: Flow): Flow {
  return store(flow) ? flow : "a";
}

function markForced(): void {
  try {
    window.localStorage.setItem(FORCED_KEY, "1");
  } catch {
    // The flow itself was stored; only the mark is missing.
  }
}

/**
 * The flow to report to our API and HubSpot: the one this browser was given and keeps.
 * Null for a visitor outside the test - none given yet, the split off, a demo, nothing
 * can be stored - and for a flow forced with `?flow=`, which is testing (contract §0).
 */
export function countedFlow(): Flow | null {
  if (typeof window === "undefined" || inDemo() || !splitRunning()) return null;
  const flow = knownFlow();
  try {
    if (flow === null || window.localStorage.getItem(FORCED_KEY) === "1") return null;
    return window.localStorage.getItem(KEY) === flow ? flow : null;
  } catch {
    return null;
  }
}

/**
 * Puts this browser in flow b for marketing's continue link (contract §7), which must
 * work on any browser or device - including one that was given flow a, or never saw
 * the quiz. False with the split off (the kill switch holds: flow b's screens hand
 * over to flow a) or when the choice can't be stored.
 */
export function joinFlowB(): boolean {
  if (typeof window === "undefined" || !splitRunning()) return false;
  if (inDemo()) return setDemoFlow("b");
  if (readStored() === "unavailable") return false;
  return store("b");
}
