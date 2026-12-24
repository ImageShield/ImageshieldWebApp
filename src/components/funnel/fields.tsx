"use client";

import type { ReactNode } from "react";
import { Check, ChevronDown } from "@/components/landing/icons";
import { CALLING_CODES, composePhone, DEFAULT_CALLING_CODE } from "@/lib/calling-codes";
import { PRIVACY_POLICY_URL, TERMS_URL } from "@/lib/site-nav";

/**
 * The controls the details forms share: flow a's details form (name, email, phone and
 * the boxes, all at once) and flow b's two steps (name and email first; the phone and
 * the boxes after the score). One drawing of each, so the two flows differ only in what
 * they ask when - which is all the test is meant to measure.
 */

export const FIELD =
  "h-14 w-full rounded-[14px] border-[1.6px] bg-canvas pr-4 text-base text-ink transition-colors placeholder:text-ink-placeholder focus:outline-none";

/* Clears the icon `Field` draws. The phone field keeps its own, wider inset
   instead, because the country picker sits where the icon would. */
export const FIELD_PL = "pl-[55px]";

export function Field({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="relative">
      {/* The three field icons all draw 20.25 wide, 19.5px in from the field's
          left edge. The box matches so they sit on one vertical line. */}
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-[19.5px] flex w-[20.25px] -translate-y-1/2 justify-center text-ink-faint"
      >
        {icon}
      </span>
      {children}
    </div>
  );
}

/* A link inside a consent label. Opens in a new tab so a reader checking the Privacy
   or Terms page doesn't lose the half-filled form, and stops its own click so tapping
   the link doesn't toggle the checkbox the label is wired to. */
export function LegalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="font-semibold text-brand-ink underline"
    >
      {children}
    </a>
  );
}

/* The SMS consent boxes. Same drawing as the 18+ confirmation further down - a real
   checkbox hidden under a painted box, the words as its label - so the keyboard,
   screen readers and a tap on the copy all work with no code of ours, and `peer`
   hands the focus ring to the box. Type is 13/18 rather than 14/20: these carry the
   carrier disclosures and run longer than the one-line confirmation. */
export function ConsentCheckbox({
  id,
  name,
  checked,
  onChange,
  children,
}: {
  id: string;
  name: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 text-[13px] leading-[18px] text-ink-soft"
    >
      <input
        id={id}
        name={name}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={`mt-px flex size-5 shrink-0 items-center justify-center rounded-[4px] transition-[background-color,box-shadow] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand ${
          checked
            ? "bg-brand text-ink-inverse"
            : "shadow-[inset_0_0_0_1.61px_var(--color-line-strong)]"
        }`}
      >
        {checked ? <Check className="size-5" /> : null}
      </span>
      <span>{children}</span>
    </label>
  );
}

/** The picked country's entry and its calling code. */
export function callingCodeOf(country: string) {
  const selected = CALLING_CODES.find((c) => c.label === country);
  return { selected, callingCode: selected?.code ?? DEFAULT_CALLING_CODE };
}

/**
 * The phone number with its country picker.
 *
 * `hubspotPhone` adds the off-screen field HubSpot's collected-forms script takes the
 * phone from. Flow a wants it; flow b's phone step is excluded from that capture
 * altogether (HubSpot hears about flow b's contact by its verified email instead), so
 * it leaves the field out.
 */
export function PhoneField({
  ids,
  country,
  onCountry,
  phone,
  onPhone,
  hubspotPhone,
}: {
  ids: string;
  country: string;
  onCountry: (value: string) => void;
  phone: string;
  onPhone: (value: string) => void;
  hubspotPhone: boolean;
}) {
  const { selected, callingCode } = callingCodeOf(country);
  return (
    <>
      {/*
       * The design draws the picker inside the field's LEFT edge, with a rule
       * between it and the digits, so the two read as one control rather than a
       * box with a badge parked in it. That is also the order the number is
       * spoken and dialled in - country first, then the digits - so the eye
       * crosses the field once instead of jumping back for the code.
       *
       * It takes the slot the other fields give their icon, so this field carries
       * none: the flag says "phone number" more plainly than a chat bubble would.
       *
       * The three insets are measured off the design - the picker starts 28px in,
       * the rule lands at 108px, the digits at 120px - and the picker is boxed at
       * 80px so the longest code on the list (+971) still clears the rule.
       */}
      <div className="relative">
        <label htmlFor={`${ids}-phone`} className="sr-only">
          Phone number
        </label>
        <input
          id={`${ids}-phone`}
          name="national-number"
          type="text"
          inputMode="tel"
          autoComplete="tel-national"
          required
          placeholder="Phone number"
          value={phone}
          onChange={(e) => onPhone(e.target.value)}
          className={`${FIELD} border-line-soft pl-[120px] focus:border-brand`}
        />
        {/*
         * What HubSpot's collected-forms script reads as the phone: the full
         * number with its country code, composed exactly as it is sent for the
         * OTP. The field above only ever holds the local digits - the code lives
         * in the <select> - so HubSpot used to store a number with no country.
         *
         * The script takes the FIRST field it rates as a phone, and everything
         * it did not pick it still sends along as a plain field of that name.
         * Two phone-looking inputs therefore gave HubSpot two values for one
         * property ("6783725800;+16783725800"). Hence both halves of this setup:
         *  - the visible field is `type="text"` (with `inputMode="tel"` for the
         *    keypad), so it is not a `type="tel"` candidate; and
         *  - this one carries `data-leadin-telephone`, the script's own marker,
         *    which outranks every other rule - so it is the one contact phone and
         *    is not repeated as a loose "phone" field.
         * If either half goes, the duplicate comes back. `DetailsForm.test.tsx`
         * replays the script's selection to guard it.
         *
         * Off-screen rather than `type="hidden"`, because HubSpot ignores hidden
         * fields. Out of the tab order and the accessibility tree, so nobody
         * meets it but the script.
         */}
        {hubspotPhone ? (
          <input
            name="phone"
            type="tel"
            data-leadin-telephone="true"
            tabIndex={-1}
            aria-hidden
            autoComplete="off"
            readOnly
            value={composePhone(callingCode, phone)}
            className="pointer-events-none absolute -left-[9999px] size-px opacity-0"
          />
        ) : null}
        <label htmlFor={`${ids}-code`} className="sr-only">
          Country calling code
        </label>
        {/*
         * Still a native <select>, because the OS picker is the kindest thing on a
         * phone: it scrolls, it takes type-ahead, and it needs no outside-tap or
         * arrow-key handling of ours. The one thing it cannot do is show a different
         * string open and closed, and the two pull opposite ways - the open list is
         * only readable with country names on it, while the closed control has to
         * fit inside the phone field next to the digits, where a name will not go.
         * Dial codes alone was the wrong half to keep: a bare column of "+353, +27,
         * +33" asks the reader to know the codes already.
         *
         * So the <select> carries the names and is laid transparent over a display
         * of our own, which shows the flag and the code and takes no taps of its
         * own. `peer` passes the real control's focus and hover through to it, so
         * the thing that looks like the control still reacts like one - in ink
         * rather than a border, which the design does not draw around the picker.
         *
         * Keyed by country, not by calling code: the US and Canada both send +1,
         * and two <option>s sharing a value both come up selected - the browser
         * then shows whichever is last, so picking the US displayed Canada.
         */}
        <div className="absolute top-1/2 left-7 h-8 w-20 -translate-y-1/2">
          <select
            id={`${ids}-code`}
            name="country"
            value={country}
            onChange={(e) => onCountry(e.target.value)}
            /* `text-base`, invisible though it is: iOS zooms the page in on a
               focused control drawn below 16px. */
            className="peer absolute inset-0 size-full cursor-pointer appearance-none text-base opacity-0"
          >
            {/* Name first: the browser's type-ahead matches the start of each
                option's text, and a leading flag left nothing for a typed
                letter to match. */}
            {CALLING_CODES.map((option) => (
              <option key={option.label} value={option.label}>
                {option.label} {option.flag} (+{option.code})
              </option>
            ))}
          </select>
          <span
            aria-hidden
            className="pointer-events-none flex h-full items-center gap-1.5 text-sm font-medium text-ink-muted transition-colors peer-hover:text-ink peer-focus-visible:text-brand"
          >
            <span className="text-base leading-none">{selected?.flag}</span>+
            {callingCode}
            <ChevronDown className="size-4 text-ink-faint" />
          </span>
        </div>
        {/* The rule between picker and digits. Its own element rather than a
            border on either side: it stops short of the field's top and bottom,
            which a border on a full-height box cannot do. */}
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-[108px] h-[30px] w-px -translate-y-1/2 bg-line-soft"
        />
      </div>
    </>
  );
}

/** The two SMS opt-ins, directly under the phone they consent to texts on. */
export function SmsConsent({
  ids,
  smsConsent,
  onSmsConsent,
  smsMarketing,
  onSmsMarketing,
}: {
  ids: string;
  smsConsent: boolean;
  onSmsConsent: (value: boolean) => void;
  smsMarketing: boolean;
  onSmsMarketing: (value: boolean) => void;
}) {
  return (
    <>
      {/* The two SMS opt-ins, directly under the phone they consent to texts on.
          Same checkbox drawing as the 18+ box below, one notch smaller in type so
          the carrier disclosures don't crowd the field. The first is required to
          send (with the 18+ box); the promotional one is optional and says so. The
          forms' buttons guard on the required ones. The Privacy and Terms links open
          in a new tab and stop their click from reaching the label, so following
          one doesn't also toggle the box. */}
      <ConsentCheckbox
        id={`${ids}-sms`}
        name="sms-consent"
        checked={smsConsent}
        onChange={onSmsConsent}
      >
        I agree to receive verification codes and report alerts from ImageShield by
        text. Message frequency varies. Msg &amp; data rates may apply. Reply STOP to
        opt out or HELP for help.{" "}
        <LegalLink href={PRIVACY_POLICY_URL}>Privacy Policy</LegalLink>
        {" | "}
        <LegalLink href={TERMS_URL}>Terms</LegalLink>
      </ConsentCheckbox>

      <ConsentCheckbox
        id={`${ids}-sms-promo`}
        name="sms-marketing-consent"
        checked={smsMarketing}
        onChange={onSmsMarketing}
      >
        Yes, I&apos;d also like to receive promotional offers from ImageShield by
        text. Up to 4 messages per month. Msg &amp; data rates may apply. Consent
        is not a condition of purchase. Reply STOP to opt out.{" "}
        <span className="font-semibold text-ink">(Optional)</span>
      </ConsentCheckbox>
    </>
  );
}

/** "I confirm that I am 18 years old or older" - in place of a date of birth. */
export function AdultConfirm({
  ids,
  checked,
  onChange,
}: {
  ids: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <>
      {/* In place of the date-of-birth field, which is gone: the funnel no longer
          asks for a birth date at all. The box is the quiz's own "select all
          that apply" checkbox - 20px on a 4px radius, a 1.61px inset outline at
          rest, brand fill and tick when on - so it reads as the same control
          the visitor has just been using. See QuizFlow for why the outline is a
          shadow rather than a border.

          Under the drawing is a real checkbox, hidden but not removed, so the
          keyboard, screen readers and `required` all work without code of ours,
          and the words are its label, so a tap on them toggles it too. It can't
          show focus itself, so `peer` hands the ring to the box. The box sits on
          the first line of the 14/20 copy, which wraps on a narrow phone.

          Last in the column rather than where the date sat, so the four text
          fields still read as one block and the confirmation sits next to the
          button it unlocks. */}
      <label
        htmlFor={`${ids}-adult`}
        className="flex cursor-pointer items-start gap-3 text-sm text-ink-soft"
      >
        <input
          id={`${ids}-adult`}
          name="age-confirmed"
          type="checkbox"
          required
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden
          className={`flex size-5 shrink-0 items-center justify-center rounded-[4px] transition-[background-color,box-shadow] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand ${
            checked
              ? "bg-brand text-ink-inverse"
              : "shadow-[inset_0_0_0_1.61px_var(--color-line-strong)]"
          }`}
        >
          {checked ? <Check className="size-5" /> : null}
        </span>
        I confirm that I am 18 years old or older
      </label>
    </>
  );
}
