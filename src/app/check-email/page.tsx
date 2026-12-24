import type { Metadata } from "next";
import { CheckEmail } from "@/components/funnel/CheckEmail";
import { FunnelShell } from "@/components/funnel/FunnelShell";

export const metadata: Metadata = {
  title: "ImageShield - Check your email",
};

/** Flow b: waits for the link in the email to be opened, then shows the score. */
export default function CheckEmailPage() {
  return (
    <FunnelShell
      title="Check your email"
      subtitle={
        <>
          {/* Registered mark, set so it hangs off the cap line like the design draws it. */}
          Open the link from ImageShield to see your Likeness Health Score<sup className="relative -top-[0.3em] ml-[0.05em] align-baseline text-[0.8em] leading-none">®</sup>.
        </>
      }
    >
      <CheckEmail />
    </FunnelShell>
  );
}
