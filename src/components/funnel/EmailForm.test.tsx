import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import type { QuizDefinition } from "@/lib/quiz";
import { readSaved, writeSaved } from "@/lib/saved-answers";
import { EmailForm } from "./EmailForm";

const leave = vi.hoisted(() => vi.fn());
vi.mock("@/lib/not-eligible", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/not-eligible")>()),
  leaveForNotEligible: leave,
}));

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

const QUIZ: QuizDefinition = {
  quiz_version: "test-v1",
  questions: [
    { key: "age", prompt: "Age?", options: ["Under 18", "18-24"] },
    { key: "gender", prompt: "Gender?", options: ["Female", "Male"] },
  ],
};
const invalidate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ quiz: QUIZ, error: null, reload: vi.fn() }),
  invalidateQuizDefinition: invalidate,
}));

const fetchMock = vi.fn();
const replyOnce = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  window.localStorage.setItem("imageshield.flow.v1", "b");
  writeFunnel({ quizVersion: "test-v1", answers: { age: "18-24", gender: "Female" }, savedDetails: undefined });
  nav.push.mockReset();
  nav.replace.mockReset();
  leave.mockReset();
  invalidate.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function fill(email = "sam@example.com") {
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Sam" } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rivera" } });
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: email } });
}
const submit = () => fireEvent.click(screen.getByRole("button", { name: "See my score" }));

/* QA F-06: the code can't be kept on this device (storage full or refused). The
   visitor is told so on this screen; no email goes out that this tab could never
   follow up, and nothing moves them on to a Check your email page with no code. */
describe("EmailForm when this device can't keep the saved answers", () => {
  it("says so, sends nothing and stays", async () => {
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith("imageshield.saved-answers")) throw new DOMException("full", "QuotaExceededError");
      return setItem.call(this, key, value);
    });
    render(<EmailForm />);
    fill();
    submit();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/browser/i);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("saved-answers"))).toHaveLength(0);
    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe("EmailForm (flow b)", () => {
  it("asks for no phone and has no 18+ or SMS boxes", () => {
    render(<EmailForm />);
    expect(screen.queryByLabelText("Phone number")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /18 years old/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /verification codes/ })).toBeNull();
  });

  it("is kept out of HubSpot's collected-forms capture", () => {
    const { container } = render(<EmailForm />);
    expect(container.querySelector("form")?.getAttribute("data-hs-do-not-collect")).toBe("true");
  });

  it("starts the email box unticked", () => {
    render(<EmailForm />);
    expect((screen.getByRole("checkbox", { name: /Email me/ }) as HTMLInputElement).checked).toBe(false);
  });

  it("saves the answers, keeps the code with the name and email, and goes to Check your email", async () => {
    replyOnce(201, { resume_code: "rc-1", expires_at: "2099-01-01T00:00:00.000Z" });
    render(<EmailForm />);
    fill("Sam@Example.com ");
    fireEvent.click(screen.getByRole("checkbox", { name: /Email me/ }));
    submit();

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/check-email"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://test.imageshield.com/v1/quiz/saved-answers");
    expect(JSON.parse(init.body)).toStrictEqual({
      quiz_version: "test-v1",
      answers: { age: "18-24", gender: "Female" },
      email: "sam@example.com",
      first_name: "Sam",
      last_name: "Rivera",
      marketing_email_opt_in: true,
    });
    expect(readSaved()).toStrictEqual({
      code: "rc-1",
      expiresAt: "2099-01-01T00:00:00.000Z",
      firstName: "Sam",
      email: "sam@example.com",
    });
    /* The answers stay in this tab for "Change email". */
    expect(readFunnel().answers).toStrictEqual({ age: "18-24", gender: "Female" });
  });

  it("checks the email before sending anything", () => {
    render(<EmailForm />);
    fill("not-an-email");
    submit();
    expect(screen.getByRole("alert").textContent).toBe("Enter a valid email address");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a stale quiz back to be answered again, with the definition re-fetched", async () => {
    replyOnce(400, { error: "QUIZ_VERSION_INACTIVE", message: "x" });
    render(<EmailForm />);
    fill();
    submit();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"));
    expect(invalidate).toHaveBeenCalled();
    expect(readSaved()).toBeNull();
  });

  it("shows the rate limit in minutes", async () => {
    replyOnce(429, { error: "RATE_LIMITED", message: "x", retry_after: 300 });
    render(<EmailForm />);
    fill();
    submit();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too many attempts. Try again in 5 minutes.",
    );
  });

  it("replaces the code on a Change email, filled with the names already given", async () => {
    writeSaved({ code: "old", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "old@example.com" });
    writeFunnel({ savedDetails: { lastName: "Rivera", marketingEmailOptIn: false } });
    replyOnce(201, { resume_code: "new", expires_at: "2099-02-01T00:00:00.000Z" });
    render(<EmailForm />);

    await waitFor(() =>
      expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Sam"),
    );
    expect((screen.getByLabelText("Last name") as HTMLInputElement).value).toBe("Rivera");
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "new@example.com" } });
    submit();

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/check-email"));
    expect(readSaved()).toMatchObject({ code: "new", email: "new@example.com" });
  });

  it("turns away an under-18 answer", () => {
    writeFunnel({ answers: { age: "Under 18", gender: "Female" } });
    render(<EmailForm />);
    expect(leave).toHaveBeenCalledWith("replace");
  });
});
