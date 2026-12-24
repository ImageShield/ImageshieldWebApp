"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FLOW_B_PATHS, STEP_PATHS } from "@/lib/funnel";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import {
  checkSaved,
  dropSaved,
  mailProviderFor,
  noteEmailVerified,
  readSaved,
  resendLink,
  type SavedAnswers,
  type SavedStatus,
} from "@/lib/saved-answers";
import { noteRestart, type RestartReason } from "@/lib/restart-notice";
import { useInDemo } from "@/lib/demo/use-in-demo";
import { invalidateQuizDefinition } from "@/lib/use-quiz-definition";
import { FlowBOnly } from "./FlowBOnly";
import { Envelope } from "./icons";

/** How often the link is asked about while the page is visible. */
export const POLL_MS = 3_000;
/** After this long the polling stops and "I've opened the link" takes over. */
export const POLL_FOR_MS = 30 * 60_000;
/** One address gets at most 10 of these emails an hour, the app's included. */
export const RESEND_COOLDOWN_S = 30;

/**
 * "Check your email": waits for the link in the email to be opened.
 *
 * The link opens a page on the API, not here - it can't carry the code back, so only
 * this page can show the score. On a phone the link usually opens in the mail app or
 * another browser, which is why the copy asks the visitor to come back here.
 *
 * It asks every 3 seconds while the page is visible, and at once when it becomes
 * visible again (the visitor coming back from their mail). After 30 minutes it stops
 * asking by itself and offers a button that asks once.
 */
/** The screen, for a browser in flow b only (see `FlowBOnly`). */
export function CheckEmail() {
  return (
    <FlowBOnly>
      <CheckEmailScreen />
    </FlowBOnly>
  );
}

function CheckEmailScreen() {
  const router = useRouter();
  const [saved, setSaved] = useState<SavedAnswers | null>(null);
  const [hasAnswers, setHasAnswers] = useState(true);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_S);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [checking, setChecking] = useState(false);
  /* Set once the screen has moved on, so a check already in flight can't navigate
     a second time. */
  const done = useRef(false);

  /* Back to question 1. `why` is what the quiz will say (QA F-10): null when the
     visitor pressed "Start again" themselves, who need no explaining to. A changed
     quiz is fetched again; gone answers need nothing fetched. */
  const startAgain = useCallback(
    (why: RestartReason | null) => {
      done.current = true;
      dropSaved();
      writeFunnel({ answers: {}, savedDetails: undefined });
      if (why === "updated") invalidateQuizDefinition();
      if (why !== null) noteRestart(why);
      router.replace(STEP_PATHS["quiz-questions"]);
    },
    [router],
  );

  const settle = useCallback(
    (status: SavedStatus | "sent", current: SavedAnswers) => {
      if (done.current) return;
      if (status === "ready") {
        done.current = true;
        noteEmailVerified(current);
        router.replace(FLOW_B_PATHS.preview);
        return;
      }
      if (status === "retake") return startAgain("updated");
      if (status === "gone") return startAgain("expired");
    },
    [router, startAgain],
  );

  /* False once the page has gone, so an answer that arrives later moves nobody
     anywhere - "Change email" may have taken the visitor to /email meanwhile. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const check = useCallback(async () => {
    /* Already leaving: asking again would find nothing saved and note a second reason. */
    if (done.current) return;
    const current = readSaved();
    if (current === null) return startAgain("expired");
    const result = await checkSaved(current.code);
    if (!mounted.current) return;
    /* A failure to ask is not an answer: keep waiting, the next tick asks again. */
    if (result.ok) settle(result.status, current);
  }, [settle, startAgain]);

  /* Reads the code once on mount. No code means nothing was saved in this browser (or
     it expired), so there is nothing to wait for: back to the email step, which sends
     an incomplete quiz on to the questions. */
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => {
      if (!live) return;
      const current = readSaved();
      if (current === null) {
        done.current = true;
        router.replace(FLOW_B_PATHS.email);
        return;
      }
      setSaved(current);
      setHasAnswers(Object.keys(readFunnel().answers).length > 0);
    });
    return () => {
      live = false;
    };
  }, [router]);

  /* The polling (QA F-05). One request at a time: a timer or a return to the page
     that comes while a check is on the wire waits for it, and that check schedules
     the next. Runs only while the page is visible - hiding it cancels the check
     already scheduled - and a return to the page asks at once. Stops for good after
     POLL_FOR_MS, and nothing outlives the page. */
  useEffect(() => {
    if (saved === null || timedOut) return;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let live = true;

    const stopTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const schedule = () => {
      stopTimer();
      if (!live || done.current) return;
      if (Date.now() - startedAt >= POLL_FOR_MS) {
        setTimedOut(true);
        return;
      }
      if (document.visibilityState !== "visible") return;
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, POLL_MS);
    };

    const run = async () => {
      if (!live || inFlight) return;
      inFlight = true;
      try {
        await check();
      } finally {
        inFlight = false;
      }
      schedule();
    };

    const onVisibility = () => {
      if (!live) return;
      if (document.visibilityState !== "visible") return stopTimer();
      if (inFlight) return;
      stopTimer();
      void run();
    };

    /* The first check is made now, not after the first interval: a visitor who has
       already opened the link should not have to sit through a wait to be told so. */
    if (document.visibilityState === "visible") void run();
    else schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      live = false;
      stopTimer();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [saved, timedOut, check]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function resend() {
    const current = readSaved();
    if (current === null) return startAgain("expired");
    if (cooldown > 0 || resending) return;
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await resendLink(current.code);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.status === "sent") {
        setNotice("We've sent it again.");
        setCooldown(RESEND_COOLDOWN_S);
        return;
      }
      settle(result.status, current);
    } finally {
      setResending(false);
    }
  }

  async function checkOnce() {
    setChecking(true);
    setError(null);
    try {
      const current = readSaved();
      if (current === null) return startAgain("expired");
      const result = await checkSaved(current.code);
      if (!mounted.current) return;
      if (!result.ok) {
        setError("We couldn't check just now. Try again in a moment.");
        return;
      }
      if (result.status === "unverified") {
        setNotice("We haven't seen the link opened yet. Open it, then come back here.");
        return;
      }
      settle(result.status, current);
    } finally {
      setChecking(false);
    }
  }

  const email = saved?.email ?? "";
  const provider = email ? mailProviderFor(email) : null;
  /* In a demo nothing was emailed: the sample API's inbox holds the link, so the button
     that would open the visitor's webmail opens that instead. */
  const demo = useInDemo();

  return (
    <div className="mt-7">
      {/* Where the link went, in the same bordered card the form fields use, with the way
          to correct it at its edge. "Change email" saves the answers again under the new
          address, so it needs them - they are in this tab's sessionStorage until the
          claim. A closed tab has lost them, and then the only way on is the quiz. */}
      <div className="flex h-14 items-center gap-4 rounded-[14px] border-[1.6px] border-line-soft bg-canvas px-5">
        <Envelope className="h-[15.75px] w-auto shrink-0 text-ink-faint" />
        <span className="min-w-0 flex-1 truncate text-base text-ink">
          {email || "your email"}
        </span>
        {hasAnswers ? (
          <Link
            href={FLOW_B_PATHS.email}
            className="shrink-0 text-sm font-medium text-brand transition-colors hover:opacity-70"
          >
            Change email
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => startAgain(null)}
            className="shrink-0 text-sm font-medium text-brand transition-colors hover:opacity-70"
          >
            Start again
          </button>
        )}
      </div>

      <div className="mt-5">
        {demo ? (
          <a
            href="/demo/inbox"
            target="_blank"
            /* Not noopener: a tab opened with an opener starts with a copy of this tab's
               session storage, which holds the quiz answers. Without them the "Back to
               the quiz" link in the inbox lands on a page that has lost the quiz and
               offers "Start again" in place of "Change email". Same site, demo only. */
            rel="opener"
            className="flex h-14 w-full items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px]"
          >
            Open Inbox
          </a>
        ) : provider ? (
          <a
            href={provider.href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-14 w-full items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px]"
          >
            {provider.label}
          </a>
        ) : (
          <p className="text-[14px] leading-[21px] text-black/45">
            Open the email from ImageShield in your inbox.
          </p>
        )}
      </div>

      {timedOut ? (
        <button
          type="button"
          onClick={checkOnce}
          disabled={checking}
          aria-busy={checking}
          className={`mt-4 flex h-14 w-full items-center justify-center rounded-full border-[1.6px] border-brand bg-canvas text-base font-semibold text-brand-ink transition-colors hover:bg-surface sm:w-[317px] ${
            checking ? "shimmer" : ""
          }`}
        >
          {checking ? "Checking…" : "I've opened the link"}
        </button>
      ) : null}

      <div aria-live="polite" className="mt-8 min-h-[3.5rem]">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : notice ? (
          <p className="text-sm text-ink-muted">{notice}</p>
        ) : null}
        {!timedOut ? (
          <>
            <p className="flex items-center gap-3 text-[15px] font-semibold text-ink">
              <span
                aria-hidden
                className="size-[22px] shrink-0 animate-spin rounded-full border-[2.5px] border-brand-soft border-t-brand"
              />
              Waiting for verification
            </p>
            <p className="mt-2 text-[14px] leading-[21px] text-black/45">
              Keep this page open. After you open the link, come back here.
            </p>
          </>
        ) : null}
      </div>

      <div className="mt-8 border-t border-line-soft pt-6 text-sm text-ink-muted">
        Didn&apos;t get the email?{" "}
        <button
          type="button"
          onClick={resend}
          disabled={cooldown > 0 || resending || saved === null}
          className="font-medium text-brand transition-colors disabled:text-ink-faint"
        >
          {resending
            ? "Sending…"
            : cooldown > 0
              ? `Resend in ${cooldown}s`
              : "Resend"}
        </button>
      </div>
    </div>
  );
}
