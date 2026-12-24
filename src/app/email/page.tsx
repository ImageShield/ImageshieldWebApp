import type { Metadata } from "next";
import { EmailForm } from "@/components/funnel/EmailForm";
import { FunnelShell } from "@/components/funnel/FunnelShell";

export const metadata: Metadata = {
  title: "ImageShield - Where should we send your score?",
  description:
    "Tell us where to send your Likeness Health Score. We won't share your information with anyone.",
};

/**
 * Flow b's details step: name and email, then a link to verify the email. See
 * `lib/flow.ts` for the test and `FLOW_B_PATHS` for the order.
 *
 * Like `/details`, the guard against arriving with no quiz is inside the form: the
 * answers are in this tab's sessionStorage, which the server can't see.
 */
export default function EmailPage() {
  return (
    <FunnelShell
      title={
        <>
          Your Likeness Health Score
          <sup className="align-[6px] text-[0.65em]">®</sup> is ready! Where should we
          send it?
        </>
      }
      subtitle="We'll email you a link to see your score. We won't share your information with anyone."
    >
      <EmailForm />
    </FunnelShell>
  );
}
