"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { type DemoMessage, verifyDemoEmail } from "@/lib/demo/demo-api";
import { useDemoDbRaw, useInDemo } from "@/lib/demo/use-in-demo";
import { FLOW_B_PATHS } from "@/lib/funnel";

function outboxOf(raw: string): DemoMessage[] {
  if (raw === "") return [];
  try {
    const outbox = (JSON.parse(raw) as { outbox?: unknown }).outbox;
    return Array.isArray(outbox) ? (outbox as DemoMessage[]) : [];
  } catch {
    return [];
  }
}

const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

const CARD = "rounded-2xl bg-canvas p-5 shadow-[0_2px_10px_rgba(56,14,153,0.08)]";
const META = "text-xs text-ink-muted";
const BUTTON =
  "mt-3 inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold transition-colors";

/**
 * What the real service would have emailed or texted during this demo, newest first.
 * Nothing was sent: these are the sample API's records, shown so a demo can click the
 * links an inbox would hold. Updates by itself as the demo tab adds to it.
 */
export function DemoInbox() {
  const demo = useInDemo();
  const raw = useDemoDbRaw();
  const messages = useMemo(() => outboxOf(raw), [raw]);
  const [opened, setOpened] = useState<Record<string, "verified" | "expired">>({});

  if (!demo) {
    return (
      <p className="mt-10 text-sm text-ink-body">
        No demo is running in this browser.{" "}
        <Link href="/demo" className="font-semibold text-brand underline underline-offset-2">
          Start one
        </Link>
        .
      </p>
    );
  }

  if (messages.length === 0) {
    return (
      <p className={`mt-10 text-center text-sm text-ink-muted ${CARD}`}>
        Nothing yet. Texts arrive when a mobile number is entered, emails when flow B&apos;s
        email step is done.
      </p>
    );
  }

  return (
    <ul className="mt-10 flex flex-col gap-3">
      {messages.map((m) => (
        <li key={`${m.kind}-${String(m.at)}-${"token" in m ? m.token : m.to}`} className={CARD}>
          {m.kind === "sms" ? (
            <>
              <p className={META}>
                Text message to <b>{m.to}</b> · {time(m.at)}
              </p>
              <p className="mt-1 text-base font-bold text-ink">
                Your ImageShield code is{" "}
                <span className="font-mono tracking-[0.15em] text-brand-bright">{m.code}</span>
              </p>
            </>
          ) : m.kind === "verify" ? (
            <>
              <p className={META}>
                Email to <b>{m.to}</b> · {time(m.at)}
              </p>
              <p className="mt-1 text-base font-bold text-ink">
                Verify your email address for ImageShield
              </p>
              {opened[m.token] === undefined ? (
                <button
                  type="button"
                  onClick={() =>
                    setOpened((was) => ({ ...was, [m.token]: verifyDemoEmail(m.token) }))
                  }
                  className={`${BUTTON} bg-brand text-ink-inverse hover:bg-cta`}
                >
                  Verify my email address
                </button>
              ) : (
                <p role="status" className="mt-3 text-sm text-ink-body">
                  {opened[m.token] === "verified"
                    ? "Email verified. Go back to the page where you took the quiz to see your score."
                    : "This link has expired. Go back to the quiz page to get a new one."}{" "}
                  <Link
                    href={FLOW_B_PATHS.checkEmail}
                    className="font-semibold text-brand underline underline-offset-2"
                  >
                    Back to the quiz
                  </Link>
                </p>
              )}
            </>
          ) : (
            <>
              <p className={META}>
                Follow-up email to <b>{m.to}</b> · {time(m.at)} · the link works once
              </p>
              <p className="mt-1 text-base font-bold text-ink">Come back and finish</p>
              <a
                href={`${FLOW_B_PATHS.continue}?t=${m.token}`}
                target="_blank"
                rel="noreferrer"
                className={`${BUTTON} border-[1.5px] border-brand-bright text-brand hover:bg-canvas-tint`}
              >
                Continue
              </a>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
