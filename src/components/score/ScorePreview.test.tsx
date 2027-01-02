import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSaved, writeSaved } from "@/lib/saved-answers";
import { STORE_LINKS } from "@/lib/site-nav";
import { ScorePreview } from "./ScorePreview";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("@/lib/use-quiz-definition", () => ({ invalidateQuizDefinition: vi.fn() }));
vi.mock("@/lib/browser-auth", () => ({ startOtp: vi.fn() }));

const fetchMock = vi.fn();
const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

const ENVELOPE = {
  score: {
    live: 64,
    band: "moderate risk",
    risk_factors: [{ kind: "quiz", key: "age", title: "Age", line: "SECRET FACTOR LINE", points: 6 }],
  },
  scope_note: "scope",
  general_recommendations: [{ title: "SECRET RECOMMENDATION", body: "b", link: null }],
};

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("imageshield.flow.v1", "b");
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
  nav.replace.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  vi.unstubAllGlobals();
});

describe("ScorePreview", () => {
  it("shows the score and band addressed to the first name, with the phone step under it", async () => {
    answer(200, ENVELOPE);
    render(<ScorePreview />);
    expect(await screen.findByText(/Sam, your risk of likeness abuse is/)).toBeTruthy();
    expect(screen.getByText("Moderate.")).toBeTruthy();
    expect(screen.getByLabelText("Phone number")).toBeTruthy();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toStrictEqual({ resume_code: "rc-1" });
  });

  it("puts none of the factor or recommendation words on the page before the code", async () => {
    answer(200, ENVELOPE);
    const { container } = render(<ScorePreview />);
    await screen.findByText(/your risk of likeness abuse is/);
    expect(container.textContent).not.toContain("SECRET FACTOR LINE");
    expect(container.textContent).not.toContain("SECRET RECOMMENDATION");
  });

  it("goes back to Check your email while the link is unopened", async () => {
    answer(409, { error: "SAVED_ANSWERS_EMAIL_UNVERIFIED", message: "x" });
    render(<ScorePreview />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/check-email"));
    expect(readSaved()).not.toBeNull();
  });

  it.each([
    [409, "QUIZ_VERSION_INACTIVE"],
    [404, "SAVED_ANSWERS_NOT_FOUND"],
  ])("drops the code and starts the quiz on %i %s", async (status, error) => {
    answer(status, { error, message: "x" });
    render(<ScorePreview />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"));
    expect(readSaved()).toBeNull();
  });
});

describe("ScorePreview, the stakeholder messaging round", () => {
  it("asks for the mobile number with the stakeholder's heading and says why", async () => {
    answer(200, ENVELOPE);
    render(<ScorePreview />);
    const heading = await screen.findByRole("heading", { name: "Continue in the free ImageShield app" });
    const card = heading.parentElement!;
    expect(card.textContent).toContain(
      "Enter your mobile number below and we'll text you a link so that we can transfer your score and safety recommendations from this website to the free ImageShield app.",
    );
    expect(screen.queryByText(/See what's behind your score/)).toBeNull();
  });

  it("lists what confirming the number opens, beside the phone field and its button", async () => {
    answer(200, ENVELOPE);
    render(<ScorePreview />);
    const list = await screen.findByRole("list", { name: /After you confirm your number/ });
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toStrictEqual([
      "Why you've gotten your score",
      "Recommendations on how to improve your score and your online safety",
      "Actions you can take right now to better protect yourself and your family",
    ]);
    expect(screen.getByLabelText("Phone number")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Text me my code" })).toBeTruthy();
  });

  it("offers the app, with both store links opening in a new tab, and says to enter the number first", async () => {
    answer(200, ENVELOPE);
    render(<ScorePreview />);
    const heading = await screen.findByRole("heading", { name: "Get the ImageShield app" });
    const section = heading.closest("section")!;
    expect(section.textContent).toContain("Enter your number above first");
    const play = screen.getByRole("link", { name: /Google Play/ });
    const apple = screen.getByRole("link", { name: /App Store/ });
    expect(play.getAttribute("href")).toBe(STORE_LINKS.googlePlay);
    expect(apple.getAttribute("href")).toBe(STORE_LINKS.appStore);
    for (const link of [play, apple]) expect(link.getAttribute("target")).toBe("_blank");
  });

  it("keeps the report locked: shapes only, still none of the real words, with the new copy", async () => {
    answer(200, ENVELOPE);
    const { container } = render(<ScorePreview />);
    await screen.findByRole("heading", { name: "Continue in the free ImageShield app" });
    expect(container.textContent).not.toContain("SECRET FACTOR LINE");
    expect(container.textContent).not.toContain("SECRET RECOMMENDATION");
    expect(container.textContent).not.toContain("Age");
    expect(container.querySelector(".blur-\\[2px\\]")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("shows neither the phone step nor the app before the score has loaded", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<ScorePreview />);
    expect(screen.queryByRole("heading", { name: "Continue in the free ImageShield app" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Get the ImageShield app" })).toBeNull();
  });
});
