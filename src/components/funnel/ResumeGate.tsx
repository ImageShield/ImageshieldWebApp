"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { ShieldMark } from "@/components/ShieldMark";
import { FLOW_B_PATHS } from "@/lib/funnel";
import { writeFunnel } from "@/lib/funnel-state";
import {
  checkSaved,
  dropSaved,
  noteEmailVerified,
  savedAnswersInPlay,
} from "@/lib/saved-answers";
import { invalidateQuizDefinition } from "@/lib/use-quiz-definition";

type Stage = "idle" | "unverified" | "ready" | "dismissed";

/* Nothing outside this component changes the code while it is mounted, so there is
   nothing to subscribe to: the snapshot is re-read on every render. */
const subscribe = () => () => {};
const hasCodeSnapshot = () => savedAnswersInPlay() !== null;
const noCodeOnServer = () => false;

/**
 * Flow b, a visitor arriving with a resume code in this browser: "Continue where you
 * left off" or "Start again" (design §6.3), in front of the quiz.
 *
 * The prompt shows nothing from the quiz - no score, answers, date or address: the code
 * is in localStorage, and the next person on a shared computer would see it too.
 *
 *   unverified   Continue goes to "Check your email"
 *   ready        Continue goes to the score
 *   retake/gone  the code is dropped and the quiz starts; no prompt
 *
 * Start again drops the code and the answers in this tab and shows what is underneath;
 * the saved answers expire on their own.
 *
 * `hold` keeps the children unmounted while the code is checked - for the questions
 * screen, whose first render counts a quiz start. The intro renders through it: it is
 * static, and replacing it a moment later costs less than holding its first paint.
 */
export function ResumeGate({ children, hold = false }: { children: ReactNode; hold?: boolean }) {
  const router = useRouter();
  const hasCode = useSyncExternalStore(subscribe, hasCodeSnapshot, noCodeOnServer);
  const [stage, setStage] = useState<Stage>("idle");

  useEffect(() => {
    if (!hasCode || stage !== "idle") return;
    const saved = savedAnswersInPlay();
    if (saved === null) return;
    /* No "checking" state set here: the stage is this effect's dependency, so setting
       it ran the cleanup and the answer was thrown away - the gate held a blank page
       for good (QA F-02). "idle" already holds the page while the check runs. */
    let live = true;
    Promise.resolve()
      .then(() => (live ? checkSaved(saved.code) : null))
      .then((result) => {
        if (!live || result === null) return;
        /* Couldn't ask (offline): offer to continue all the same - "Check your
           email" asks again, and sends them on from whatever it hears. */
        if (!result.ok || result.status === "unverified") return setStage("unverified");
        if (result.status === "ready") {
          noteEmailVerified(saved);
          return setStage("ready");
        }
        dropSaved();
        if (result.status === "retake") invalidateQuizDefinition();
        setStage("dismissed");
      });
    return () => {
      live = false;
    };
  }, [hasCode, stage]);

  if (stage === "unverified" || stage === "ready") {
    return (
      <div className="mx-auto flex w-full max-w-[536px] flex-col items-start px-5 pt-16 pb-24 sm:pt-24 lg:pt-[199px]">
        <ShieldMark monotone className="w-[37px] text-brand" />
        <h1 className="mt-7 text-2xl leading-9 font-bold text-ink-soft">Welcome back</h1>
        <p className="mt-[18px] text-base leading-6 text-black/80">
          You started your Likeness Health Score on this device. Pick up where you left
          off, or start the quiz again.
        </p>
        <button
          type="button"
          onClick={() =>
            router.push(stage === "ready" ? FLOW_B_PATHS.preview : FLOW_B_PATHS.checkEmail)
          }
          className="mt-[50px] flex h-14 w-full items-center justify-center rounded-[36px] bg-brand text-base leading-6 font-semibold text-ink-inverse transition-colors hover:bg-cta"
        >
          Continue where you left off
        </button>
        <button
          type="button"
          onClick={() => {
            dropSaved();
            writeFunnel({ answers: {}, savedDetails: undefined });
            setStage("dismissed");
          }}
          className="mt-5 self-center text-sm font-medium text-brand transition-colors hover:opacity-70"
        >
          Start again
        </button>
      </div>
    );
  }

  if (hold && hasCode && stage === "idle") {
    return (
      <p role="status" className="sr-only">
        Loading
      </p>
    );
  }

  return <>{children}</>;
}
