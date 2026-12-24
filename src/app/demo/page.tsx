import type { Metadata } from "next";
import { DemoStart } from "@/components/demo/DemoStart";
import { FunnelShell } from "@/components/funnel/FunnelShell";

export const metadata: Metadata = {
  title: "ImageShield - Product demo",
};

/**
 * Where demo mode starts (see src/lib/demo/demo.ts): the live funnel, either flow, with
 * sample data answered inside the browser. Nothing links here: it is shared by hand.
 */
export default function DemoPage() {
  return (
    <FunnelShell
      title="Product demo"
      subtitle="Walk through the quiz and sign-up on the live site with sample data. Choose the flow to show."
    >
      <DemoStart />
    </FunnelShell>
  );
}
