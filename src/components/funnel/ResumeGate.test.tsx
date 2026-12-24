import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { readSaved, writeSaved } from "@/lib/saved-answers";
import { ResumeGate } from "./ResumeGate";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("@/lib/use-quiz-definition", () => ({ invalidateQuizDefinition: vi.fn() }));

const fetchMock = vi.fn();
const answerCheck = (status: string) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ status }), { status: 200 }));

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  window.localStorage.setItem("imageshield.flow.v1", "b");
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
  nav.push.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const QUIZ = <p>the quiz</p>;

/* The check answered after a real network's delay rather than in the same microtask:
   the case the instant mocks above never reached (QA F-02). */
const answerCheckLater = (status: string, ms = 30) =>
  fetchMock.mockImplementation(
    () =>
      new Promise((done) =>
        setTimeout(() => done(new Response(JSON.stringify({ status }), { status: 200 })), ms),
      ),
  );

describe("ResumeGate when the check takes a moment (QA F-02)", () => {
  it.each(["unverified", "ready"])(
    "/quiz/questions (held): a %s code ends on Welcome back, not a blank page",
    async (status) => {
      answerCheckLater(status);
      render(<ResumeGate hold>{QUIZ}</ResumeGate>);
      expect(
        await screen.findByRole("button", { name: "Continue where you left off" }, { timeout: 1000 }),
      ).toBeTruthy();
      expect(screen.queryByRole("status")).toBeNull();
    },
  );

  it("/quiz (not held): shows the landing page, then offers to continue", async () => {
    answerCheckLater("unverified");
    render(<ResumeGate>{QUIZ}</ResumeGate>);
    expect(screen.getByText("the quiz")).toBeTruthy();
    expect(
      await screen.findByRole("button", { name: "Continue where you left off" }, { timeout: 1000 }),
    ).toBeTruthy();
  });

  it("a gone code shows the quiz after the check, and the code is dropped", async () => {
    answerCheckLater("gone");
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    expect(await screen.findByText("the quiz", undefined, { timeout: 1000 })).toBeTruthy();
    expect(readSaved()).toBeNull();
  });

  it("asks the API once", async () => {
    answerCheckLater("unverified");
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    await screen.findByRole("button", { name: "Continue where you left off" }, { timeout: 1000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("ResumeGate", () => {
  it("offers to continue to Check your email while the link is unopened", async () => {
    answerCheck("unverified");
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    expect(screen.queryByText("the quiz")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Continue where you left off" }));
    expect(nav.push).toHaveBeenCalledWith("/check-email");
  });

  it("offers to continue to the score once the email is verified", async () => {
    answerCheck("ready");
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    fireEvent.click(await screen.findByRole("button", { name: "Continue where you left off" }));
    expect(nav.push).toHaveBeenCalledWith("/preview");
  });

  it("shows nothing from the quiz: no name, email, score or date", async () => {
    answerCheck("ready");
    const { container } = render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    await screen.findByRole("button", { name: "Continue where you left off" });
    expect(container.textContent).not.toContain("Sam");
    expect(container.textContent).not.toContain("sam@example.com");
  });

  it("starts again: drops the code and the answers, and shows the quiz", async () => {
    answerCheck("unverified");
    writeFunnel({ answers: { age: "18-24" } });
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    fireEvent.click(await screen.findByRole("button", { name: "Start again" }));
    expect(screen.getByText("the quiz")).toBeTruthy();
    expect(readSaved()).toBeNull();
    expect(readFunnel().answers).toStrictEqual({});
  });

  it.each(["gone", "retake"])("drops a %s code without asking", async (status) => {
    answerCheck(status);
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    expect(await screen.findByText("the quiz")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue where you left off" })).toBeNull();
    expect(readSaved()).toBeNull();
  });

  it("does nothing in flow a, whatever is stored", () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    expect(screen.getByText("the quiz")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does nothing without a code", () => {
    window.localStorage.removeItem("imageshield.saved-answers.v1");
    render(<ResumeGate hold>{QUIZ}</ResumeGate>);
    expect(screen.getByText("the quiz")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
