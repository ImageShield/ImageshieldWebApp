"use client";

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
 * THE SWITCH. The random split runs only when `NEXT_PUBLIC_SIGNUP_AB_TEST` is "on" at
 * build time. Off (or unset), every visitor is in flow a and nothing is stored for
 * them, so switching the test on later still splits them fresh; `?flow=b` works either
 * way, for testing. It is off by default because flow b depends on backend routes
 * (`/v1/quiz/saved-answers/*`) that must be live before any real visitor is sent there
 * - and a push to main deploys to production.
 */
export type Flow = "a" | "b";

/** Whether the 50/50 split is running. Read at build time, like every NEXT_PUBLIC_ value. */
export function splitRunning(): boolean {
  return process.env.NEXT_PUBLIC_SIGNUP_AB_TEST?.trim().toLowerCase() === "on";
}

const KEY = "imageshield.flow.v1";

/* Holds the flow when localStorage can't (private mode, quota), for this page's life. */
let inMemory: Flow | null = null;

const isFlow = (value: unknown): value is Flow => value === "a" || value === "b";

function readStored(): Flow | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return isFlow(value) ? value : null;
  } catch {
    // Unavailable: what this page held, if anything.
    return inMemory;
  }
}

function store(flow: Flow): void {
  inMemory = flow;
  try {
    window.localStorage.setItem(KEY, flow);
  } catch {
    // The flow holds for this page only; a reload may pick again.
  }
}

/** `?flow=a|b`, case-insensitive, or null. */
export function forcedFlow(search: string): Flow | null {
  const value = new URLSearchParams(search).get("flow")?.trim().toLowerCase();
  return isFlow(value) ? value : null;
}

/**
 * This browser's flow, assigning one if it has none and the split is running. The
 * address bar's `?flow=` wins and replaces what is stored. Server render has no storage
 * and gets `a`, which no screen acts on: every caller runs in an effect or an event
 * handler.
 */
export function currentFlow(
  search: string = typeof window === "undefined" ? "" : window.location.search,
  random: () => number = Math.random,
): Flow {
  if (typeof window === "undefined") return "a";
  const forced = forcedFlow(search);
  if (forced !== null) {
    if (readStored() !== forced) store(forced);
    return forced;
  }
  const stored = readStored();
  if (stored !== null) return stored;
  if (!splitRunning()) return "a";
  const picked: Flow = random() < 0.5 ? "a" : "b";
  store(picked);
  return picked;
}
