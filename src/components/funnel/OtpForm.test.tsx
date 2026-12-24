import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { writeSaved } from "@/lib/saved-answers";
import { OtpForm } from "./OtpForm";

/* The full-page hop to /not-eligible, recorded rather than performed (jsdom can't navigate). */
const leave = vi.hoisted(() => vi.fn());
vi.mock("@/lib/not-eligible", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/not-eligible")>()),
  leaveForNotEligible: leave,
}));
beforeEach(() => {
  leave.mockReset();
  window.sessionStorage.removeItem("imageshield.under18");
});

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
}));

const mockVerifyOtp = vi.fn();
const mockResendOtp = vi.fn();
vi.mock("@/lib/browser-auth", () => ({
  verifyOtp: (...args: unknown[]) => mockVerifyOtp(...args),
  resendOtp: (...args: unknown[]) => mockResendOtp(...args),
}));

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("imageshield.flow.v1", "a");
  push.mockReset();
  replace.mockReset();
  mockVerifyOtp.mockReset().mockResolvedValue({ ok: true, quizAlreadyTaken: false });
  mockResendOtp.mockReset().mockResolvedValue({ ok: true, challengeId: "ch_new", resendAfter: 30 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
});

/* A paste into the first box spreads across the row and verifies by itself. */
const enterCode = () =>
  fireEvent.change(screen.getByLabelText("Digit 1 of 6"), {
    target: { value: "123456" },
  });

describe("OtpForm", () => {
  /* Verifying is what writes the adult placeholder birth date, so an under-18 answer
     changed after the code went out must still stop here. */
  it("turns away an under-18 answer and never verifies", () => {
    writeFunnel({ phone: "+15551230000", answers: { age: "13-17" } });
    render(<OtpForm />);

    expect(leave).toHaveBeenCalledWith("replace");
    expect(replace).not.toHaveBeenCalled();
    enterCode();
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  /* The age changed to under 18 after this screen loaded (another tab, or back and
     forward): the check at verify time catches it, before any code is sent. */
  it("turns away an answer that became under-18 after the screen loaded", () => {
    writeFunnel({ phone: "+15551230000", answers: { age: "18-24" }, challengeId: "ch_123" });
    render(<OtpForm />);
    expect(leave).not.toHaveBeenCalled();
    writeFunnel({ answers: { age: "Under 18" } });
    enterCode();
    expect(leave).toHaveBeenCalledWith("replace");
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it("verifies as before for an adult answer", () => {
    writeFunnel({ phone: "+15551230000", answers: { age: "18-24" }, challengeId: "ch_123" });
    render(<OtpForm />);

    expect(replace).not.toHaveBeenCalled();
    enterCode();
    expect(mockVerifyOtp).toHaveBeenCalledWith(
      "ch_123",
      "123456",
      expect.objectContaining({ ageConfirmed: true }),
    );
  });

  /* /calculating is where the answers in this tab are written. An account that
     already has a score is not sent there: its score is read, not recomputed. */
  describe("after a verified code", () => {
    it("takes an account that has taken the quiz straight to its score", async () => {
      writeFunnel({ phone: "+15551230000", answers: { age: "18-24" }, challengeId: "ch_123" });
      mockVerifyOtp.mockResolvedValue({ ok: true, quizAlreadyTaken: true });
      render(<OtpForm />);

      enterCode();

      await waitFor(() => expect(push).toHaveBeenCalledWith("/score"));
      expect(push).not.toHaveBeenCalledWith("/calculating");
    });

    /* Flow b: `/calculating` claims the saved answers - and asks an account that took
       the quiz before whether to replace them, so this screen doesn't skip it. */
    it("sends flow b on to claim the saved answers, even for an account with a score", async () => {
      window.localStorage.setItem("imageshield.flow.v1", "b");
      vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
      writeSaved({ code: "rc", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "s@x.co" });
      writeFunnel({ phone: "+15551230000", answers: {}, challengeId: "ch_123", contact: { firstName: "Sam", ageConfirmed: true } });
      mockVerifyOtp.mockResolvedValue({ ok: true, quizAlreadyTaken: true });
      render(<OtpForm />);

      enterCode();

      await waitFor(() => expect(push).toHaveBeenCalledWith("/calculating"));
      expect(mockVerifyOtp).toHaveBeenCalledWith("ch_123", "123456", { firstName: "Sam", ageConfirmed: true });
    });

    /* QA CR-4: the first name must be on the profile before the claim (contract §6).
       A write that failed at the verify is noted, for /calculating to make first. */
    it.each([
      [false, true],
      [true, false],
    ])("flow b notes a profile write still to make (written: %s)", async (profileSaved, pending) => {
      window.localStorage.setItem("imageshield.flow.v1", "b");
      vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
      writeSaved({ code: "rc", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "s@x.co" });
      writeFunnel({ phone: "+15551230000", answers: {}, challengeId: "ch_123", contact: { firstName: "Sam", ageConfirmed: true }, profilePending: undefined });
      mockVerifyOtp.mockResolvedValue({ ok: true, quizAlreadyTaken: false, profileSaved });
      render(<OtpForm />);

      enterCode();

      await waitFor(() => expect(push).toHaveBeenCalledWith("/calculating"));
      expect(readFunnel().profilePending === true).toBe(pending);
    });

    it("flow a notes nothing: its write is unchanged", async () => {
      writeFunnel({ phone: "+15551230000", answers: { age: "18-24" }, challengeId: "ch_123", profilePending: undefined });
      mockVerifyOtp.mockResolvedValue({ ok: true, quizAlreadyTaken: false, profileSaved: false });
      render(<OtpForm />);

      enterCode();

      await waitFor(() => expect(push).toHaveBeenCalledWith("/calculating"));
      expect(readFunnel().profilePending).toBeUndefined();
    });

    it("points flow b's 'different number' back at the score screen", async () => {
      window.localStorage.setItem("imageshield.flow.v1", "b");
      vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
      writeSaved({ code: "rc", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "s@x.co" });
      writeFunnel({ phone: "+15551230000", answers: {}, challengeId: "ch_123" });
      render(<OtpForm />);
      await waitFor(() =>
        expect(screen.getByRole("link", { name: "Use a different number" }).getAttribute("href")).toBe("/preview"),
      );
    });

    it("sends a new account on to be scored", async () => {
      writeFunnel({ phone: "+15551230000", answers: { age: "18-24" }, challengeId: "ch_123" });
      mockVerifyOtp.mockResolvedValue({ ok: true, quizAlreadyTaken: false });
      render(<OtpForm />);

      enterCode();

      await waitFor(() => expect(push).toHaveBeenCalledWith("/calculating"));
    });
  });
});
