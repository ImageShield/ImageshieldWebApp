"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { TOKEN_GLOBAL } from "@/lib/continue-token";
import { flowBAvailable, joinFlowB } from "@/lib/flow";
import { FLOW_B_PATHS, STEP_PATHS } from "@/lib/funnel";
import { writeFunnel } from "@/lib/funnel-state";
import { noteRestart } from "@/lib/restart-notice";
import {
  canKeepSaved,
  checkSaved,
  continueSaved,
  dropSaved,
  STORAGE_BLOCKED_MESSAGE,
  writeSaved,
} from "@/lib/saved-answers";

/** What the continue route gave for the token. Held in memory only, never rendered. */
type Redeemed = { code: string; expiresAt: string };

type Outcome =
  | { kind: "go"; to: string }
  | { kind: "expired" }
  /**
   * The browser won't keep anything. `held` is null when that was found before the
   * token was sent, so "Try again" sends it then. Once the API has accepted the token it
   * is spent, and `held` is the code it gave: "Try again" stores that code rather than
   * sending the token again, which could only answer 404 (QA CR-2).
   */
  | { kind: "blocked"; held: Redeemed | null }
  | { kind: "failed" };

/**
 * The token, taken once. Normally the inline script in the page already moved it out of
 * the URL; a client-side navigation here never runs that script, so the URL is read
 * (and cleared) as a fallback.
 */
function takeToken(): string | null {
  const holder = window as unknown as Record<string, unknown>;
  const held = holder[TOKEN_GLOBAL];
  delete holder[TOKEN_GLOBAL];
  if (typeof held === "string") return held;
  const url = new URL(window.location.href);
  const token = url.searchParams.get("t");
  if (token !== null) {
    url.searchParams.delete("t");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }
  return token;
}

/**
 * Trades the token for a resume code, then carries on with it (`carryOn`).
 *
 * Nothing about this browser changes until the API has accepted the token: a browser
 * in flow a that opens a used, old or mangled link stays in flow a (QA CR-1).
 */
async function open(token: string | null): Promise<Outcome> {
  /* No or a mangled token is the 404 (contract §7). Nothing to send. */
  if (token === null || token.trim() === "") return { kind: "expired" };
  /* The kill switch holds: with the switch off there is no flow b to continue in, and a
     one-time token is not spent on a page that can't use it. */
  if (!flowBAvailable()) return { kind: "expired" };
  /* Asked before the token is spent, without storing anything: a browser that can't
     keep the code would only waste the link. */
  if (!canKeepSaved()) return { kind: "blocked", held: null };

  const result = await continueSaved(token);
  if (!result.ok) return { kind: result.reason };
  return carryOn({ code: result.code, expiresAt: result.expiresAt });
}

/**
 * Stores the code as a save would, puts the browser in flow b, and carries on as
 * "Continue where you left off" does (contract §7): `check`, then the score.
 */
async function carryOn({ code, expiresAt }: Redeemed): Promise<Outcome> {
  /* Replaces any code already here. The name and email aren't known on this device:
     the preview greets "There", nothing is written to the profile, and HubSpot - which
     sent the link - is not sent the form again. The flow is stored only once the code
     is: nothing is left half-done if storage refuses either. */
  const kept = writeSaved({ code, expiresAt, firstName: "", email: "" });
  if (!kept || !joinFlowB()) {
    dropSaved();
    return { kind: "blocked", held: { code, expiresAt } };
  }
  /* Answers left in this tab belong to some other run: "Change email" must not save
     them under this code. */
  writeFunnel({ answers: {}, savedDetails: undefined });

  const check = await checkSaved(code);
  /* A failure to ask: the preview asks for the score itself and sorts out the rest. */
  if (!check.ok || check.status === "ready") return { kind: "go", to: FLOW_B_PATHS.preview };
  if (check.status === "unverified") return { kind: "go", to: FLOW_B_PATHS.checkEmail };
  dropSaved();
  if (check.status === "retake") {
    noteRestart("updated");
    return { kind: "go", to: STEP_PATHS["quiz-questions"] };
  }
  return { kind: "expired" };
}

export function ContinueLink() {
  const router = useRouter();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /* Taken and requested once, held across React's development double-mount. */
  const token = useRef<string | null | undefined>(undefined);
  const request = useRef<Promise<Outcome> | null>(null);
  /* "Try again" answers after the visitor may have left: then it moves nobody. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const follow = useCallback(
    (pending: Promise<Outcome>, isLive: () => boolean) => {
      pending.then((next) => {
        if (!isLive() || request.current !== pending) return;
        if (next.kind === "go") {
          router.replace(next.to);
          return;
        }
        setOutcome(next);
      });
    },
    [router],
  );

  useEffect(() => {
    let live = true;
    if (token.current === undefined) token.current = takeToken();
    request.current ??= open(token.current);
    follow(request.current, () => live);
    return () => {
      live = false;
    };
  }, [follow]);

  if (outcome === null) {
    return (
      <p role="status" className="mt-7 text-base text-ink-muted">
        Opening your score…
      </p>
    );
  }

  if (outcome.kind === "expired") {
    return (
      <div className="mt-7">
        <h2 className="text-xl font-bold text-ink">This link has expired</h2>
        <p className="mt-3 text-base text-ink-muted">
          Take the quiz to see your Likeness Health Score.
        </p>
        <Link
          href={STEP_PATHS.quiz}
          className="mt-8 flex h-14 w-full items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px]"
        >
          Take the quiz
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-7">
      <p role="alert" className="text-base text-danger">
        {outcome.kind === "blocked"
          ? STORAGE_BLOCKED_MESSAGE
          : "We couldn't open your link just now. Check your connection and try again."}
      </p>
      <button
        type="button"
        onClick={() => {
          setOutcome(null);
          /* A spent token is never sent again: the code it bought is stored instead. */
          const retry =
            outcome.kind === "blocked" && outcome.held !== null
              ? carryOn(outcome.held)
              : open(token.current ?? null);
          request.current = retry;
          follow(retry, () => mounted.current);
        }}
        className="mt-8 flex h-14 w-full items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px]"
      >
        Try again
      </button>
    </div>
  );
}
