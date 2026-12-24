import { chromium } from "playwright-core";
export const BASE = process.env.BASE ?? "http://localhost:3100";
export const API = "http://localhost:5199";
export const SHOTS = new URL("./shots/", import.meta.url).pathname;

/** Launch real Google Chrome (headless). Blocks every non-localhost request and records it. */
export async function launch() {
  return chromium.launch({ channel: "chrome", headless: true });
}

export async function newCtx(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
  const log = { external: [], hsforms: [], console: [], pageErrors: [], requests: [], failed: [] };
  await ctx.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith("http://localhost")) return route.continue();
    if (url.includes("api.hsforms.com")) {
      log.hsforms.push({ url, body: route.request().postData() });
      return route.fulfill({ status: 200, contentType: "application/json", body: '{"inlineMessage":"ok"}' });
    }
    log.external.push(url.slice(0, 160));
    return route.abort();
  });
  ctx.on("request", (r) => {
    if (r.url().startsWith(API)) log.requests.push({ method: r.method(), url: r.url(), body: r.postData(), auth: !!r.headers()["authorization"], t: Date.now() });
  });
  ctx.on("requestfailed", (r) => log.failed.push(`${r.method()} ${r.url().slice(0, 120)} ${r.failure()?.errorText}`));
  ctx.__log = log;
  return ctx;
}

export function watch(page, log) {
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) log.console.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => log.pageErrors.push(String(e).slice(0, 300)));
  return page;
}

export async function dataLayer(page) {
  return page.evaluate(() => (window.dataLayer || []).filter((e) => e && typeof e === "object" && "event" in e && !String(e.event).startsWith("gtm.")).map((e) => ({ ...e })));
}

export async function storage(page) {
  return page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie, url: location.href }));
}

export const results = [];
export function record(id, name, pass, detail = "") {
  results.push({ id, name, pass, detail });
  console.log(`${pass === true ? "PASS" : pass === false ? "FAIL" : "NOTE"} ${id} ${name}${detail ? " — " + detail : ""}`);
}

export async function consent(page, choice = "Reject all") {
  const btn = page.getByRole("button", { name: choice });
  if (await btn.isVisible().catch(() => false)) await btn.click();
}

/** Answers every question (never "Under 18"); returns when the URL leaves /quiz/questions. */
export async function doQuiz(page, { start = true } = {}) {
  if (start) { await page.getByRole("link", { name: /begin/i }).first().click(); }
  await page.waitForURL(/\/quiz\/questions/);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(250);
    if (!/\/quiz\/questions/.test(page.url())) return;
    const opts = page.locator("h1").locator("xpath=following-sibling::div[1]//button");
    if ((await opts.count()) === 0) continue;
    await opts.nth(1).click();
    const cont = page.getByRole("button", { name: "Continue" });
    if (await cont.isVisible().catch(() => false)) await cont.click();
  }
}

export async function tick(page, name, on = true) {
  const box = page.locator(`input[name="${name}"]`);
  if ((await box.isChecked()) !== on) await box.click({ force: true });
}

export async function fillPhone(page, number = "2025550123") {
  await page.locator('input[name="national-number"]').fill(number);
}

export async function enterOtp(page, code = "123456") {
  await page.waitForURL(/\/otp/);
  const first = page.getByLabel("Digit 1 of 6");
  await first.waitFor();
  await first.click();
  await page.keyboard.type(code, { delay: 30 });
}

export async function waitScore(page, timeout = 20000) {
  await page.waitForURL(/\/score/, { timeout });
  await page.waitForTimeout(1200);
}

export function apiCalls(log, filter) {
  return log.requests.filter((r) => r.method !== "OPTIONS" && (!filter || r.url.includes(filter)));
}

import fsx from "node:fs";
export const API_LOG = new URL("./api.log", import.meta.url).pathname;
export async function verifyLinkFor(email, after = 0) {
  for (let i = 0; i < 20; i++) {
    const lines = fsx.readFileSync(API_LOG, "utf8").split("\n");
    const hits = lines.filter((l) => l.includes(`verify ${email.toLowerCase()}:`));
    if (hits.length > after) return hits[hits.length - 1].split(": ").pop().trim();
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("no verify link for " + email);
}
/** The continue token the stand-in printed for this address (contract §7). */
export async function continueTokenFor(email) {
  for (let i = 0; i < 20; i++) {
    const hits = fsx.readFileSync(API_LOG, "utf8").split("\n").filter((l) => l.includes(`continue ${email.toLowerCase()}:`));
    if (hits.length > 0) return hits[hits.length - 1].split(": ").pop().trim();
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("no continue token for " + email);
}
export function verifyCount(email) {
  return fsx.readFileSync(API_LOG, "utf8").split("\n").filter((l) => l.includes(`verify ${email.toLowerCase()}:`)).length;
}
/** Lets a test hide/show the page: document.visibilityState follows window.__vis. */
export const VIS_SCRIPT = `
  window.__vis = "visible";
  Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get() { return window.__vis; } });
  Object.defineProperty(Document.prototype, "hidden", { configurable: true, get() { return window.__vis !== "visible"; } });
  window.__setVis = (v) => { window.__vis = v; document.dispatchEvent(new Event("visibilitychange")); };
`;
export async function toEmailStep(page, { flowParam = "?flow=b", consentChoice = "Reject all" } = {}) {
  await page.goto(BASE + "/quiz" + flowParam);
  await consent(page, consentChoice);
  await doQuiz(page);
  await page.waitForURL(/\/email/);
}
/** Flow b's email step (contract §1): names, email and the required 18+ box. There is
 *  no marketing box any more; a `marketing` option from older calls is ignored. */
export async function fillEmail(page, { first = "Bea", last = "Tester", email, adult = true } = {}) {
  await page.locator('input[name="given-name"]').fill(first);
  await page.locator('input[name="family-name"]').fill(last);
  await page.locator('input[name="email"]').fill(email);
  await tick(page, "age-confirmed", adult);
}
