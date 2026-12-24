import type { Metadata } from "next";
import { DemoInbox } from "@/components/demo/DemoInbox";
import { FunnelShell } from "@/components/funnel/FunnelShell";

export const metadata: Metadata = {
  title: "ImageShield - Demo inbox",
};

/** The demo's emails and texts, which were never sent. Opened from the demo strip. */
export default function DemoInboxPage() {
  return (
    <FunnelShell
      title="Demo inbox"
      subtitle="What the real service would have emailed or texted during this demo. Nothing was sent."
    >
      <DemoInbox />
    </FunnelShell>
  );
}
