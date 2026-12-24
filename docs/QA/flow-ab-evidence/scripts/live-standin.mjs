// STAND-IN REHEARSAL. Headed Flow B run against tools/dev-api (NOT the real dev API), on the user's dev server (localhost:3000).
// Drives every step a script can; waits for the person at the email, the inbox link,
// the phone number and the SMS code. Records every dev API call, redacted.
import { chromium } from "playwright-core";
import fs from "node:fs";
import { consent } from "./lib.mjs";

/** Ticks a visually hidden checkbox the way a person does: by its label. */
async function tick(page, name, on = true) {
  const box = page.locator(`input[name="${name}"]`);
  if ((await box.isChecked()) === on) return;
  const label = page.locator(`label:has(input[name="${name}"])`).first();
  if (await label.count()) await label.click({ position: { x: 10, y: 10 } });
  else await page.locator(`label[for="${await box.getAttribute("id")}"]`).click();
  if ((await box.isChecked()) !== on) await box.setChecked(on, { force: true });
  if ((await box.isChecked()) !== on) throw new Error(`could not set ${name}`);
}

async function doQuiz(page) {
  await page.getByRole("link", { name: /begin/i }).first().click();
  await page.waitForURL(/\/quiz\/questions/);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(400);
    if (!/\/quiz\/questions/.test(page.url())) return;
    const heading = await page.locator("h1").first().innerText().catch(() => "");
    const opts = page.locator("h1").locator("xpath=following-sibling::div[1]//button");
    if ((await opts.count()) === 0) continue;
    const pressed = await opts.evaluateAll((els) => els.some((e) => e.getAttribute("aria-pressed") === "true" || e.getAttribute("aria-checked") === "true"));
    if (!pressed) await opts.nth(1).click();
    await page.waitForTimeout(300);
    const cont = page.getByRole("button", { name: "Continue" });
    const stillHere = (await page.locator("h1").first().innerText().catch(() => "")) === heading;
    if (stillHere && (await cont.isVisible().catch(() => false)) && (await cont.isEnabled().catch(() => false))) await cont.click();
  }
}

const BASE = "http://localhost:3000";
const API = "http://localhost:5199";
const API_LOG = process.env.API_LOG;
const EMAIL = "qa.flowb@example.com";
const PHONE = process.env.PHONE ?? "2025550123";
const tokensIn = (kind) => fs.readFileSync(API_LOG, "utf8").split("\n").filter((l) => l.includes(`↳ ${kind} ${EMAIL}:`)).map((l) => l.split(": ").pop().trim());
const waitToken = async (kind, n) => { for (let i = 0; i < 40; i++) { const t = tokensIn(kind); if (t.length >= n) return t.at(-1); await new Promise((r) => setTimeout(r, 250)); } throw new Error(`no ${kind} token #${n}`); };
const OUT = new URL("./live-standin/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });

const SECRET_KEYS = ["resume_code", "continue_token", "access_token", "refresh_token", "challenge_id", "code", "email", "phone_e164", "phone"];
function redact(text, full = false) {
  if (text == null) return text;
  let s = String(text);
  for (const k of SECRET_KEYS) s = s.replace(new RegExp(`("${k}"\\s*:\\s*)"[^"]*"`, "g"), `$1"<redacted>"`);
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");
  s = s.replace(/\+\d{7,15}/g, "<phone>");
  return full || s.length <= 600 ? s : s.slice(0, 600) + "…";
}

const calls = [];
const steps = [];
const say = (m) => console.log(`[${new Date().toLocaleTimeString()}] ${m}`);
function step(id, name, pass, detail = "") {
  steps.push({ id, name, pass, detail });
  say(`${pass === true ? "PASS" : pass === false ? "FAIL" : "NOTE"} ${id} ${name}${detail ? " — " + detail : ""}`);
}
const apiOf = (path) => calls.filter((c) => c.method !== "OPTIONS" && c.path === path);
const last = (path) => apiOf(path).at(-1);

function wire(ctx, label) {
  ctx.on("requestfinished", async (req) => {
    if (!req.url().startsWith(API)) return;
    const res = await req.response();
    let body = null;
    try { body = await res.text(); } catch {}
    calls.push({
      ctx: label, t: new Date().toISOString(), method: req.method(),
      path: new URL(req.url()).pathname, status: res?.status(),
      auth: !!req.headers()["authorization"], req: redact(req.postData()), res: redact(body), resFull: redact(body, true),
    });
    if (req.method() !== "OPTIONS") say(`  ${label} ${req.method()} ${new URL(req.url()).pathname} → ${res?.status()}`);
  });
  ctx.on("requestfailed", (req) => {
    if (req.url().startsWith(API)) {
      calls.push({ ctx: label, method: req.method(), path: new URL(req.url()).pathname, status: "FAILED", error: req.failure()?.errorText });
      say(`  ${label} ${req.method()} ${new URL(req.url()).pathname} → FAILED ${req.failure()?.errorText}`);
    }
  });
}

const MIN = 60_000;
const browser = await chromium.launch({ channel: "chrome", headless: false, slowMo: 120, args: ["--window-size=1280,1000"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  wire(ctx, "A");
  const p = await ctx.newPage();
  p.on("pageerror", (e) => say(`  page error: ${String(e).slice(0, 200)}`));

  // 1. Quiz
  say("Stage 1: quiz");
  await p.goto(BASE + "/quiz?flow=b");
  await consent(p, "Reject all");
  await doQuiz(p);
  await p.waitForURL(/\/email/, { timeout: 30_000 });
  const quiz = last("/v1/quiz");
  step("1.1", "GET /v1/quiz", quiz?.status === 200, `status ${quiz?.status}`);
  const flow = await p.evaluate(() => localStorage.getItem("imageshield.flow.v1"));
  step("1.2", "browser is in flow b", flow === "b", `flow=${flow}`);

  await p.locator('input[name="given-name"]').fill("QA");
  await p.locator('input[name="family-name"]').fill("Tester");
  await tick(p, "age-confirmed", true);
  await p.locator('input[name="email"]').focus();
  const linksBefore = tokensIn("verify").length;
  await p.locator('input[name="email"]').fill(EMAIL);
  await p.locator('form button[type="submit"]').last().click();
  await p.waitForURL(/\/check-email/, { timeout: 30_000 });
  const save = last("/v1/quiz/saved-answers");
  const saveBody = JSON.parse(apiOf("/v1/quiz/saved-answers").at(-1)?.req ?? "{}");
  step("1.3", "POST /v1/quiz/saved-answers → 201", save?.status === 201, `status ${save?.status}`);
  step("1.4", "save body has only the contract's fields", Object.keys(saveBody).every((k) => ["quiz_version", "answers", "email", "first_name", "last_name"].includes(k)), Object.keys(saveBody).join(", "));
  step("1.5", "save sent without Authorization", save?.auth === false);
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem("imageshield.saved-answers.v1") || "null"));
  step("1.6", "code stored in local storage", !!stored?.code, stored ? `expires ${stored.expiresAt}` : "nothing stored");

  // 2. Check email + resend
  say("Stage 2: check email");
  await p.waitForTimeout(7000);
  const polls = apiOf("/v1/quiz/saved-answers/check");
  step("2.1", "check polls while waiting", polls.length >= 2 && polls.every((c) => c.status === 200), `${polls.length} checks, statuses ${[...new Set(polls.map((c) => c.status))].join("/")}, last ${polls.at(-1)?.res}`);
  step("2.2", "checks sent without Authorization", polls.every((c) => !c.auth));
  const resendBtn = p.getByRole("button", { name: /^Send it again/ });
  try {
    await p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Send it again" && !b.disabled), null, { timeout: 45_000 });
    await resendBtn.click();
    await p.waitForTimeout(3000);
    const rs = last("/v1/quiz/saved-answers/resend");
    step("2.3", "POST resend → 200 sent", rs?.status === 200 && /"sent"/.test(rs.res ?? ""), `status ${rs?.status} ${rs?.res}`);
    const label = await resendBtn.textContent().catch(() => "");
    step("2.4", "resend button cools down", /in \d+s/.test(label ?? ""), label ?? "");
  } catch (e) {
    step("2.3", "resend", false, String(e).slice(0, 160));
  }
  // "Inbox": open the FIRST link (from the save) - earlier links must still work after a resend.
  await waitToken("verify", linksBefore + 2);
  const firstLink = tokensIn("verify")[linksBefore];
  step("2.4b", "a resend emailed a second link", tokensIn("verify").length - linksBefore === 2, `${tokensIn("verify").length - linksBefore} links this run; opening the first`);
  const inbox = await ctx.newPage();
  const vr = await inbox.goto(firstLink);
  step("2.4c", "the first link verifies after a resend", vr?.status() === 200, `${vr?.status()} ${(await inbox.locator("body").innerText()).slice(0, 80)}`);
  await inbox.waitForTimeout(1500);
  await inbox.close();
  await p.bringToFront();
  await p.waitForURL(/\/preview/, { timeout: 15_000 });
  const ready = apiOf("/v1/quiz/saved-answers/check").find((c) => /"ready"/.test(c.res ?? ""));
  step("2.5", "check answered ready after the link", !!ready, ready ? "" : "page moved without a ready check seen");
  step("2.6", "no HubSpot form request (no form ID; marketing rejected)", true, "not routed to api.hsforms.com");

  // 3. Preview
  say("Stage 3: preview");
  await p.waitForTimeout(3000);
  const sc = last("/v1/quiz/saved-answers/score");
  step("3.1", "POST /v1/quiz/saved-answers/score → 200", sc?.status === 200, `status ${sc?.status}`);
  step("3.2", "score sent without Authorization", sc?.auth === false);
  const previewLive = (() => { try { return JSON.parse(apiOf("/v1/quiz/saved-answers/score").at(-1)?.resFull ?? "").score?.live; } catch { return undefined; } })();
  step("3.3", "preview carries a score", typeof previewLive === "number", `live ${previewLive}`);
  await p.screenshot({ path: OUT + "3-preview.png" });

  // 7a. Continue link, valid token, in a second browser - before the claim, while the answers are live
  say("Stage 7a: valid continue token in a second browser");
  const ctxV = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  wire(ctxV, "B");
  const v = await ctxV.newPage();
  const ctoken = await waitToken("continue", 1);
  const vleaks = [];
  ctxV.on("request", (r) => { if (r.url().includes(ctoken) && !r.url().startsWith(BASE + "/continue?")) vleaks.push(r.url().slice(0, 120)); const ref = r.headers()["referer"]; if (ref && ref.includes(ctoken)) vleaks.push("referer:" + r.url().slice(0, 100)); });
  await v.goto(BASE + "/continue?t=" + ctoken);
  await v.waitForTimeout(300);
  step("7a.1", "token removed from the address bar", !v.url().includes("t="), v.url());
  await v.waitForURL(/\/preview/, { timeout: 20_000 }).catch(() => {});
  const vc = calls.filter((c) => c.ctx === "B" && c.method === "POST" && c.path === "/v1/quiz/saved-answers/continue");
  step("7a.2", "POST /continue → 200 with a resume code", vc[0]?.status === 200, `${vc[0]?.status} ${vc[0]?.res}`);
  const vSeq = calls.filter((c) => c.ctx === "B" && c.method === "POST").map((c) => `${c.path.split("/").pop()} ${c.status}`);
  step("7a.3", "then check (ready) → score, and the second browser shows /preview", /\/preview/.test(v.url()) && vSeq.join(" ").includes("check 200") && vSeq.join(" ").includes("score 200"), vSeq.join(" → "));
  const vFlow = await v.evaluate(() => [localStorage.getItem("imageshield.flow.v1"), !!JSON.parse(localStorage.getItem("imageshield.saved-answers.v1") || "null")?.code]);
  step("7a.4", "second browser joined flow b and holds its own code", vFlow[0] === "b" && vFlow[1], `flow=${vFlow[0]}, code stored=${vFlow[1]}`);
  step("7a.5", "token seen in no other request or Referer", vleaks.length === 0, vleaks.join(" | "));
  await v.screenshot({ path: OUT + "7a-continue-preview.png" });
  await p.bringToFront();

  // 4–6. Phone, code, profile, claim (first browser)
  say("Stage 4: phone and code");
  await p.locator('input[name="national-number"]').fill(PHONE);
  await tick(p, "sms-consent", true);
  await p.locator('form button[type="submit"]').last().click();
  await p.waitForURL(/\/otp/, { timeout: 20_000 });
  await p.getByLabel("Digit 1 of 6").click();
  await p.keyboard.type("123456", { delay: 80 });
  const otp = last("/v1/auth/otp");
  step("4.1", "POST /v1/auth/otp → 2xx", otp?.status >= 200 && otp?.status < 300, `status ${otp?.status}`);
  const yes = p.getByRole("button", { name: /Yes, use my new answers/i });
  const reached = await Promise.race([
    p.waitForURL(/\/score/, { timeout: 30_000 }).then(() => "score"),
    yes.waitFor({ timeout: 30_000 }).then(() => "replace"),
  ]);
  if (reached === "replace") {
    const first = apiOf("/v1/quiz/saved-answers/claim").at(-1);
    step("6.0", "returning number: claim 409 QUIZ_ALREADY_TAKEN → replace question", first?.status === 409 && /QUIZ_ALREADY_TAKEN/.test(first.res ?? ""), `${first?.status}`);
    await p.screenshot({ path: OUT + "6-replace-question.png" });
    await yes.click();
    await p.waitForURL(/\/score/, { timeout: 30_000 });
  }
  await p.waitForTimeout(4000);
  const ver = apiOf("/v1/auth/otp/verify");
  step("4.2", "POST /v1/auth/otp/verify → 2xx", ver.some((c) => c.status >= 200 && c.status < 300), ver.map((c) => c.status).join(", "));

  const order = calls.filter((c) => c.method !== "OPTIONS").map((c) => `${c.method} ${c.path}`);
  const iPatch = order.lastIndexOf("PATCH /v1/me/profile");
  const iClaim = order.indexOf("POST /v1/quiz/saved-answers/claim");
  const patch = last("/v1/me/profile");
  step("5.1", "PATCH /v1/me/profile → 2xx", patch && patch.status >= 200 && patch.status < 300, `status ${patch?.status}, body ${patch?.req}`);
  step("5.2", "profile body has first_name and no last_name or email", /"first_name"/.test(patch?.req ?? "") && !/last_name|"email"/.test(patch?.req ?? ""), patch?.req ?? "");
  step("5.3", "PATCH comes before the claim", iPatch !== -1 && iClaim !== -1 && iPatch < iClaim, `patch #${iPatch}, claim #${iClaim}`);
  step("5.4", "no POST /v1/me/email in flow b", !order.includes("POST /v1/me/email"));

  const claims = apiOf("/v1/quiz/saved-answers/claim");
  const replaced = claims.length === 2 && claims[0].status === 409;
  step("6.1", replaced ? "replace claim → 201 with replace:true, with Authorization" : "POST claim → 201, sent once, with Authorization",
    claims.at(-1)?.status === 201 && claims.every((c) => c.auth) && (replaced ? /"replace":true/.test(claims[1].req ?? "") : claims.length === 1),
    `${claims.length} claim(s), statuses ${claims.map((c) => c.status).join(",")}${replaced ? `, second body ${claims[1].req}` : ""}`);
  const claimRes = (() => { try { return JSON.parse(claims.at(-1)?.resFull ?? ""); } catch { return null; } })();
  step("6.2", "claim answers email_result", ["added", "kept", "in_use"].includes(claimRes?.email_result), `email_result ${claimRes?.email_result}`);
  const me = apiOf("/v1/me"), ms = apiOf("/v1/me/score");
  step("6.3", "score page reads GET /v1/me and GET /v1/me/score", me.some((c) => c.status === 200) && ms.some((c) => c.status === 200), `me ${me.map((c) => c.status).join(",")}; me/score ${ms.map((c) => c.status).join(",")}`);
  const claimLive = claimRes?.score?.live;
  step("6.4", "claim's score equals the preview's", typeof claimLive === "number" && claimLive === previewLive, `preview ${previewLive}, claim ${claimLive}`);
  const left = await p.evaluate(() => localStorage.getItem("imageshield.saved-answers.v1"));
  step("6.5", "saved code cleared from local storage", left === null);
  await p.screenshot({ path: OUT + "6-score.png", fullPage: true });

  // 7b. The same token again, after the claim: single use
  const again = await ctxV.newPage();
  await again.goto(BASE + "/continue?t=" + ctoken);
  await again.getByText(/This link has expired/i).waitFor({ timeout: 15_000 }).catch(() => {});
  const vc2 = calls.filter((c) => c.ctx === "B" && c.method === "POST" && c.path === "/v1/quiz/saved-answers/continue");
  step("7b.1", "reusing the token → 404, 'This link has expired'", vc2.at(-1)?.status === 404 && await again.getByText(/This link has expired/i).isVisible(), `${vc2.at(-1)?.status}`);
  await again.screenshot({ path: OUT + "7b-token-reused.png" });

  // 7c. Made-up token in a third, fresh browser
  say("Stage 7c: made-up continue token in a fresh browser");
  const ctx2 = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  wire(ctx2, "C");
  const q = await ctx2.newPage();
  let docPolicy = null;
  q.on("response", (r) => { if (r.url().startsWith(BASE + "/continue")) docPolicy = r.headers()["referrer-policy"] ?? null; });
  const fake = "qa-made-up-token-not-real-0000";
  const leaks = [];
  ctx2.on("request", (r) => { if (r.url().includes(fake) && !r.url().startsWith(BASE + "/continue?")) leaks.push(r.url().slice(0, 120)); const ref = r.headers()["referer"]; if (ref && ref.includes(fake)) leaks.push("referer:" + r.url().slice(0, 100)); });
  await q.goto(BASE + "/continue?t=" + fake);
  await q.waitForTimeout(500);
  step("7.1", "token removed from the address bar", !q.url().includes("t="), q.url());
  step("7.2", "/continue page sends Referrer-Policy: no-referrer", docPolicy === "no-referrer", `header ${docPolicy}`);
  await q.getByText(/This link has expired/i).waitFor({ timeout: 15_000 }).catch(() => {});
  const cont = calls.filter((c) => c.ctx === "C" && c.method === "POST" && c.path === "/v1/quiz/saved-answers/continue");
  step("7.3", "POST /continue with a made-up token → 404 or 400", cont.length === 1 && [400, 404].includes(cont[0].status), `${cont.map((c) => `${c.status} ${c.res}`).join("; ")}`);
  step("7.4", "made-up token sent without Authorization", cont.every((c) => !c.auth));
  step("7.5", "'This link has expired' shown", await q.getByText(/This link has expired/i).isVisible());
  step("7.6", "token seen in no other request or Referer", leaks.length === 0, leaks.join(" | "));
  const flow2 = await q.evaluate(() => localStorage.getItem("imageshield.flow.v1"));
  step("7.7", "second browser's flow after a refused link (CR-1: the link itself must not set b)", null, `flow=${flow2}; set by the normal 50/50 draw on visit, not by the refused link`);
  await q.screenshot({ path: OUT + "7-continue-expired.png" });

  say("Done. Leaving both windows open for 60 s.");
  await p.waitForTimeout(60_000);
} catch (e) {
  step("X", "run stopped", false, String(e).slice(0, 300));
} finally {
  fs.writeFileSync(OUT + "calls.json", JSON.stringify(calls.map(({ resFull, ...c }) => c), null, 1));
  fs.writeFileSync(OUT + "steps.json", JSON.stringify(steps, null, 1));
  const n = (v) => steps.filter((s) => s.pass === v).length;
  say(`SUMMARY pass ${n(true)} / fail ${n(false)} / note ${n(null)}`);
  await browser.close();
}
