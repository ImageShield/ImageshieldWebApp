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
const definition = vi.hoisted(() => ({ loaded: true, load: vi.fn() }));
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ quiz: definition.loaded ? QUIZ : null, error: null, reload: vi.fn() }),
  invalidateQuizDefinition: invalidate,
  loadQuizDefinition: definition.load,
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
  definition.loaded = true;
  definition.load.mockReset().mockResolvedValue(QUIZ);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const adultBox = () => screen.getByRole("checkbox", { name: /18 years old/ }) as HTMLInputElement;

function fill(email = "sam@example.com", { first = "Sam", adult = true } = {}) {
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: first } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rivera" } });
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: email } });
  if (adult && !adultBox().checked) fireEvent.click(adultBox());
}
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Get my score" }));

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
  /* Contract §1: first name, last name, email and the required 18+ box - nothing else.
     The SMS boxes stay with the phone, after the score. */
  it("asks for the names, the email and the 18+ box, and no phone or SMS boxes", () => {
    render(<EmailForm />);
    expect(screen.getByLabelText("First name")).toBeTruthy();
    expect(screen.getByLabelText("Last name")).toBeTruthy();
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(adultBox().checked).toBe(false);
    expect(screen.queryByLabelText("Phone number")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /verification codes/ })).toBeNull();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("keeps Get my score disabled until the 18+ box is ticked", () => {
    render(<EmailForm />);
    fill("sam@example.com", { adult: false });
    const button = screen.getByRole("button", { name: "Get my score" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(adultBox());
    expect(button.disabled).toBe(false);
  });

  it("is kept out of HubSpot's collected-forms capture", () => {
    const { container } = render(<EmailForm />);
    expect(container.querySelector("form")?.getAttribute("data-hs-do-not-collect")).toBe("true");
  });

  it("saves the answers, keeps the code with the name and email, and goes to Check your email", async () => {
    replyOnce(201, { resume_code: "rc-1", expires_at: "2099-01-01T00:00:00.000Z" });
    render(<EmailForm />);
    fill("Sam@Example.com ");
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
      flow: "b",
    });
    expect(readSaved()).toStrictEqual({
      code: "rc-1",
      expiresAt: "2099-01-01T00:00:00.000Z",
      firstName: "Sam",
      lastName: "Rivera",
      email: "sam@example.com",
    });
    /* The answers stay in this tab for "Change email". */
    expect(readFunnel().answers).toStrictEqual({ age: "18-24", gender: "Female" });
  });

  /* Contract §1: both names are optional; a blank one is not sent. */
  it("saves with no first name, leaving it out of the request", async () => {
    replyOnce(201, { resume_code: "rc-1", expires_at: "2099-01-01T00:00:00.000Z" });
    render(<EmailForm />);
    fill("sam@example.com", { first: "  " });
    submit();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/check-email"));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(Object.keys(body).sort()).toStrictEqual(["answers", "email", "flow", "last_name", "quiz_version"]);
    expect(readSaved()).toMatchObject({ firstName: "" });
  });

  /* Saved details fill the form in one go, faster than the quiz loads. */
  it("waits for a quiz still loading instead of failing", async () => {
    definition.loaded = false;
    let arrive: (quiz: QuizDefinition) => void = () => {};
    definition.load.mockReturnValue(new Promise<QuizDefinition>((resolve) => (arrive = resolve)));
    replyOnce(201, { resume_code: "rc-1", expires_at: "2099-01-01T00:00:00.000Z" });
    render(<EmailForm />);
    fill();
    submit();
    expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    arrive(QUIZ);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/check-email"));
  });

  it("says so when the quiz can't be loaded, and can be tried again", async () => {
    definition.loaded = false;
    definition.load.mockRejectedValue(new Error("offline"));
    render(<EmailForm />);
    fill();
    submit();
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn't load the quiz/);
    expect((screen.getByRole("button", { name: "Get my score" }) as HTMLButtonElement).disabled).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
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
    writeFunnel({ savedDetails: { lastName: "Rivera" } });
    replyOnce(201, { resume_code: "new", expires_at: "2099-02-01T00:00:00.000Z" });
    render(<EmailForm />);

    await waitFor(() =>
      expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Sam"),
    );
    expect((screen.getByLabelText("Last name") as HTMLInputElement).value).toBe("Rivera");
    /* The code they hold could only be saved with the box ticked. */
    expect(adultBox().checked).toBe(true);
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
