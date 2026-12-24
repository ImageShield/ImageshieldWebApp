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
      subtitle="Verify your email address to see your Likeness Health Score. It only takes a moment."
    >
      <CheckEmail />
    </FunnelShell>
  );
}
