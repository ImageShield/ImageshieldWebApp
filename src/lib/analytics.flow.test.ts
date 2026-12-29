import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackScoreShown, trackStart, trackStep } from "./analytics";
import { definitionOf } from "./analytics.fixtures";
import { resetAttributionLoad } from "./attribution";
import { writeConsent } from "./consent";
import { writeSaved } from "./saved-answers";

vi.mock("./analytics-approval", () => ({ ANSWER_ANALYTICS_APPROVED: false }));

const events = () =>
  JSON.parse(
    JSON.stringify(
      ((window as Window & { dataLayer?: Record<string, unknown>[] }).dataLayer ?? []).filter(
        (e) => "event" in e,
      ),
    ),
  ) as Record<string, unknown>[];

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetAttributionLoad();
  writeConsent({ analytics: true, marketing: false });
  vi.stubGlobal("dataLayer", []);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
});

describe("the flow on every event", () => {
  it.each(["a", "b"])("carries flow %s on quiz events, score_shown and the steps", (flow) => {
    window.localStorage.setItem("imageshield.flow.v1", flow);
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    trackStart(definitionOf("likeness-health-v11"), "age");
    trackStep("details_submitted");
    trackScoreShown();
    expect(events().map((e) => [e.event, e.flow])).toStrictEqual([
      ["quiz_start", flow],
      ["details_submitted", flow],
      ["score_shown", flow],
    ]);
  });

  it("leaves flow out for a visitor who has none yet", () => {
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    trackStart(definitionOf("likeness-health-v11"), "age");
    expect(events()[0]).toMatchObject({ event: "quiz_start" });
    expect(events()[0]).not.toHaveProperty("flow");
  });

  it("clears flow between pushes, like every other field", () => {
    window.localStorage.setItem("imageshield.flow.v1", "b");
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    trackStep("email_verified");
    const layer = (window as Window & { dataLayer?: Record<string, unknown>[] }).dataLayer!;
    expect(layer.at(-1)).toHaveProperty("flow", undefined);
  });
});

describe("the step events", () => {
  it("carries nothing but the event, the flow and attribution", () => {
    window.localStorage.setItem("imageshield.flow.v1", "b");
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    trackStep("score_preview_shown");
    expect(events()).toStrictEqual([
      { event: "score_preview_shown", flow: "b", page_variant: "direct" },
    ]);
  });

  it("counts each step once per tab", () => {
    window.localStorage.setItem("imageshield.flow.v1", "b");
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    trackStep("email_verified");
    trackStep("email_verified");
    trackStep("code_verified");
    trackStep("code_verified");
    expect(events().map((e) => e.event)).toStrictEqual(["email_verified", "code_verified"]);
  });

  it("never carries the resume code, the email or the name", () => {
    window.localStorage.setItem("imageshield.flow.v1", "b");
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    writeSaved({
      code: "secret-resume-code",
      expiresAt: "2099-01-01T00:00:00.000Z",
      firstName: "Sam",
      email: "sam@example.com",
    });
    for (const step of ["details_submitted", "email_verified", "score_preview_shown", "code_verified"] as const) {
      trackStep(step);
    }
    const sent = JSON.stringify((window as Window & { dataLayer?: unknown[] }).dataLayer);
    for (const value of ["secret-resume-code", "sam@example.com", "Sam"]) {
      expect(sent).not.toContain(value);
    }
  });

  it("sends nothing without analytics consent", () => {
    writeConsent({ analytics: false, marketing: true });
    trackStep("code_verified");
    expect(events()).toStrictEqual([]);
  });
});
