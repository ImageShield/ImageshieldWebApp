import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withoutAttribution } from "@/lib/analytics.fixtures";
import { captureAttribution, getAttribution, resetAttributionLoad } from "@/lib/attribution";
import { writeConsent } from "@/lib/consent";
import { writeFunnel } from "@/lib/funnel-state";
import type { QuizDefinition } from "@/lib/quiz";
import { QuizFlow } from "./QuizFlow";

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

const nav = vi.hoisted(() => ({ push: vi.fn(), search: "q=2" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const quiz = vi.hoisted(() => ({ current: null as QuizDefinition | null }));
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({
    status: "ready",
    quiz: quiz.current,
    error: null,
    reload: vi.fn(),
  }),
}));

const AGE = {
  key: "age",
  prompt: "What is your age?",
  options: ["Under 18", "18-24", "25-34"],
};

/* Age first, as live; the last question is what calls `finish()`. */
const SINGLE_LAST: QuizDefinition = {
  quiz_version: "test-v1",
  questions: [AGE, { key: "gender", prompt: "What is your gender?", options: ["Female", "Male"] }],
};
const MULTI_LAST: QuizDefinition = {
  quiz_version: "test-v1",
  questions: [
    AGE,
    {
      key: "platforms",
      prompt: "Which platforms do you use?",
      options: ["TikTok", "Instagram"],
      multi: true,
    },
  ],
};

const mockHasSession = vi.fn(() => false);
vi.mock("@/lib/browser-session", () => ({
  hasSession: () => mockHasSession(),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  /* Flow a unless a test says otherwise. */
  window.localStorage.setItem("imageshield.flow.v1", "a");
  nav.push.mockReset();
  nav.search = "q=2";
  quiz.current = SINGLE_LAST;
  mockHasSession.mockReset().mockReturnValue(false);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  vi.unstubAllGlobals();
});

/** Answers the age question earlier in the run, then the last question. */
function finishWithAge(age: string, signedIn: boolean) {
  mockHasSession.mockReturnValue(signedIn);
  writeFunnel({ quizVersion: quiz.current!.quiz_version, answers: { age } });
  render(<QuizFlow />);
  if (quiz.current === MULTI_LAST) {
    fireEvent.click(screen.getByRole("button", { name: "TikTok" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  } else {
    fireEvent.click(screen.getByRole("button", { name: "Female" }));
  }
}

/* Router pushes, then full-page navigations - which only ever go to /not-eligible. */
const destinations = () => [
  ...nav.push.mock.calls.map(([path]) => path),
  ...leave.mock.calls.map(([mode]) => `/not-eligible (full page, ${mode})`),
];

describe("QuizFlow finishing the quiz", () => {
  describe("with an under-18 answer", () => {
    it("sends a signed-out visitor to /not-eligible", () => {
      finishWithAge("Under 18", false);
      expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
    });

    /* The bypass this closes: a session sends a finished quiz straight to
       /calculating, past the details and OTP screens' own under-18 checks. */
    it("sends a signed-in visitor to /not-eligible, not the signed-in shortcut", () => {
      finishWithAge("Under 18", true);
      expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
    });

    it("never reaches /calculating, so no score is submitted", () => {
      finishWithAge("Under 18", true);
      expect(destinations()).not.toContain("/calculating");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("is checked on the multi-select Continue path too", () => {
      quiz.current = MULTI_LAST;
      finishWithAge("Under 18", true);
      expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
    });

    it("catches the dev fixture's 13-17 band as well", () => {
      finishWithAge("13-17", true);
      expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
    });

    /* `pick` writes the answer and calls `finish()` in the same handler, before a
       re-render - so the check has to read the store, not the render-time answers. */
    it("sees the answer just picked when age is the last question", () => {
      quiz.current = { quiz_version: "test-v1", questions: [AGE] };
      nav.search = "q=1";
      writeFunnel({ quizVersion: "test-v1", answers: {} });
      mockHasSession.mockReturnValue(true);
      render(<QuizFlow />);
      fireEvent.click(screen.getByRole("button", { name: "Under 18" }));
      expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
    });
  });

  describe("with an adult answer", () => {
    it("keeps the signed-in shortcut to /calculating", () => {
      finishWithAge("18-24", true);
      expect(destinations()).toStrictEqual(["/calculating"]);
    });

    it("keeps sending a signed-out visitor to /details", () => {
      finishWithAge("18-24", false);
      expect(destinations()).toStrictEqual(["/details"]);
    });

    it("sends a signed-out visitor in flow b to the email step", () => {
      window.localStorage.setItem("imageshield.flow.v1", "b");
      vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
      finishWithAge("18-24", false);
      expect(destinations()).toStrictEqual(["/email"]);
    });

    it("keeps the signed-in shortcut in flow b: the number is already proved", () => {
      window.localStorage.setItem("imageshield.flow.v1", "b");
      vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
      finishWithAge("18-24", true);
      expect(destinations()).toStrictEqual(["/calculating"]);
    });

    it("still turns away an under-18 answer in flow b", () => {
      window.localStorage.setItem("imageshield.flow.v1", "b");
      vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
      finishWithAge("Under 18", false);
      expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
    });
  });
});

describe("QuizFlow finishing with no flow yet (contract §0)", () => {
  beforeEach(() => {
    window.localStorage.removeItem("imageshield.flow.v1");
    window.localStorage.removeItem("imageshield.visit.v1");
    window.sessionStorage.removeItem("imageshield.analytics.v1");
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    vi.stubEnv("NEXT_PUBLIC_IMAGESHIELD_API_URL", "https://api.test");
    writeConsent({ analytics: true, marketing: false });
    vi.stubGlobal("dataLayer", []);
  });

  afterEach(() => {
    window.localStorage.removeItem("imageshield.flow.v1");
    window.history.replaceState(null, "", "/");
    document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
  });

  /** The API's answer, held until the test lets it go. */
  function holdFlow() {
    let release!: (flow: "a" | "b") => Promise<void>;
    fetchMock.mockImplementation((url: string) =>
      url.endsWith("/v1/quiz/visits")
        ? Promise.resolve(new Response('{"visit_code":"v-1"}', { status: 201 }))
        : new Promise((done) => {
          release = (flow) =>
            act(async () => {
              done(new Response(JSON.stringify({ flow })));
              await new Promise((next) => setTimeout(next, 0));
            });
        }),
    );
    return (flow: "a" | "b") => release(flow);
  }
  const callsTo = (path: string) => fetchMock.mock.calls.filter(([url]) => url.endsWith(path));
  const flowCalls = () => callsTo("/v1/quiz/flow");
  const completes = () =>
    ((window as Window & { dataLayer?: Record<string, unknown>[] }).dataLayer ?? [])
      .filter((e) => e.event === "quiz_complete")
      .map((e) => e.flow);

  it.each([
    ["a", "/details"],
    ["b", "/email"],
  ] as const)("asks the API, then shows flow %s", async (flow, path) => {
    const release = holdFlow();
    finishWithAge("18-24", false);
    expect(destinations()).toStrictEqual([]);
    expect(completes()).toStrictEqual([]);
    await release(flow);
    expect(destinations()).toStrictEqual([path]);
    expect(completes()).toStrictEqual([flow]);
    /* The visit is opened then too, with the answers and that flow (contract §0). */
    expect(callsTo("/v1/quiz/visits").map(([, init]) => JSON.parse(init.body))).toStrictEqual([
      {
        quiz_version: "test-v1",
        answers: { age: "18-24", gender: "Female" },
        flow,
        browser_id: window.localStorage.getItem("imageshield.browser.v1"),
      },
    ]);
  });

  it("ignores further taps while it waits", async () => {
    const release = holdFlow();
    finishWithAge("18-24", false);
    fireEvent.click(screen.getByRole("button", { name: "Male" }));
    fireEvent.click(screen.getByRole("button", { name: "Female" }));
    await release("b");
    expect(flowCalls()).toHaveLength(1);
    expect(destinations()).toStrictEqual(["/email"]);
  });

  it("waits on the multi-select Continue path too", async () => {
    quiz.current = MULTI_LAST;
    const release = holdFlow();
    finishWithAge("18-24", false);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await release("b");
    expect(flowCalls()).toHaveLength(1);
    expect(destinations()).toStrictEqual(["/email"]);
  });

  it("doesn't move a visitor who went back meanwhile", async () => {
    const release = holdFlow();
    finishWithAge("18-24", false);
    window.history.replaceState(null, "", "/quiz/questions?q=1");
    await release("b");
    expect(destinations()).toStrictEqual([]);
    expect(completes()).toStrictEqual([]);
    expect(window.localStorage.getItem("imageshield.flow.v1")).toBe("b");
  });

  it("does nothing once the page has gone", async () => {
    const release = holdFlow();
    finishWithAge("18-24", false);
    cleanup();
    await release("b");
    expect(destinations()).toStrictEqual([]);
  });

  it("never asks for an under-18 finisher", () => {
    finishWithAge("Under 18", false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
  });
});

describe("QuizFlow Tag Manager events", () => {
  /* Cleared (undefined) fields left out, as JSON would - see analytics.test.ts. */
  const pushed = () => {
    const raw = (window as Window & { dataLayer?: object[] }).dataLayer;
    return raw && withoutAttribution(JSON.parse(JSON.stringify(raw.filter((e) => "event" in e))) as unknown[]);
  };
  const v = "test-v1";
  const start = (question_number: number) => ({ event: "quiz_start", quiz_version: v, question_number });
  const answer = (question: string, question_number: number) => ({
    event: "quiz_answer",
    quiz_version: v,
    question,
    question_number,
  });
  const complete = { event: "quiz_complete", quiz_version: v, question_count: 2 };

  beforeEach(() => {
    window.sessionStorage.removeItem("imageshield.analytics.v1");
    writeConsent({ analytics: true, marketing: false });
    vi.stubGlobal("dataLayer", []);
  });

  afterEach(() => {
    document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
  });

  it("starts on the first question shown, then the answer, then completion", () => {
    finishWithAge("18-24", false);
    expect(pushed()).toStrictEqual([start(2), answer("gender", 2), complete]);
  });

  it("starts once, on the first question, however many questions follow", () => {
    nav.search = "q=1";
    writeFunnel({ quizVersion: v, answers: {} });
    const { rerender } = render(<QuizFlow />);
    fireEvent.click(screen.getByRole("button", { name: "25-34" }));
    nav.search = "q=2";
    rerender(<QuizFlow />);
    rerender(<QuizFlow />);
    fireEvent.click(screen.getByRole("button", { name: "Female" }));
    expect(pushed()).toStrictEqual([start(1), answer("age", 1), answer("gender", 2), complete]);
  });

  it("pushes a multi-select once, on Continue, not on each tick", () => {
    quiz.current = MULTI_LAST;
    writeFunnel({ quizVersion: v, answers: { age: "18-24" } });
    render(<QuizFlow />);
    fireEvent.click(screen.getByRole("button", { name: "TikTok" }));
    fireEvent.click(screen.getByRole("button", { name: "Instagram" }));
    fireEvent.click(screen.getByRole("button", { name: "TikTok" }));
    expect(pushed()).toStrictEqual([start(2)]);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(pushed()).toStrictEqual([start(2), answer("platforms", 2), complete]);
  });

  /* `test-v1` isn't a reviewed version, and answer analytics isn't approved: no
     answer value can leave, whichever question it is. */
  it("never carries an answer value", () => {
    nav.search = "q=1";
    writeFunnel({ quizVersion: v, answers: {} });
    const { unmount } = render(<QuizFlow />);
    fireEvent.click(screen.getByRole("button", { name: "25-34" }));
    unmount();
    nav.search = "q=2";
    finishWithAge("25-34", false);
    expect(pushed()).toHaveLength(4);
    const sent = JSON.stringify(pushed());
    for (const leak of ["25-34", "Female", '"answer"']) expect(sent).not.toContain(leak);
  });

  /* Back to a question already answered, and answered differently; then a refresh. */
  it("counts a revisited question, and a reloaded screen, once", () => {
    finishWithAge("18-24", false);
    cleanup();
    finishWithAge("18-24", false);
    expect(pushed()).toStrictEqual([start(2), answer("gender", 2), complete]);
    expect(destinations()).toStrictEqual(["/details", "/details"]);
  });

  /* The quiz carries on to the end, as before, but tracking stops at the answer. */
  it("denies consent the moment Under 18 is picked, and carries on to question 2", () => {
    nav.search = "q=1";
    writeFunnel({ quizVersion: v, answers: {} });
    render(<QuizFlow />);
    fireEvent.click(screen.getByRole("button", { name: "Under 18" }));
    expect(destinations()).toStrictEqual(["/quiz/questions?q=2"]);
    const raw = (window as Window & { dataLayer?: unknown[] }).dataLayer ?? [];
    const consent = raw.filter((e) => Object.prototype.toString.call(e) === "[object Arguments]");
    expect(consent.map((e) => Array.from(e as ArrayLike<unknown>).slice(0, 2))).toEqual([["consent", "update"]]);
    expect(pushed()).toStrictEqual([start(1)]);
    expect(window.sessionStorage.getItem("imageshield.under18")).toBe("1");
  });

  it("sends nothing for an under-18 finisher, and still turns them away", () => {
    finishWithAge("Under 18", false);
    expect(pushed()).toStrictEqual([]);
    expect(destinations()).toStrictEqual(["/not-eligible (full page, push)"]);
  });

  it("runs the quiz the same with analytics rejected", () => {
    writeConsent({ analytics: false, marketing: false });
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);
    finishWithAge("18-24", false);
    expect(pushed()).toBeUndefined();
    expect(destinations()).toStrictEqual(["/details"]);
  });

  it("runs the quiz the same once analytics is withdrawn mid-quiz", () => {
    nav.search = "q=1";
    writeFunnel({ quizVersion: v, answers: {} });
    const { unmount } = render(<QuizFlow />);
    fireEvent.click(screen.getByRole("button", { name: "25-34" }));
    unmount();
    writeConsent({ analytics: false, marketing: false });
    nav.search = "q=2";
    finishWithAge("25-34", false);
    expect(pushed()).toStrictEqual([start(1), answer("age", 1)]);
    expect(destinations()).toStrictEqual(["/quiz/questions?q=2", "/details"]);
  });
});

describe("QuizFlow freezes attribution when the quiz starts", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    resetAttributionLoad();
    writeFunnel({ quizVersion: "test-v1", answers: {} });
    nav.search = "q=1";
  });

  it("holds the landing attribution once the first question is on screen, with analytics denied", () => {
    writeConsent({ analytics: false, marketing: false });
    captureAttribution("page_variant=v3&utm_source=google");
    render(<QuizFlow />);
    /* No answer has been given, and no event can have been sent - the freeze is not one. */
    captureAttribution("page_variant=v5&utm_source=meta");
    expect(getAttribution()).toMatchObject({ page_variant: "v3", utm_source: "google" });
  });

  it("freezes a visitor who deep-links straight to a question on that link's attribution", () => {
    writeConsent({ analytics: true, marketing: false });
    vi.stubGlobal("dataLayer", []);
    window.history.replaceState(null, "", "/quiz/questions?q=1&page_variant=v4&utm_source=bing");
    render(<QuizFlow />);
    captureAttribution("page_variant=v2");
    expect(getAttribution()).toMatchObject({ page_variant: "v4", utm_source: "bing" });
    vi.unstubAllGlobals();
  });

  it("does not freeze before the first question: the intro page does not start the quiz", () => {
    captureAttribution("page_variant=v3");
    expect(captureAttribution("page_variant=v5").page_variant).toBe("v5");
  });
});
