"use client";

import { useEffect } from "react";
import { currentFlow } from "@/lib/flow";

/**
 * Puts the browser in a flow (a or b) on its first visit, whichever page that is, and
 * honours `?flow=` on any page. Renders nothing. Mounted from the root layout beside
 * `AttributionCapture`, for the same reason: the first screen is not always `/quiz`.
 */
export function FlowCapture() {
  useEffect(() => {
    currentFlow();
  }, []);
  return null;
}
