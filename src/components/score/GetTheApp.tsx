"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FlowBOnly } from "@/components/funnel/FlowBOnly";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { ShimmerImage } from "@/components/ShimmerImage";
import { trackScoreShown } from "@/lib/analytics";
import { appDownloadUrl } from "@/lib/api-client";
import { STEP_PATHS } from "@/lib/funnel";
import { useFunnel } from "@/lib/funnel-state";
import { peekEmailNotice } from "@/lib/saved-answers";
import { AppBenefits } from "./AppBenefits";

/** The screen, for a browser in flow b only (see `FlowBOnly`). */
export function GetTheApp() {
  return (
    <FlowBOnly>
      <GetTheAppScreen />
    </FlowBOnly>
  );
}

/**
 * Where flow b ends instead of the full report (contract 2026-12-23 §6). The backend
 * texts the install link when the answers are claimed; this screen only says so, and
 * never sends anything itself.
 *
 * Both store buttons go to the API's own page, which sends a phone to its store and
 * shows both buttons on a computer. No link to the full report, on purpose.
 */
function GetTheAppScreen() {
  const router = useRouter();
  const { phone, linkTexted, scoredAnswers } = useFunnel();
  const [notice] = useState(peekEmailNotice);

  /* Opened by hand, with no quiz finished in this tab: there is nothing waiting in the
     app to talk about. */
  const finished = scoredAnswers !== undefined;
  useEffect(() => {
    if (!finished) router.replace(STEP_PATHS.quiz);
  }, [finished, router]);

  /* The Lead conversion. Flow a sends it from the full report; flow b no longer gets
     there, and this is the same point in its funnel - the code accepted, the answers on
     the account. */
  useEffect(() => {
    if (finished) trackScoreShown();
  }, [finished]);

  if (!finished) return null;

  const url = appDownloadUrl();
  const texted = linkTexted === true && !!phone;

  return (
    <main className="relative flex min-h-[100dvh] flex-col items-center bg-canvas-tint px-5 pt-[65px] pb-16 sm:justify-center">
      <SiteHeader />

      <div className="mt-10 w-full max-w-[560px] rounded-3xl bg-canvas px-5 py-8 shadow-[0_12px_48px_rgba(56,14,153,0.16)] sm:px-10 sm:py-10">
        <h1 className="text-[26px] leading-9 font-bold text-ink sm:text-[30px] sm:leading-10">
          One last step: get the free ImageShield app
        </h1>

        {/* The one thing to do next, so it stands out from the rest. Left out only when
            the quiz changed after the code and was sent again without a claim, which
            texts no link: the store buttons are the way on then. */}
        {texted ? (
          <div className="mt-6 flex items-center gap-4 rounded-2xl bg-brand/[0.07] px-4 py-4 sm:px-5">
            <span
              aria-hidden
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-ink-inverse"
            >
              <svg viewBox="0 0 24 24" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path
                  d="M4 5.5h16a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-8.5L7 20.5V17H4a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1Z"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path d="M8 11.25h.01M12 11.25h.01M16 11.25h.01" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
            </span>
            <p className="text-[15px] leading-[22px] text-ink-muted">
              <span className="font-semibold text-ink">
                We&apos;ve texted a link to <span className="whitespace-nowrap">{phone}</span>.
              </span>{" "}
              Open it on your phone to get the free app.
            </p>
          </div>
        ) : null}

        {notice !== null ? (
          <p
            role="status"
            className="mt-5 rounded-2xl bg-surface px-4 py-3 text-[14px] leading-[21px] text-ink-soft"
          >
            {notice}
          </p>
        ) : null}

        <p id="app-benefits" className="mt-7 text-[15px] leading-[22px] font-semibold text-ink">
          In the app you&apos;ll learn:
        </p>
        <AppBenefits labelledBy="app-benefits" />

        <p className="mt-8 border-t border-line-soft pt-6 text-[14px] leading-[21px] text-ink-muted">
          {texted
            ? "Didn't get the text? Get the app here:"
            : "Get the app here, and sign in with your mobile number:"}
        </p>
        {/* Equal heights, side by side. Google's file carries its own clear space, so its
            box is a little taller to draw the same badge. */}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-3">
          <a href={url} target="_blank" rel="noreferrer" className="transition-opacity hover:opacity-80">
            <ShimmerImage
              src="/media/badge-app-store.png"
              alt="Download on the App Store"
              width={1692}
              height={546}
              frameClassName="w-[149px] rounded-[7px]"
              className="h-auto w-full"
            />
          </a>
          <a href={url} target="_blank" rel="noreferrer" className="transition-opacity hover:opacity-80">
            <ShimmerImage
              src="/media/badge-google-play.png"
              alt="Get it on Google Play"
              width={640}
              height={192}
              frameClassName="w-[169px] rounded-[7px]"
              className="h-auto w-full"
            />
          </a>
        </div>
      </div>
    </main>
  );
}
