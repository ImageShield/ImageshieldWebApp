"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { endDemo } from "@/lib/demo/demo";
import { useDemoDbRaw, useDemoFlow } from "@/lib/demo/use-in-demo";

/** The code every demo text message carries. Kept in step with demo-api's DEMO_OTP_CODE. */
export const DEMO_CODE_HINT = "123456";

const FLOW_NAME = { a: "Flow A: phone first", b: "Flow B: email first" } as const;

function messageCount(raw: string): number {
  if (raw === "") return 0;
  try {
    const outbox = (JSON.parse(raw) as { outbox?: unknown }).outbox;
    return Array.isArray(outbox) ? outbox.length : 0;
  } catch {
    return 0;
  }
}

/**
 * The strip across the top of every page while a demo runs: says it is sample data,
 * gives the text-message code, opens the demo inbox and leaves the demo. The cross hides
 * the strip without leaving the demo; reloading the page brings it back.
 *
 * Renders nothing outside a demo - on the server, while hydrating, and for every real
 * visitor - so no real page changes by so much as a pixel. In the flow above the page
 * rather than laid over it: each screen's header sits inside its own <main>, and a strip
 * laid over the top would cover it.
 */
export function DemoBanner() {
  const flow = useDemoFlow();
  const raw = useDemoDbRaw();
  const messages = useMemo(() => messageCount(raw), [raw]);
  const [closed, setClosed] = useState(false);

  if (flow === null || closed) return null;

  function leave() {
    endDemo();
    /* A full load, so no screen keeps sample data it had already read. */
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load on purpose
    window.location.assign("/");
  }

  return (
    <div
      role="region"
      aria-label="Demo mode"
      className="relative z-40 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-warning px-12 py-2 text-xs leading-5 text-ink"
    >
      <p>
        <strong className="font-bold">Demo</strong> · sample data, nothing is sent ·{" "}
        {FLOW_NAME[flow]}
      </p>
      <p>
        Text code <span className="font-mono font-bold tracking-wider">{DEMO_CODE_HINT}</span>
      </p>
      <Link
        href="/demo/inbox"
        target="_blank"
        className="font-semibold underline underline-offset-2"
      >
        Demo inbox{messages > 0 ? ` (${String(messages)})` : ""}
      </Link>
      <Link href="/demo" className="font-semibold underline underline-offset-2">
        Restart
      </Link>
      <button
        type="button"
        onClick={leave}
        className="rounded-full bg-ink px-3 py-0.5 font-semibold text-ink-inverse hover:bg-ink-soft"
      >
        Exit demo
      </button>
      <button
        type="button"
        onClick={() => setClosed(true)}
        aria-label="Close demo banner"
        className="absolute top-1/2 right-3 flex size-8 -translate-y-1/2 items-center justify-center rounded-full hover:bg-ink/10"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
          <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
