import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAttributionLoad } from "@/lib/attribution";
import { writeConsent } from "@/lib/consent";
import { noteEmailVerified, readSaved, writeSaved } from "@/lib/saved-answers";
import { ScorePreview } from "./ScorePreview";

/*
 * QA F-14. `email_verified` and `score_preview_shown` happen once per saved code, not
 * once per tab. The visitor opens the link on their phone and comes back to the tab
 * they started in, or opens the preview again in a second tab: the funnel counted
 * that step twice. Each "tab" below is the same localStorage with a fresh
 * sessionStorage, which is all a second tab is to this code.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("@/lib/use-quiz-definition", () => ({ invalidateQuizDefinition: vi.fn() }));
vi.mock("@/lib/browser-auth", () => ({ startOtp: vi.fn() }));
vi.mock("@/lib/hubspot-form", () => ({ submitEmailForm: vi.fn(async () => false) }));
vi.mock("@/lib/analytics-approval", () => ({ ANSWER_ANALYTICS_APPROVED: false }));

const ENVELOPE = {
  score: { live: 64, band: "moderate risk", risk_factors: [] },
  scope_note: "scope",
  general_recommendations: [],
};

const fetchMock = vi.fn();
const pushed = (name: string) =>
  ((window as Window & { dataLayer?: Record<string, unknown>[] }).dataLayer ?? []).filter(
    (e) => e.event === name,
  ).length;

function save(code: string) {
  writeSaved({ code, expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
}

/** A second tab on the same device: same localStorage, its own sessionStorage. */
function newTab() {
  cleanup();
  window.sessionStorage.clear();
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetAttributionLoad();
  window.localStorage.setItem("imageshield.flow.v1", "b");
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  writeConsent({ analytics: true, marketing: false });
  vi.stubGlobal("dataLayer", []);
  save("rc-1");
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(ENVELOPE), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
});

describe("email_verified, once per code (QA F-14)", () => {
  it("isn't sent again by a second tab seeing the same code verified", () => {
    noteEmailVerified(readSaved()!);
    newTab();
    noteEmailVerified(readSaved()!);
    expect(pushed("email_verified")).toBe(1);
  });

  it("is still sent by the second tab when the first couldn't send it (no consent there yet)", () => {
    document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
    noteEmailVerified(readSaved()!);
    expect(pushed("email_verified")).toBe(0);
    newTab();
    writeConsent({ analytics: true, marketing: false });
    noteEmailVerified(readSaved()!);
    expect(pushed("email_verified")).toBe(1);
  });

  it("counts a new code again: saving the answers again starts a new run", () => {
    noteEmailVerified(readSaved()!);
    save("rc-2");
    newTab();
    noteEmailVerified(readSaved()!);
    expect(pushed("email_verified")).toBe(2);
  });
});

describe("score_preview_shown, once per code (QA F-14)", () => {
  it("isn't sent again when the preview opens in a second tab", async () => {
    render(<ScorePreview />);
    await screen.findByText(/your risk of likeness abuse is/);
    newTab();
    render(<ScorePreview />);
    await screen.findByText(/your risk of likeness abuse is/);
    expect(pushed("score_preview_shown")).toBe(1);
    expect(pushed("email_verified")).toBe(1);
  });

  it("keeps the code to itself: nothing about it reaches the dataLayer", async () => {
    render(<ScorePreview />);
    await screen.findByText(/your risk of likeness abuse is/);
    const layer = JSON.stringify((window as Window & { dataLayer?: unknown[] }).dataLayer);
    expect(layer).not.toContain("rc-1");
  });
});
