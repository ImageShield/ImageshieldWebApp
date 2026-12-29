"use client";

import { demoFlow, inDemo, setDemoFlow } from "./demo/demo";

/**
 * Which sign-up flow this browser is in, for the 50/50 test.
 *
 *   a   today's flow: name, email, phone and the code, then the score.
 *   b   name and email, a link to verify the email, the score, then the phone and the
 *       code to see the rest (WEB-CONTRACT-2026-12-23-SAVED-QUIZ-ANSWERS).
 *
 * Picked at random on a browser's first visit and kept in localStorage, so a visitor
 * who comes back gets the same flow - and so the email link, which a phone may open in
 * another browser, comes back to a page that is still in flow b. Only `a` or `b` is ever
 * stored.
 *
 * `?flow=a` and `?flow=b` force one, for testing, and the forced one is kept: the
 * parameter is gone by the next screen. Never put either in a link sent to people - it
 * would move them out of the group chance put them in.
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
 * BY LINK ONLY. "link" runs no split: everyone is in flow a except a browser that opened
 * `?flow=b` (or marketing's continue link) while the switch was on "link", until it opens
 * `?flow=a`. That is kept under its own key, so a browser the 50/50 once put in flow b is
 * in flow a, and keeps its assignment for when the split is "on" again. It is not access
 * control: anyone who has or guesses the link gets flow b.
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

/** Whether flow b is open to those sent a link to it, and to nobody by chance. */
function linkOnly(): boolean {
  return process.env.NEXT_PUBLIC_SIGNUP_AB_TEST?.trim().toLowerCase() === "link";
}

/** Whether any browser can be in flow b in this build: the split, the link, or a demo. */
export function flowBAvailable(): boolean {
  return splitRunning() || linkOnly();
}

const KEY = "imageshield.flow.v1";
/** Set for a browser that came by a flow b link while the switch was on "link". */
const LINK_KEY = "imageshield.flow-link.v1";

const isFlow = (value: unknown): value is Flow => value === "a" || value === "b";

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

/** Whether the URL forces a flow. Case and surrounding space are ignored. */
export function forcedFlow(search: string): Flow | null {
  const value = new URLSearchParams(search).get("flow")?.trim().toLowerCase();
  return isFlow(value) ? value : null;
}

/** The flow with the switch on "link": `b` only if a link put it there and it was kept. */
function linkedFlow(search: string): Flow {
  const forced = forcedFlow(search);
  try {
    if (forced === "a") window.localStorage.removeItem(LINK_KEY);
    if (forced === "b") window.localStorage.setItem(LINK_KEY, "b");
    return window.localStorage.getItem(LINK_KEY) === "b" ? "b" : "a";
  } catch {
    return "a";
  }
}

/**
 * This browser's flow. With the switch on "link", see `linkedFlow`. Else `a` with the split off or without localStorage. With it
 * running: the address bar's `?flow=` wins and replaces what is stored, then what is
 * stored, then a fresh 50/50 pick - and `b` only if it could be stored. Server render
 * has no storage and gets `a`, which no screen acts on: every caller runs in an effect,
 * an event handler or a client snapshot.
 */
export function currentFlow(
  search: string = typeof window === "undefined" ? "" : window.location.search,
  random: () => number = Math.random,
): Flow {
  if (typeof window === "undefined") return "a";
  /* A demo shows the flow it was started for, and stores nothing of a visitor's own. */
  const demo = demoFlow();
  if (demo !== null) return demo;
  if (linkOnly()) return linkedFlow(search);
  if (!splitRunning()) return "a";
  const stored = readStored();
  if (stored === "unavailable") return "a";
  const forced = forcedFlow(search);
  if (forced !== null) {
    if (stored === forced) return forced;
    return store(forced) ? forced : "a";
  }
  if (stored !== null) return stored;
  const picked: Flow = random() < 0.5 ? "a" : "b";
  return store(picked) ? picked : "a";
}

/**
 * Puts this browser in flow b for marketing's continue link (contract §7), which must
 * work on any browser or device - including one that was given flow a, or never saw
 * the quiz. False with the switch off (the kill switch holds: flow b's screens hand
 * over to flow a) or when the choice can't be stored.
 */
export function joinFlowB(): boolean {
  if (typeof window === "undefined" || !flowBAvailable()) return false;
  if (inDemo()) return setDemoFlow("b");
  if (linkOnly()) return linkedFlow("?flow=b") === "b";
  if (readStored() === "unavailable") return false;
  return store("b");
}
