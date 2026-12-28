"use client";

import { useEffect } from "react";
import { currentFlow } from "@/lib/flow";

/**
 * Honours `?flow=` on whichever page a visit starts. Everyone else gets their flow when
 * they finish the quiz (`lib/flow-assign.ts`). Renders nothing. Mounted from the root layout beside
 * `AttributionCapture`, for the same reason: the first screen is not always `/quiz`.
 */
export function FlowCapture() {
  useEffect(() => {
    currentFlow();
  }, []);
  return null;
}
