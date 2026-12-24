import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFunnel } from "@/lib/funnel-state";
import { writeSaved } from "@/lib/saved-answers";
import OtpPage from "@/app/otp/page";

/*
 * Stakeholder messaging round. `/otp` is shared: flow a keeps its words exactly; flow b,
 * which has already seen its score, is told what the code adds (the full report, the
 * score in the app) and its button matches the preview's "See my full report".
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/otp",
}));
vi.mock("@/lib/browser-auth", () => ({ verifyOtp: vi.fn(), resendOtp: vi.fn() }));

const FLOW_A_SUBTITLE =
  "We have text you a 6-digit code.  Enter it within the next 5 minutes in order to receive your Likeness Health Score and our recommendations.";

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  writeFunnel({ phone: "+15551230000", challengeId: "ch_1", answers: { age: "25-34" } });
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
});

describe("/otp copy (stakeholder messaging round)", () => {
  it("flow a: the subtitle and button are unchanged", () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    const { container } = render(<OtpPage />);
    expect(container.querySelector("main p")?.textContent).toBe(FLOW_A_SUBTITLE);
    expect(screen.getByRole("button", { name: "Get my score" })).toBeTruthy();
    expect(screen.queryByText(/See my full report/)).toBeNull();
  });

  it("flow a with a stale saved code left over keeps flow a's words", () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
    const { container } = render(<OtpPage />);
    expect(container.querySelector("main p")?.textContent).toBe(FLOW_A_SUBTITLE);
    expect(screen.getByRole("button", { name: "Get my score" })).toBeTruthy();
  });

  it("flow b: promises the full report and the app, not the score it has seen", () => {
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    window.localStorage.setItem("imageshield.flow.v1", "b");
    writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
    const { container } = render(<OtpPage />);
    const subtitle = container.querySelector("main p")?.textContent ?? "";
    expect(subtitle).toContain("see your full report");
    expect(subtitle).toContain("ImageShield app");
    expect(subtitle).not.toContain("receive your Likeness Health Score");
    expect(screen.getByRole("button", { name: "See my full report" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get my score" })).toBeNull();
  });
});
