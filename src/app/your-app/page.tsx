import type { Metadata } from "next";
import { GetTheApp } from "@/components/score/GetTheApp";

export const metadata: Metadata = {
  title: "ImageShield - Get the app",
};

/**
 * Flow b's last screen, after the code: the score is waiting in the app, and the link
 * to install it has been texted (contract 2026-12-23 §6). Client-rendered - what it
 * shows is in this browser's storage.
 */
export default function YourAppPage() {
  return <GetTheApp />;
}
