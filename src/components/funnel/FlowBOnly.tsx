"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import { currentFlow } from "@/lib/flow";
import { STEP_PATHS } from "@/lib/funnel";

/*
 * Flow b's own screens (/email, /check-email, /preview) run only for a browser in flow
 * b. Anyone else - the switch is off, the browser is in flow a, or it can't keep flow
 * b's place in storage - is handed to flow a's details step, which takes it from there
 * (back to the quiz if its answers are incomplete). Nothing of the screen mounts first,
 * so none of its effects - no saved-answers call - runs (QA F-01).
 *
 * The server can't know the flow, so it renders nothing and the client fills in.
 * These screens are personal and kept out of search, so the empty first paint costs
 * nothing.
 */

/* localStorage has no change event for this tab; the flow is read on every render. */
const subscribe = () => () => {};
const inFlowB = () => currentFlow() === "b";
const notOnServer = () => false;

export function FlowBOnly({ children }: { children: ReactNode }) {
  const router = useRouter();
  const allowed = useSyncExternalStore(subscribe, inFlowB, notOnServer);
  useEffect(() => {
    if (!inFlowB()) router.replace(STEP_PATHS.details);
  }, [router]);
  return allowed ? <>{children}</> : null;
}
