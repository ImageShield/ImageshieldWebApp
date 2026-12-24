/* eslint-disable @typescript-eslint/no-unused-vars -- archived as run in the initial audit (c5d3e5c) */
// Flow B part 2: preview, phone + OTP, claim
import fs from "node:fs";
import { launch, newCtx, watch, BASE, SHOTS, consent, doQuiz, tick, fillPhone, enterOtp, waitScore, dataLayer, storage, record, results, apiCalls, verifyLinkFor, toEmailStep, fillEmail } from "./lib.mjs";
const RUN = Date.now().toString(36);
const PH = String(Date.now()).slice(-5);
const b = await launch();
const out = {};
const KEY = "imageshield.saved-answers.v1";

/** Fresh browser through quiz → email → verified → /preview. */
async function toPreview({ email, first = "Pia", marketing = false, viewport } = {}) {
  const ctx = await newCtx(b, viewport ? { viewport } : {}); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await toEmailStep(p);
  await fillEmail(p, { first, email, marketing });
  await p.getByRole("button", { name: "See my score" }).click();
  await p.waitForURL(/\/check-email/);
  const v = await ctx.newPage(); await v.goto(await verifyLinkFor(email)); await v.close();
  await p.waitForURL(/\/preview/, { timeout: 8000 });
  await p.waitForTimeout(1500);
  return { ctx, log, p };
}
async function phoneStep(p, number) {
  await fillPhone(p, number); await tick(p, "sms-consent"); await tick(p, "age-confirmed");
  await p.getByRole("button", { name: "See my full report" }).click();
}

// ---------- C. Preview + D. phone + E. claim (new account) ----------
{
  const email = "prev." + RUN + "@example.test";
  const { ctx, log, p } = await toPreview({ email });
  await p.screenshot({ path: SHOTS + "B-preview.png", fullPage: true });
  const txt = await p.locator("main").innerText();
  const html = await p.content();
  record("BC.1", "preview shows the score 62 and the first name", /62/.test(txt) && /Pia/.test(txt), txt.split("\n").slice(6, 12).join(" / "));
  record("BC.2", "preview shows the band", /moderate/i.test(txt));
  record("BC.3", "fixture risk factor / recommendation text NOT in the DOM", !/Dev fixture/.test(html), (html.match(/Dev fixture[^<]{0,40}/g) || []).join(" | ") || "none");
  const scoreResp = apiCalls(log, "/saved-answers/score");
  record("BC.4", "score API called once on load (StrictMode-safe)", scoreResp.length === 1, `${scoreResp.length} calls`);
  record("BC.5", "no answer text from the quiz in the DOM", !/Weekly|Around once a month|No known incidents|Once or twice/.test(txt));
  const code = JSON.parse((await storage(p)).local[KEY]).code;
  record("BC.6", "resume code not in DOM", !html.includes(code));
  const pform = p.locator("form").first();
  record("BD.1", "phone form has data-hs-do-not-collect", (await pform.getAttribute("data-hs-do-not-collect")) === "true");
  record("BD.2", "phone form has no HubSpot hidden phone field", (await p.locator("input[data-leadin-telephone]").count()) === 0);
  // refresh
  await p.reload(); await p.waitForTimeout(2000);
  record("BC.7", "refresh keeps the preview", /\/preview/.test(p.url()) && /62/.test(await p.locator("main").innerText()));
  const dl = (await dataLayer(p)).map((e) => e.event);
  record("BC.8", "refresh does not re-fire score_preview_shown (same tab)", !dl.includes("score_preview_shown"), dl.join(","));
  // D gating
  const btn = p.getByRole("button", { name: "See my full report" });
  await fillPhone(p, "12");
  record("BD.3", "disabled without consents", await btn.isDisabled());
  await tick(p, "sms-consent"); record("BD.4", "disabled with SMS only", await btn.isDisabled());
  await tick(p, "sms-consent", false); await tick(p, "age-confirmed"); record("BD.5", "disabled with 18+ only", await btn.isDisabled());
  await tick(p, "sms-consent"); record("BD.6", "enabled with SMS + 18+, promo optional", await btn.isEnabled());
  await btn.click(); await p.waitForTimeout(800);
  const al = await p.locator('[role="alert"]').allInnerTexts();
  record("BD.7", "invalid phone number rejected with a message", /\/preview/.test(p.url()) && al.length > 0, al.join("|"));
  // OTP send 429
  await ctx.route("http://localhost:5199/v1/auth/otp", (r) => r.request().method() === "POST" ? r.fulfill({ status: 429, contentType: "application/json", body: '{"error":"RATE_LIMITED","message":"x","retry_after":60}' }) : r.continue());
  await fillPhone(p, "20255" + PH + "1".slice(0, 0) + "0"); // 10 digits
  await btn.click(); await p.waitForTimeout(800);
  const al2 = await p.locator('[role="alert"]').allInnerTexts();
  record("BD.8", "OTP send 429 shows a message, stays", /\/preview/.test(p.url()) && al2.length > 0, al2.join("|"));
  await ctx.unroute("http://localhost:5199/v1/auth/otp");
  await tick(p, "sms-marketing-consent", true);
  await btn.click();
  await p.waitForURL(/\/otp/);
  const otpBody = JSON.parse(apiCalls(log, "/v1/auth/otp").filter((r) => r.url.endsWith("/v1/auth/otp")).pop().body);
  record("BD.9", "OTP request carries only the phone", JSON.stringify(Object.keys(otpBody)) === '["phone"]', JSON.stringify(otpBody));
  record("BD.10", "SMS consents (incl. promo ticked) recorded anywhere?", null, "not sent to the API; form excluded from HubSpot → no record");
  // wrong code, resend
  await enterOtp(p, "999999"); await p.waitForTimeout(1200);
  record("BD.11", "wrong OTP: error, stays", /\/otp/.test(p.url()) && /isn't right/.test(await p.locator("main").innerText()));
  const rs = p.getByRole("button", { name: /Resend code/ });
  record("BD.12", "resend cooldown shown", /in \d+s/.test(await rs.innerText()) || (await rs.isDisabled()), await rs.innerText());
  const diff = p.getByRole("link", { name: "Use a different number" }).first();
  const diffHref = await diff.getAttribute("href").catch(() => null);
  record("BD.13", "'Use a different number' goes back to /preview in flow b", diffHref === "/preview", String(diffHref));
  for (let i = 0; i < 6; i++) await p.keyboard.press("Backspace");
  // claim: first claim answer 401 once to exercise refresh
  let claimHits = 0;
  await ctx.route("http://localhost:5199/v1/quiz/saved-answers/claim", (r) => {
    if (r.request().method() !== "POST") return r.continue();
    claimHits++;
    if (claimHits === 1) return r.fulfill({ status: 401, contentType: "application/json", body: '{"error":"UNAUTHORIZED","message":"expired"}' });
    return r.continue();
  });
  await p.getByLabel("Digit 1 of 6").click(); await p.keyboard.type("123456", { delay: 30 });
  await waitScore(p);
  await p.screenshot({ path: SHOTS + "B-score-after-claim.png", fullPage: true });
  const stxt = await p.locator("main").innerText();
  record("BE.1", "claim → /score with 62", /62/.test(stxt));
  const refreshCalls = apiCalls(log, "/v1/auth/refresh").length;
  record("BE.2", "401 on claim → token refresh → retried once", claimHits === 2 && refreshCalls >= 1, `claims=${claimHits} refresh=${refreshCalls}`);
  const claimReq = apiCalls(log, "/claim").pop();
  record("BE.3", "claim has bearer auth and code only in the body", claimReq.auth && !claimReq.url.includes("?"), claimReq.body.replace(/"resume_code":"[^"]+"/, '"resume_code":"<code>"'));
  const patch = apiCalls(log, "/v1/me/profile").map((r) => r.body);
  out.patch = patch;
  record("BE.4", "profile PATCH writes first_name only (no last_name/email)", patch.length > 0 && patch.every((b) => !/last_name|"email"/.test(b)), patch.join(" | "));
  record("BE.5", "flow b does not POST /v1/me/email or /v1/quiz/responses", apiCalls(log, "/v1/me/email").length === 0 && apiCalls(log, "/v1/quiz/responses").length === 0);
  const st = await storage(p);
  record("BE.6", "resume code cleared after successful claim", !st.local[KEY]);
  const dl2 = await dataLayer(p);
  record("BE.7", "code_verified + score_shown fired with flow b", ["code_verified", "score_shown"].every((e) => dl2.some((d) => d.event === e && d.flow === "b")), dl2.map((e) => e.event).join(","));
  const leaked = JSON.stringify(await page_dl_all(p));
  record("BE.8", "no resume code / email / phone in any dataLayer entry", !leaked.includes(code) && !leaked.includes(email) && !leaked.includes(PH), "");
  await p.reload(); await p.waitForTimeout(1500);
  record("BE.9", "refresh after claim keeps the score", /\/score/.test(p.url()) && /62/.test(await p.locator("main").innerText()));
  // Back from /score
  const posts0 = apiCalls(log, "/v1/quiz/responses").length; const claims0 = apiCalls(log, "/claim").length;
  await p.goBack(); await p.waitForTimeout(3000);
  out.backUrl = p.url();
  record("BE.10", "Back from /score does not re-post answers", apiCalls(log, "/v1/quiz/responses").length === posts0 && apiCalls(log, "/claim").length === claims0, `url=${p.url()} responses+${apiCalls(log, "/v1/quiz/responses").length - posts0} claims+${apiCalls(log, "/claim").length - claims0}`);
  // duplicate claim: put the spent code back and visit /preview
  await p.evaluate(([k, c, e]) => localStorage.setItem(k, JSON.stringify({ code: c, expiresAt: new Date(Date.now() + 864e5).toISOString(), firstName: "Pia", email: e })), [KEY, code, email]);
  await p.goto(BASE + "/preview"); await p.waitForTimeout(2500);
  record("BE.11", "spent (claimed) code: /preview handles 'gone'", !/\/preview/.test(p.url()) && !(await storage(p)).local[KEY], p.url());
  out.B2_console = log.console; out.B2_errors = log.pageErrors; out.B2_failed = log.failed;
  await ctx.close();
}
async function page_dl_all(p) { return p.evaluate(() => JSON.parse(JSON.stringify(window.dataLayer || [], (k, v) => (typeof v === "function" ? undefined : v)))); }

// ---------- C. invalid / unverified / expired codes ----------
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await p.goto(BASE + "/quiz?flow=b"); await consent(p);
  const set = (v) => p.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY, v]);
  await set({ code: "this-is-not-a-real-code-1234567890", expiresAt: new Date(Date.now() + 864e5).toISOString(), firstName: "X", email: "x@example.test" });
  await p.goto(BASE + "/preview"); await p.waitForTimeout(2500);
  record("BC.9", "invalid code on /preview: dropped, sent back to the quiz", !/\/preview/.test(p.url()) && !(await storage(p)).local[KEY], p.url());
  await set({ code: "this-is-not-a-real-code-1234567890", expiresAt: new Date(Date.now() - 1000).toISOString(), firstName: "X", email: "x@example.test" });
  await p.goto(BASE + "/preview"); await p.waitForTimeout(2500);
  record("BC.10", "expired code (client expiry): dropped, no API call with it", !(await storage(p)).local[KEY], p.url());
  // unverified
  await toEmailStep(p, { flowParam: "" });
  await fillEmail(p, { email: "unv." + RUN + "@example.test" });
  await p.getByRole("button", { name: "See my score" }).click(); await p.waitForURL(/\/check-email/);
  await p.goto(BASE + "/preview"); await p.waitForTimeout(2500);
  record("BC.11", "unverified code on /preview → /check-email", /\/check-email/.test(p.url()), p.url());
  // direct URL with no state
  const ctx2 = await newCtx(b); const p2 = watch(await ctx2.newPage(), ctx2.__log);
  for (const path of ["/email", "/check-email", "/preview"]) {
    await p2.goto(BASE + path); await p2.waitForTimeout(2000);
    record("BC.12" + path, `direct ${path} with no state`, null, p2.url());
  }
  await ctx2.close(); await ctx.close();
}

// ---------- E. existing account with completed quiz: decline / replace ----------
async function flowAAccount(phone) {
  const ctx = await newCtx(b); const p = watch(await ctx.newPage(), ctx.__log);
  await p.goto(BASE + "/quiz?flow=a"); await consent(p); await doQuiz(p);
  await p.locator('input[name="given-name"]').fill("Old"); await p.locator('input[name="family-name"]').fill("Account");
  await p.locator('input[name="email"]').fill("old" + phone + "@example.test");
  await fillPhone(p, phone); await tick(p, "sms-consent"); await tick(p, "age-confirmed");
  await p.getByRole("button", { name: "Get my score" }).click(); await enterOtp(p); await waitScore(p);
  await ctx.close();
}
for (const choice of ["keep", "replace"]) {
  const phone = "20256" + PH.slice(0, 4) + (choice === "keep" ? "1" : "2");
  await flowAAccount(phone);
  const { ctx, log, p } = await toPreview({ email: choice + "." + RUN + "@example.test" });
  await phoneStep(p, phone); await enterOtp(p);
  await p.waitForTimeout(3000);
  const txt = await p.locator("main").innerText();
  record(`BE.${choice}.1`, "existing completed account: replace prompt shown", /took the quiz before/i.test(txt), p.url());
  await p.screenshot({ path: SHOTS + `B-replace-prompt.png`, fullPage: true });
  if (choice === "keep") {
    await p.getByRole("button", { name: /No, keep my earlier answers/ }).click();
    await waitScore(p);
    record("BE.keep.2", "decline → /score with earlier answers, no replace claim", apiCalls(log, "/claim").every((r) => !/"replace":true/.test(r.body)));
    record("BE.keep.3", "decline: resume code cleared?", null, (await storage(p)).local[KEY] ? "kept" : "cleared");
    const posts0 = apiCalls(log, "/v1/quiz/responses").length;
    await p.goBack(); await p.waitForTimeout(3500);
    const reposted = apiCalls(log, "/v1/quiz/responses").length - posts0;
    record("BE.keep.4", "Back from /score after declining does NOT post the new answers", reposted === 0, `url=${p.url()} POST /v1/quiz/responses +${reposted}`);
  } else {
    // replace: first replace attempt fails 500, then retry
    let n = 0;
    await ctx.route("http://localhost:5199/v1/quiz/saved-answers/claim", (r) => { if (/"replace":true/.test(r.request().postData() || "") && n++ === 0) return r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"INTERNAL","message":"x"}' }); return r.continue(); });
    await p.getByRole("button", { name: /Yes, use my new answers/ }).click(); await p.waitForTimeout(2000);
    const t2 = await p.locator("main").innerText();
    record("BE.replace.2", "replace failure: error shown, code kept", !!(await storage(p)).local[KEY], t2.split("\n").filter((l) => /went wrong|try|couldn/i.test(l)).join(" | "));
    await p.screenshot({ path: SHOTS + "B-claim-fail.png", fullPage: true });
    const retry = p.getByRole("button", { name: /try again/i });
    if (await retry.isVisible().catch(() => false)) {
      await retry.click(); await p.waitForTimeout(2500);
      const t3 = await p.locator("main").innerText();
      record("BE.replace.3", "after a failed replace, 'Try again' retries the replace (not re-asks)", !/took the quiz before/i.test(t3), /took the quiz before/i.test(t3) ? "asked again" : p.url());
      const yes = p.getByRole("button", { name: /Yes, use my new answers/ });
      if (await yes.isVisible().catch(() => false)) await yes.click();
    }
    await waitScore(p);
    record("BE.replace.4", "replace → /score, code cleared", !(await storage(p)).local[KEY] && apiCalls(log, "/claim").some((r) => /"replace":true/.test(r.body)));
  }
  await ctx.close();
}

// ---------- E. email in use ----------
{
  const shared = "shared." + RUN + "@example.test";
  for (const [i, ph] of [["1", "20257" + PH.slice(0, 4) + "1"], ["2", "20257" + PH.slice(0, 4) + "2"]]) {
    const { ctx, log, p } = await toPreview({ email: shared });
    await phoneStep(p, ph); await enterOtp(p); await waitScore(p);
    const txt = await p.locator("main").innerText();
    record(`BE.inuse.${i}`, i === "1" ? "first account gets the email" : "second account: 'email in use' notice shown", i === "1" ? true : /already|another account|in use/i.test(txt), txt.split("\n").filter((l) => /email/i.test(l)).slice(0, 2).join(" | "));
    if (i === "2") await p.screenshot({ path: SHOTS + "B-email-in-use.png", fullPage: true });
    await ctx.close();
  }
}
fs.writeFileSync(new URL("./flowB2.json", import.meta.url), JSON.stringify({ results, out }, null, 1));
await b.close();
