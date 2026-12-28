/**
 * Demo mode: the whole funnel, both flows, with every API call answered inside this
 * browser and nothing sent anywhere - for showing the product while the real API is
 * unavailable, on the live site, without touching a real visitor.
 *
 * OFF UNLESS SOMEONE OPENS /demo. Nothing else turns it on: no URL parameter, no build
 * switch. A browser that never visits /demo never has the flag, so every check below
 * is `false` for it and the funnel runs exactly as it did before this file existed.
 *
 * ON, IT ISOLATES. With the flag set:
 *   - every API request goes to `demo-api` (sample data, kept in this browser's
 *     localStorage) instead of the network - see `apiFetch`;
 *   - analytics, the tracking scripts and HubSpot send nothing;
 *   - the share button, which needs the real API on the server, is hidden;
 *   - a banner on every page says it is a demo, with the way out.
 *
 * Starting or leaving the demo clears this browser's quiz in progress, its saved
 * answers and its session, so no demo token ever reaches the real API and no real
 * session is shown sample data. Both reload the page, which also drops any quiz
 * definition a screen had cached from the real API.
 *
 * Imports nothing from the funnel but the session store, which imports nothing: flow,
 * analytics and the api client import this.
 */

import { clearSession } from "../browser-session";

export type DemoFlow = "a" | "b";

type DemoFlag = { flow: DemoFlow; startedAt: number };

const KEY = "imageshield.demo.v1";
/** The sample API's records. Owned by `demo-api`; named here so leaving can clear it. */
export const DEMO_DB_KEY = "imageshield.demo.db.v1";
/** Fired on this window when the flag or the sample API's records change. */
export const DEMO_EVENT = "imageshield:demo";

/** What a demo run leaves behind, and what a real run left before it. */
const LOCAL_KEYS = [
  KEY,
  DEMO_DB_KEY,
  "imageshield.saved-answers.v1",
  "imageshield.flow.v1",
  "imageshield.flow.forced.v1",
  "imageshield.visit.v1",
];
const SESSION_KEYS = [
  "imageshield.funnel.v1",
  "imageshield.session.v1",
  "imageshield.analytics.v1",
];

function readFlag(): DemoFlag | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return null;
    const value = JSON.parse(raw) as Partial<DemoFlag>;
    return value.flow === "a" || value.flow === "b"
      ? { flow: value.flow, startedAt: Number(value.startedAt) || 0 }
      : null;
  } catch {
    return null;
  }
}

/** Whether this browser is in demo mode. Always false on the server. */
export function inDemo(): boolean {
  if (typeof window === "undefined") return false;
  return readFlag() !== null;
}

/** The flow the demo is showing, or null outside a demo. */
export function demoFlow(): DemoFlow | null {
  if (typeof window === "undefined") return null;
  return readFlag()?.flow ?? null;
}

export function notifyDemo(): void {
  window.dispatchEvent(new Event(DEMO_EVENT));
}

/** Moves a running demo to another flow (marketing's continue link is a flow b page). */
export function setDemoFlow(flow: DemoFlow): boolean {
  const flag = readFlag();
  if (flag === null) return false;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...flag, flow }));
  } catch {
    return false;
  }
  notifyDemo();
  return readFlag()?.flow === flow;
}

function clearRunState(): void {
  /* The tokens are held in memory as well as in sessionStorage. */
  clearSession();
  for (const key of LOCAL_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Nothing to clear.
    }
  }
  for (const key of SESSION_KEYS) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // Nothing to clear.
    }
  }
}

/** Starts a fresh demo of one flow. False when localStorage refuses the flag. */
export function startDemo(flow: DemoFlow, now: number = Date.now()): boolean {
  clearRunState();
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ flow, startedAt: now }));
  } catch {
    return false;
  }
  notifyDemo();
  return readFlag()?.flow === flow;
}

/** Leaves the demo and everything it stored. */
export function endDemo(): void {
  clearRunState();
  notifyDemo();
}

/**
 * The API's `fetch`. Outside a demo it is `fetch`, called at the moment of the request,
 * unchanged. In a demo the request never leaves the browser: the sample API answers
 * it, loaded only then so no visitor downloads it otherwise.
 */
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!inDemo()) return fetch(url, init);
  const { demoFetch } = await import("./demo-api");
  return demoFetch(url, init);
}
