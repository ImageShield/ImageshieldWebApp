import type { Metadata } from "next";
import { ScorePreview } from "@/components/score/ScorePreview";

export const metadata: Metadata = {
  title: "ImageShield - Your Likeness Health Score",
};

/**
 * Flow b: the score once the email is verified, and the phone number that unlocks the
 * rest. Client-rendered - the resume code it reads is in this browser's localStorage.
 */
export default function PreviewPage() {
  return <ScorePreview />;
}
