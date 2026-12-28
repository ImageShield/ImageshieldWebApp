import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFunnel } from "@/lib/funnel-state";
import { DetailsForm } from "./DetailsForm";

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
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ quiz: null }),
}));

const mockStartOtp = vi.fn();
vi.mock("@/lib/browser-auth", () => ({
  startOtp: (...args: unknown[]) => mockStartOtp(...args),
}));

const CONFIRM = "I confirm that I am 18 years old or older";
const SMS_TXN = /receive verification codes and report alerts/i;
const SMS_PROMO = /promotional offers/i;

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  writeFunnel({ answers: { age: "18-24" }, phone: undefined, resendAfter: undefined });
  mockStartOtp.mockReset().mockResolvedValue({
    ok: true,
    phone: "+15551230000",
    challengeId: "ch_123",
    resendAfter: 30,
  });
});

afterEach(() => {
  cleanup();
});

function fillDetails() {
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Ada" } });
  fireEvent.change(screen.getByLabelText("Last name"), {
    target: { value: "Lovelace" },
  });
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "ada@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Phone number"), {
    target: { value: "555 123 0000" },
  });
}

const submitButton = () => screen.getByRole("button", { name: "Get my score" });

/* The send is gated on all three consent boxes, so every test that wants to reach the
   OTP step has to tick them all. */
function agreeAll() {
  fireEvent.click(screen.getByRole("checkbox", { name: CONFIRM }));
  fireEvent.click(screen.getByRole("checkbox", { name: SMS_TXN }));
  fireEvent.click(screen.getByRole("checkbox", { name: SMS_PROMO }));
}

describe("DetailsForm", () => {
  it("shows the 18+ checkbox, unticked", () => {
    render(<DetailsForm />);
    const box = screen.getByRole("checkbox", { name: CONFIRM });
    expect((box as HTMLInputElement).checked).toBe(false);
    expect((box as HTMLInputElement).required).toBe(true);
  });

  it("shows both SMS consent boxes under the phone, unticked", () => {
    render(<DetailsForm />);
    const txn = screen.getByRole("checkbox", { name: SMS_TXN }) as HTMLInputElement;
    const promo = screen.getByRole("checkbox", { name: SMS_PROMO }) as HTMLInputElement;
    expect(txn.checked).toBe(false);
    expect(promo.checked).toBe(false);
  });

  it("links the Privacy and Terms policies, each opening in a new tab", () => {
    render(<DetailsForm />);
    const privacy = screen.getByRole("link", {
      name: "Privacy Policy",
    }) as HTMLAnchorElement;
    const terms = screen.getByRole("link", { name: "Terms" }) as HTMLAnchorElement;
    expect(privacy.href).toBe("https://imageshield.com/privacy-policy");
    expect(terms.href).toBe("https://imageshield.com/terms-and-conditions");
    expect(privacy.target).toBe("_blank");
    expect(terms.target).toBe("_blank");
  });

  it("keeps the visible phone field a text input with the tel keypad", () => {
    render(<DetailsForm />);
    const visible = screen.getByLabelText("Phone number") as HTMLInputElement;
    expect(visible.name).toBe("national-number");
    // Not `type="tel"`: HubSpot's collected-forms script rates every tel input a
    // phone candidate. `inputMode` still brings up the phone keypad.
    expect(visible.type).toBe("text");
    expect(visible.getAttribute("inputmode")).toBe("tel");
    expect(visible.autocomplete).toBe("tel-national");
    expect(visible.required).toBe(true);
    expect(visible.hasAttribute("data-leadin-telephone")).toBe(false);
  });

  it("gives HubSpot the phone with its country code, in one marked field", () => {
    const { container } = render(<DetailsForm />);
    fillDetails();
    fireEvent.change(screen.getByLabelText("Country calling code"), {
      target: { value: "United Kingdom" },
    });

    const fields = container.querySelectorAll<HTMLInputElement>('input[name="phone"]');
    expect(fields).toHaveLength(1);
    const international = fields[0];
    expect(international.type).not.toBe("hidden");
    expect(international.getAttribute("data-leadin-telephone")).toBe("true");
    expect(international.value).toBe("+445551230000");
    expect(international.readOnly).toBe(true);
    expect(international.tabIndex).toBe(-1);
    // The visible field keeps only the local digits, under a name that isn't "phone".
    expect((screen.getByLabelText("Phone number") as HTMLInputElement).value).toBe(
      "555 123 0000",
    );
  });

  it("keeps the composed number in step with the country and the typed digits", () => {
    const { container } = render(<DetailsForm />);
    const international = () =>
      container.querySelector<HTMLInputElement>('input[name="phone"]')!;
    expect(international().value).toBe("");
    fireEvent.change(screen.getByLabelText("Phone number"), {
      target: { value: "(678) 372-5800" },
    });
    expect(international().value).toBe("+16783725800");
    fireEvent.change(screen.getByLabelText("Country calling code"), {
      target: { value: "India" },
    });
    expect(international().value).toBe("+916783725800");
  });

  /*
   * The regression this form had: HubSpot stored "6783725800;+16783725800".
   *
   * HubSpot's collected-forms script (js.hscollectedforms.net/collectedforms.js,
   * read 2026-12-16) scrapes the form like this. It collects every input and select
   * except type hidden/submit/button/radio/password/reset/image and inline
   * `display:none` (so an off-screen or transparent field is still collected). It then
   * picks ONE contact phone from the fields whose value has more than five digits
   * once `+ ( ) . - x` are stripped, in this order, first match wins:
   *   1. a field with a `data-leadin-telephone` attribute (checked across all fields)
   *   2. `type="tel"`
   *   3. a name in PHONE_NAMES
   *   4. a label containing one of PHONE_LABELS
   * The picked field leaves the list; every other field is sent as a plain field
   * under its own name, and HubSpot's own `phone` property takes a field named
   * "phone". Two phone values for one property is what produced the `;` pair.
   *
   * This replays that selection, so the test fails if the markup would again hand
   * HubSpot a second phone, whatever attribute is the one that changed. It is a copy
   * of a script HubSpot hosts and can change: re-check it against the live file if
   * HubSpot data ever shows two values again.
   */
  const PHONE_NAMES = [
    "tel",
    "tele",
    "phone",
    "telephone",
    "your-phone",
    "phone-number",
    "phonenumber",
  ];
  const PHONE_LABELS = ["telephone", "phone", "your number", "contact number"];
  const SKIPPED_TYPES = [
    "submit",
    "button",
    "hidden",
    "radio",
    "password",
    "reset",
    "image",
  ];
  type Scraped = {
    type: string;
    name: string;
    value: string;
    label: string;
    marked: boolean;
  };

  function scrape(form: HTMLElement): Scraped[] {
    const labelOf = (el: HTMLElement) =>
      (el.id && form.querySelector(`label[for="${el.id}"]`)?.textContent) || "";
    const inputs = Array.from(
      form.querySelectorAll<HTMLInputElement>("input, textarea"),
    )
      .filter((el) => !SKIPPED_TYPES.includes(el.type) && el.style.display !== "none")
      .map((el) => ({
        type: el.type,
        name: el.name,
        value: el.type === "checkbox" ? (el.checked ? "Checked" : "Not Checked") : el.value,
        label: labelOf(el).trim(),
        marked: Boolean(el.getAttribute("data-leadin-telephone")),
      }));
    const selects = Array.from(form.querySelectorAll<HTMLSelectElement>("select")).map(
      (el) => ({
        type: "select",
        name: el.name,
        value: el.selectedOptions[0]?.textContent ?? "",
        label: labelOf(el).trim(),
        marked: false,
      }),
    );
    return [...inputs, ...selects];
  }

  function hubspotPhoneSelection(form: HTMLElement) {
    const fields = scrape(form);
    const looksLikeAPhone = (f: Scraped) => {
      const digits = f.value.replace(/\+| |\(|\)|\.|-|x/g, "");
      return !Number.isNaN(Number(digits)) && digits.length > 5;
    };
    const valid = fields.filter(looksLikeAPhone);
    const contactPhone =
      fields.find((f) => f.marked) ??
      valid.find((f) => f.type === "tel") ??
      valid.find((f) => PHONE_NAMES.includes(f.name.toLowerCase())) ??
      valid.find((f) => PHONE_LABELS.some((l) => f.label.toLowerCase().includes(l)));
    const plainFields = fields.filter((f) => f !== contactPhone);
    /* Every phone value HubSpot would end up holding for its `phone` property. */
    const phoneValues = [
      ...(contactPhone ? [contactPhone.value] : []),
      ...plainFields
        .filter((f) => PHONE_NAMES.includes(f.name.toLowerCase()))
        .map((f) => f.value),
    ];
    return { contactPhone, plainFields, phoneValues };
  }

  it("replays HubSpot's phone selection: one phone, in E.164", () => {
    const { container } = render(<DetailsForm />);
    fillDetails();
    fireEvent.change(screen.getByLabelText("Country calling code"), {
      target: { value: "United States" },
    });
    fireEvent.change(screen.getByLabelText("Phone number"), {
      target: { value: "678 372 5800" },
    });

    const { contactPhone, plainFields, phoneValues } = hubspotPhoneSelection(
      container.querySelector("form")!,
    );
    expect(contactPhone?.name).toBe("phone");
    expect(contactPhone?.value).toBe("+16783725800");
    // Not repeated as a loose field, and no other field is a phone by name or type.
    expect(plainFields.filter((f) => PHONE_NAMES.includes(f.name.toLowerCase()))).toEqual(
      [],
    );
    expect(plainFields.filter((f) => f.type === "tel")).toEqual([]);
    expect(phoneValues).toEqual(["+16783725800"]);
    expect(phoneValues.join(";")).not.toContain(";");
  });

  it.each([
    ["United Kingdom", "7700 900123", "+447700900123"],
    ["Canada", "(416) 555-0199", "+14165550199"],
    ["India", "98765 43210", "+919876543210"],
  ])("sends one E.164 phone to HubSpot for %s", (country, typed, expected) => {
    const { container } = render(<DetailsForm />);
    fireEvent.change(screen.getByLabelText("Country calling code"), {
      target: { value: country },
    });
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: typed } });
    const { phoneValues } = hubspotPhoneSelection(container.querySelector("form")!);
    expect(phoneValues).toEqual([expected]);
  });

  it("still sends one phone when the visitor types the country code themselves", () => {
    const { container } = render(<DetailsForm />);
    fireEvent.change(screen.getByLabelText("Phone number"), {
      target: { value: "+447700900123" },
    });
    const { phoneValues } = hubspotPhoneSelection(container.querySelector("form")!);
    expect(phoneValues).toEqual(["+447700900123"]);
  });

  it("would have caught the old markup: two tel fields gave HubSpot two phones", () => {
    // The form as commit 3b00e340 left it, with no marker and a tel-type visible field.
    const form = document.createElement("form");
    form.innerHTML = `
      <label for="p">Phone number</label>
      <input id="p" name="national-number" type="tel" value="6783725800">
      <input name="phone" type="tel" value="+16783725800">`;
    const { contactPhone, phoneValues } = hubspotPhoneSelection(form);
    expect(contactPhone?.name).toBe("national-number");
    expect(phoneValues).toEqual(["6783725800", "+16783725800"]);
    expect(phoneValues.join(";")).toBe("6783725800;+16783725800");
  });

  it("pins what each half of the fix does on its own", () => {
    // Marker alone is enough to name the contact phone...
    const marked = document.createElement("form");
    marked.innerHTML = `
      <input name="national-number" type="tel" value="6783725800">
      <input name="phone" type="tel" data-leadin-telephone="true" value="+16783725800">`;
    expect(hubspotPhoneSelection(marked).contactPhone?.value).toBe("+16783725800");
    // ...but without it, a text-type visible field still leaves the tel field to win.
    const typed = document.createElement("form");
    typed.innerHTML = `
      <input name="national-number" type="text" value="6783725800">
      <input name="phone" type="tel" value="+16783725800">`;
    expect(hubspotPhoneSelection(typed).phoneValues).toEqual(["+16783725800"]);
  });

  it("starts every country option with its name, so typing a letter finds it", () => {
    render(<DetailsForm />);
    const options = Array.from(
      (screen.getByLabelText("Country calling code") as HTMLSelectElement).options,
    );
    for (const option of options) {
      expect(option.text.startsWith(option.value)).toBe(true);
    }
    expect(options.find((o) => o.value === "India")?.text).toBe("India 🇮🇳 (+91)");
  });

  it("no longer asks for a date of birth", () => {
    const { container } = render(<DetailsForm />);
    expect(screen.queryByLabelText(/date of birth/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/date of birth/i)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      container.querySelector(
        'input[name="dob"], input[type="date"], input[autocomplete^="bday"]',
      ),
    ).toBeNull();
  });

  it("labels the promotional box optional and doesn't require it", () => {
    render(<DetailsForm />);
    const promo = screen.getByRole("checkbox", { name: SMS_PROMO });
    expect(promo.closest("label")?.textContent).toMatch(/opt out\. \(optional\)$/i);
  });

  it("keeps the button disabled until the two required boxes are ticked", () => {
    render(<DetailsForm />);
    fillDetails();
    const disabled = () => (submitButton() as HTMLButtonElement).disabled;
    expect(disabled()).toBe(true);

    // Each required box on its own leaves the button locked.
    fireEvent.click(screen.getByRole("checkbox", { name: CONFIRM }));
    expect(disabled()).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: SMS_TXN }));
    // The promotional box stays unticked: it's optional.
    expect(disabled()).toBe(false);

    // Clearing a required one re-locks it.
    fireEvent.click(screen.getByRole("checkbox", { name: SMS_TXN }));
    expect(disabled()).toBe(true);
  });

  it("sends nothing if the form is submitted without the tick", () => {
    const { container } = render(<DetailsForm />);
    fillDetails();
    fireEvent.submit(container.querySelector("form")!);
    expect(mockStartOtp).not.toHaveBeenCalled();
  });

  it("sends the confirmation, and no birth date, once ticked", async () => {
    render(<DetailsForm />);
    fillDetails();
    agreeAll();
    fireEvent.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith("/otp"));
    expect(mockStartOtp).toHaveBeenCalledTimes(1);
    const contact = mockStartOtp.mock.calls[0][0];
    expect(contact).toMatchObject({
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
      ageConfirmed: true,
      phone: "+15551230000",
    });
  });

  it("keeps no birth date in this tab's storage", async () => {
    render(<DetailsForm />);
    fillDetails();
    agreeAll();
    fireEvent.click(submitButton());
    await waitFor(() => expect(push).toHaveBeenCalled());

    const kept = JSON.parse(window.sessionStorage.getItem("imageshield.funnel.v1")!);
    expect(JSON.stringify(kept)).not.toMatch(/dob|birth|2005/i);
  });

  describe("an under-18 answer", () => {
    beforeEach(() => writeFunnel({ answers: { age: "13-17" } }));

    it("is sent to the not-eligible page", () => {
      render(<DetailsForm />);
      expect(leave).toHaveBeenCalledWith("replace");
      expect(replace).not.toHaveBeenCalled();
    });

    it("is sent there on the live quiz's spelling too", () => {
      writeFunnel({ answers: { age: "Under 18" } });
      render(<DetailsForm />);
      expect(leave).toHaveBeenCalledWith("replace");
      expect(replace).not.toHaveBeenCalled();
    });

    it("cannot send a code, even with the boxes ticked", () => {
      render(<DetailsForm />);
      fillDetails();
      agreeAll();
      fireEvent.click(submitButton());
      expect(mockStartOtp).not.toHaveBeenCalled();
    });
  });

  it("lets an adult answer through", () => {
    render(<DetailsForm />);
    expect(replace).not.toHaveBeenCalled();
  });

  it("still shows an error from client-side validation", async () => {
    render(<DetailsForm />);
    // Fill only first name and email, leave phone empty
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Ada" } });
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "ada@example.com" },
    });
    agreeAll();
    fireEvent.click(submitButton());

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Enter your number with its country code",
    );
    expect(push).not.toHaveBeenCalled();
  });
});

describe("recording the visit's details (contract §0)", () => {
  afterEach(() => {
    window.localStorage.removeItem("imageshield.visit.v1");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends the email and phone, and moves on without waiting for the answer", async () => {
    vi.stubEnv("NEXT_PUBLIC_IMAGESHIELD_API_URL", "https://api.test");
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    window.localStorage.setItem(
      "imageshield.visit.v1",
      JSON.stringify({ code: "v-1", openedAt: Date.now() }),
    );
    render(<DetailsForm />);
    fillDetails();
    agreeAll();
    fireEvent.click(submitButton());
    await waitFor(() => expect(push).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.test/v1/quiz/visits/details");
    expect(JSON.parse(String(init.body))).toStrictEqual({
      visit_code: "v-1",
      email: "ada@example.com",
      phone_e164: "+15551230000",
    });
  });
});
