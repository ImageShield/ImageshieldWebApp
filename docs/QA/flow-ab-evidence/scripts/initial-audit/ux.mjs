/* eslint-disable @typescript-eslint/no-unused-vars -- archived as run in the initial audit (c5d3e5c) */
import fs from "node:fs";
import { launch, newCtx, watch, BASE, SHOTS, consent, doQuiz, tick, fillPhone, enterOtp, waitScore, storage, record, results, verifyLinkFor, toEmailStep, fillEmail } from "./lib.mjs";
const RUN = Date.now().toString(36); const PH = String(Date.now()).slice(-6);
const b = await launch(); const out = {};
const allDL = (p) => p.evaluate(() => JSON.parse(JSON.stringify(window.dataLayer || [], (k, v) => (typeof v === "function" ? undefined : v))));
const fbq = (p) => p.evaluate(() => JSON.parse(JSON.stringify((window.fbq && window.fbq.queue) || [])));
// 1. analytics: flow B full path with consent accepted
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  const email = "an." + RUN + "@example.test";
  await toEmailStep(p, { consentChoice: "Accept all" });
  await fillEmail(p, { first: "Ana", email, marketing: true });
  await p.getByRole("button", { name: "See my score" }).click(); await p.waitForURL(/check-email/);
  const v = await ctx.newPage(); await v.goto(await verifyLinkFor(email)); await v.close();
  await p.waitForURL(/preview/, { timeout: 8000 }); await p.waitForTimeout(1200);
  await fillPhone(p, "2028" + PH); await tick(p, "sms-consent"); await tick(p, "age-confirmed");
  await p.getByRole("button", { name: "See my full report" }).click(); await enterOtp(p); await waitScore(p);
  const dl = await allDL(p);
  const events = dl.filter((e) => e && e.event && !String(e.event).startsWith("gtm."));
  out.flowBEvents = events.map((e) => e.event);
  out.sampleEvent = events.find((e) => e.event === "email_verified");
  record("AN.1", "flow b full path event order", null, out.flowBEvents.join(","));
  record("AN.2", "every event carries flow=b", events.every((e) => e.flow === "b"), [...new Set(events.map((e) => e.flow))].join("/"));
  const steps = ["quiz_complete", "details_submitted", "email_verified", "score_preview_shown", "code_verified", "score_shown"];
  const order = steps.map((s) => out.flowBEvents.indexOf(s));
  record("AN.3", "each step event fires exactly once, in funnel order", steps.every((s) => out.flowBEvents.filter((e) => e === s).length === 1) && order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), steps.map((s) => `${s}×${out.flowBEvents.filter((e) => e === s).length}`).join(" "));
  const code = "x"; const s = JSON.stringify(dl);
  record("AN.4", "no email, phone or name in dataLayer", !s.includes(email) && !s.includes(PH) && !s.includes("Ana"));
  const fq = await fbq(p); out.fbq = fq.map((c) => c.slice(0, 2));
  record("AN.5", "Meta Pixel calls carry no email/phone/code", !JSON.stringify(fq).includes(email) && !JSON.stringify(fq).includes(PH), JSON.stringify(out.fbq).slice(0, 300));
  out.postConsentHosts = [...new Set(log.external.map((u) => new URL(u).host))];
  record("AN.6", "HubSpot Forms API sent once", log.hsforms.length === 1);
  await ctx.close();
}
// 2. third-party requests before consent, flow a vs b
for (const f of ["a", "b"]) {
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await p.goto(BASE + "/quiz?flow=" + f); await p.waitForTimeout(1500);
  await p.goto(BASE + "/quiz/questions"); await p.waitForTimeout(1500);
  out["preConsent_" + f] = [...new Set(log.external.map((u) => new URL(u).host))];
  record("PR." + f, `flow ${f}: third-party requests before any consent choice`, out["preConsent_" + f].length === 0, out["preConsent_" + f].join(",") || "none");
  const dl = await allDL(p);
  out["preConsentDL_" + f] = dl.map((e) => e.event || (Array.isArray(e) ? e[0] + ":" + e[1] : Object.keys(e).join("|"))).slice(0, 12);
  await ctx.close();
}
// 3. responsive + 4. a11y
const VPS = { mobile: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 } };
for (const [name, vp] of Object.entries(VPS)) {
  const ctx = await newCtx(b, { viewport: vp, isMobile: name === "mobile", hasTouch: true }); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  const email = name + "." + RUN + "@example.test";
  await toEmailStep(p);
  const ov = async (label) => { const o = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); record(`RS.${name}.${label}`, `${name}: no horizontal overflow on ${label}`, o <= 0, `${o}px`); };
  await p.screenshot({ path: SHOTS + `${name}-email.png`, fullPage: true }); await ov("email");
  await fillEmail(p, { email });
  await p.getByRole("button", { name: "See my score" }).click(); await p.waitForURL(/check-email/); await p.waitForTimeout(500);
  await p.screenshot({ path: SHOTS + `${name}-check-email.png`, fullPage: true }); await ov("check-email");
  const v = await ctx.newPage(); await v.goto(await verifyLinkFor(email)); await v.close();
  await p.waitForURL(/preview/, { timeout: 8000 }); await p.waitForTimeout(1500);
  await p.screenshot({ path: SHOTS + `${name}-preview.png`, fullPage: true }); await ov("preview");
  await ctx.close();
}
{
  const ctx = await newCtx(b); const p = watch(await ctx.newPage(), ctx.__log);
  await toEmailStep(p);
  const unnamed = await p.evaluate(() => [...document.querySelectorAll("input:not([type=hidden]),button,select")].filter((e) => {
    const n = (e.labels && e.labels.length) || e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || (e.tagName === "BUTTON" && e.innerText.trim());
    return !n && !e.closest("[aria-hidden=true]") && e.tabIndex >= 0;
  }).map((e) => e.outerHTML.slice(0, 100)));
  record("AX.1", "/email: every control has an accessible name", unnamed.length === 0, unnamed.join(" | "));
  await p.locator("body").click({ position: { x: 5, y: 300 } });
  const order = [];
  await p.locator('input[name="given-name"]').focus();
  for (let i = 0; i < 6; i++) { order.push(await p.evaluate(() => { const e = document.activeElement; return e.name || e.getAttribute("aria-label") || e.innerText?.trim().slice(0, 30) || e.tagName; })); await p.keyboard.press("Tab"); }
  record("AX.2", "/email keyboard tab order", null, order.join(" → "));
  await p.locator('input[name="given-name"]').fill("K"); await p.locator('input[name="email"]').fill("k@example.test");
  await p.locator('input[name="marketing-email-consent"]').focus(); await p.keyboard.press("Space");
  record("AX.3", "marketing checkbox toggles with keyboard", await p.locator('input[name="marketing-email-consent"]').isChecked());
  // error announcement with JS validation (bypass native validation)
  await p.locator('input[name="email"]').fill("k@x");
  await p.locator("form").first().evaluate((f) => f.setAttribute("novalidate", ""));
  await p.getByRole("button", { name: "See my score" }).click(); await p.waitForTimeout(300);
  const al = await p.locator('[role="alert"]').allInnerTexts();
  const inv = await p.locator('input[name="email"]').getAttribute("aria-invalid");
  const focused = await p.evaluate(() => document.activeElement?.getAttribute("name"));
  record("AX.4", "/email: error announced via role=alert", al.length > 0, al.join("|"));
  record("AX.5", "/email: field marked aria-invalid / focus moved to the field", null, `aria-invalid=${inv} focus=${focused}`);
  await ctx.close();
}
fs.writeFileSync(new URL("./ux.json", import.meta.url), JSON.stringify({ results, out }, null, 1));
await b.close();
