import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { writeSaved } from "@/lib/saved-answers";
import { PhoneStepForm } from "./PhoneStepForm";

const leave = vi.hoisted(() => vi.fn());
vi.mock("@/lib/not-eligible", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/not-eligible")>()),
  leaveForNotEligible: leave,
}));

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

const startOtp = vi.hoisted(() => vi.fn());
vi.mock("@/lib/browser-auth", () => ({ startOtp }));

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
  writeFunnel({ answers: { age: "18-24" }, contact: undefined, phone: undefined });
  nav.push.mockReset();
  leave.mockReset();
  startOtp.mockReset().mockResolvedValue({ ok: true, phone: "+15551230000", challengeId: "ch_1", resendAfter: 30 });
});

afterEach(() => {
  cleanup();
});

/* The two required boxes. The promotional one is optional, as on flow a's form. */
const tickAll = () => {
  fireEvent.click(screen.getByRole("checkbox", { name: /18 years old or older/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /verification codes and report alerts/ }));
};
const button = () => screen.getByRole("button", { name: "See my full report" }) as HTMLButtonElement;

describe("PhoneStepForm (flow b)", () => {
  it("asks the phone, the two SMS boxes and the 18+ box, all unticked", () => {
    render(<PhoneStepForm />);
    expect(screen.getByLabelText("Phone number")).toBeTruthy();
    for (const name of [/18 years old/, /verification codes/, /promotional offers/]) {
      expect((screen.getByRole("checkbox", { name }) as HTMLInputElement).checked).toBe(false);
    }
    expect(button().disabled).toBe(true);
  });

  it("needs the codes consent and the 18+ box, but not the promotional opt-in", () => {
    render(<PhoneStepForm />);
    const promo = screen.getByRole("checkbox", { name: /promotional offers/ });
    expect(promo.closest("label")?.textContent).toMatch(/opt out\. \(optional\)$/i);
    fireEvent.click(screen.getByRole("checkbox", { name: /18 years old or older/ }));
    expect(button().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /verification codes and report alerts/ }));
    expect(button().disabled).toBe(false);
  });

  it("is kept out of HubSpot's capture, with no phone field for HubSpot", () => {
    const { container } = render(<PhoneStepForm />);
    expect(container.querySelector("form")?.getAttribute("data-hs-do-not-collect")).toBe("true");
    expect(container.querySelector('input[name="phone"]')).toBeNull();
    expect(container.querySelector("[data-leadin-telephone]")).toBeNull();
  });

  it("sends the code, and carries only the first name to the verify", async () => {
    render(<PhoneStepForm />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "555 123 0000" } });
    tickAll();
    fireEvent.click(button());

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/otp"));
    expect(startOtp).toHaveBeenCalledWith({ phone: "+15551230000" });
    expect(readFunnel()).toMatchObject({
      phone: "+15551230000",
      challengeId: "ch_1",
      contact: { firstName: "Sam", ageConfirmed: true },
    });
    expect(readFunnel().contact).not.toHaveProperty("email");
    expect(readFunnel().contact).not.toHaveProperty("lastName");
  });

  it("turns away an under-18 answer still in the tab", () => {
    writeFunnel({ answers: { age: "Under 18" } });
    render(<PhoneStepForm />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "555 123 0000" } });
    tickAll();
    fireEvent.click(button());
    expect(leave).toHaveBeenCalledWith("replace");
    expect(startOtp).not.toHaveBeenCalled();
  });
});
