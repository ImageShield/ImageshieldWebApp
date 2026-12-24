"use client";

import { useState } from "react";
import { type DemoFlow, startDemo } from "@/lib/demo/demo";
import { STEP_PATHS } from "@/lib/funnel";
import { DEMO_CODE_HINT } from "./DemoBanner";

const CHOICES: { flow: DemoFlow; title: string; steps: string }[] = [
  {
    flow: "a",
    title: "Flow A: phone first",
    steps: "Quiz, then name, email and mobile number, the text code, then the full score.",
  },
  {
    flow: "b",
    title: "Flow B: email first",
    steps:
      "Quiz, then name and email, the verification email, a locked preview of the score, then the mobile number and the text code for the full report.",
  },
];

/** The two ways into the demo. Each starts it fresh and opens the quiz with a full load. */
export function DemoStart() {
  const [failed, setFailed] = useState(false);

  function begin(flow: DemoFlow) {
    if (!startDemo(flow)) {
      setFailed(true);
      return;
    }
    window.location.assign(STEP_PATHS.quiz);
  }

  return (
    <div className="mt-10 flex flex-col gap-4">
      {CHOICES.map(({ flow, title, steps }) => (
        <button
          key={flow}
          type="button"
          onClick={() => begin(flow)}
          className="rounded-2xl border border-line-card bg-canvas p-5 text-left shadow-[0_2px_10px_rgba(56,14,153,0.08)] transition-colors hover:border-brand-bright focus-visible:border-brand-bright"
        >
          <span className="block text-lg font-bold text-ink">{title}</span>
          <span className="mt-1 block text-sm leading-[21px] text-ink-body">{steps}</span>
          <span className="mt-4 inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-ink-inverse">
            Start this demo
          </span>
        </button>
      ))}

      {failed ? (
        <p role="alert" className="text-sm text-danger">
          This browser won&apos;t let the demo keep its place. Allow site data for this
          page, or try another browser.
        </p>
      ) : null}

      <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-[21px] text-ink-body">
        <li>
          Any mobile number works. The text code is always{" "}
          <span className="font-mono font-bold">{DEMO_CODE_HINT}</span>.
        </li>
        <li>
          Emails and texts the real service would send appear in the demo inbox, linked
          from the yellow strip at the top of every page.
        </li>
        <li>
          The score and its insights are sample data, the same for every run. Nothing you
          enter leaves this browser: no account is made, nothing is emailed or texted, and
          nothing is counted in analytics.
        </li>
        <li>Starting a demo clears any quiz already in progress in this browser.</li>
      </ul>
    </div>
  );
}
