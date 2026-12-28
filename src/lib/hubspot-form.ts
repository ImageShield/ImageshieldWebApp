"use client";

import { readConsent } from "./consent";
import { inDemo } from "./demo/demo";

/** The HubSpot account imageshield.com runs. */
export const HUBSPOT_PORTAL_ID = "20495177";

/**
 * The HubSpot form flow b's verified emails are submitted to (design §6.1). Shivani sets
 * the form up; until its GUID is in `NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID`, nothing is sent.
 * A form GUID is not a secret - HubSpot's own embed code puts it in the page.
 */
const FORM_ID = process.env.NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID?.trim() ?? "";

export function emailFormConfigured(): boolean {
  return FORM_ID !== "";
}

function hubspotUtk(): string | undefined {
  const match = document.cookie.match(/(?:^|;\s*)hubspotutk=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : undefined;
}

/**
 * Sends HubSpot the first name and email through its Forms API, once flow b's email is
 * verified. HubSpot's "Set Contact Source" workflow reads this submission; our backend
 * sends the same contact (keyed on the same email) with the score, so whichever lands
 * first there is one contact.
 *
 * Only with marketing consent. The banner tells visitors that HubSpot collects what they
 * enter in our forms only where they enable marketing - the same rule that keeps the
 * HubSpot script, and with it flow a's form capture, off the page without it.
 *
 * The page address goes without its query string. Never pass anything else in here:
 * the resume code in particular must never reach HubSpot.
 *
 * Resolves true only when HubSpot accepted it; the caller marks the send done then.
 */
export async function submitEmailForm(fields: {
  firstName: string;
  email: string;
}): Promise<boolean> {
  if (!emailFormConfigured()) return false;
  /* A demo's address is made up for the demo: HubSpot is not told about it. */
  if (inDemo()) return false;
  if (readConsent()?.marketing !== true) return false;

  const hutk = hubspotUtk();
  try {
    const response = await fetch(
      `https://api.hsforms.com/submissions/v3/integration/submit/${HUBSPOT_PORTAL_ID}/${encodeURIComponent(FORM_ID)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          fields: [
            { objectTypeId: "0-1", name: "firstname", value: fields.firstName },
            { objectTypeId: "0-1", name: "email", value: fields.email },
          ],
          context: {
            ...(hutk ? { hutk } : {}),
            pageUri: `${window.location.origin}${window.location.pathname}`,
            pageName: document.title,
          },
        }),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}
