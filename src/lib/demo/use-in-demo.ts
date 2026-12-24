"use client";

import { useSyncExternalStore } from "react";
import { DEMO_DB_KEY, DEMO_EVENT, type DemoFlow, demoFlow, inDemo } from "./demo";

/* The flag changes in this tab through DEMO_EVENT and in another through `storage`. */
function subscribe(onChange: () => void): () => void {
  window.addEventListener(DEMO_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(DEMO_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

const notOnServer = () => false;

/** Whether this browser is in demo mode. False on the server and while hydrating. */
export function useInDemo(): boolean {
  return useSyncExternalStore(subscribe, inDemo, notOnServer);
}

/** The flow a running demo shows, or null. */
export function useDemoFlow(): DemoFlow | null {
  return useSyncExternalStore(subscribe, demoFlow, () => null);
}

/* The raw record is the snapshot: a string compares equal while nothing changed, where
   a freshly parsed array never would. */
const rawDb = () => {
  try {
    return window.localStorage.getItem(DEMO_DB_KEY) ?? "";
  } catch {
    return "";
  }
};

/** The sample API's records as stored, re-read whenever they change. "" on the server. */
export function useDemoDbRaw(): string {
  return useSyncExternalStore(subscribe, rawDb, () => "");
}
