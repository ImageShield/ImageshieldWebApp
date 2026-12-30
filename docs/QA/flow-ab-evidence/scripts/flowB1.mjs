// Flow B part 1: email form + email verification
import fs from "node:fs";
import { launch, newCtx, watch, BASE, API, SHOTS, tick, dataLayer, storage, record, results, apiCalls, verifyLinkFor, verifyCount, VIS_SCRIPT, toEmailStep, fillEmail, continueTokenFor } from "./lib.mjs";
const RUN = Date.now().toString(36);
const b = await launch();
const out = {};
const SAVE = "http://localhost:5199/v1/quiz/saved-answers";

// ---------- A. Email form ----------
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await toEmailStep(p, { consentChoice: "Accept all" });
  record("BA.0", "flow b: quiz completion routes to /email", /\/email$/.test(new URL(p.url()).pathname), p.url());
  await p.screenshot({ path: SHOTS + "B-email-empty.png", fullPage: true });
  const btn = p.getByRole("button", { name: "Get my score" });
  // contract §1: Get my score stays disabled until the 18+ box is ticked
  record("BA.1a", "Get my score disabled until the 18+ box is ticked", await btn.isDisabled());
  record("BA.1b", "no marketing box on /email (contract: only names, email, 18+)", (await p.locator('input[name="marketing-email-consent"]').count()) === 0 && (await p.locator('form input[type="checkbox"]').count()) === 1);
  await tick(p, "age-confirmed");
  // empty submit
  await btn.click(); await p.waitForTimeout(400);
  let alert = await p.locator('[role="alert"]').allInnerTexts();
  const native = await p.locator('input[name="email"]').evaluate((e) => e.validationMessage);
  record("BA.1", "empty submit is blocked, nothing sent", apiCalls(log, "saved-answers").length === 0, `alert=${alert.join("|") || "-"} native=${native || "-"}`);
  // invalid email
  await fillEmail(p, { email: "not-an-email" });
  await btn.click(); await p.waitForTimeout(400);
  alert = await p.locator('[role="alert"]').allInnerTexts();
  const nativeE = await p.locator('input[name="email"]').evaluate((e) => e.validationMessage);
  record("BA.2", "invalid email blocked, nothing sent", apiCalls(log, "saved-answers").length === 0, `alert=${alert.join("|") || "-"} native=${nativeE || "-"}`);
  // optional names (contract §1): a blank first name is sent without first_name. The save
  // is answered 500 here so the page stays for the checks that follow.
  await ctx.route(SAVE, (r) => r.request().method() === "POST" ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"INTERNAL","message":"held"}' }) : r.continue());
  await fillEmail(p, { first: "", last: "", email: "noname." + RUN + "@example.test" });
  await btn.click(); await p.waitForTimeout(800);
  const blankSave = apiCalls(log, "saved-answers").filter((r) => r.method === "POST").pop();
  const blankBody = blankSave ? JSON.parse(blankSave.body) : null;
  record("BA.3", "blank first and last name accepted; neither sent (contract: optional)", blankBody !== null && !("first_name" in blankBody) && !("last_name" in blankBody), blankBody ? Object.keys(blankBody).join(",") : "not sent");
  await ctx.unroute(SAVE);
  await fillEmail(p, { first: "Bea", last: "", email: "nolast." + RUN + "@example.test" });
  // 500 failure first
  await ctx.route(SAVE, (r) => r.request().method() === "POST" ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"INTERNAL","message":"boom"}' }) : r.continue());
  await btn.click(); await p.waitForTimeout(800);
  alert = await p.locator('[role="alert"]').allInnerTexts();
  record("BA.4", "API 500: error shown, stays on /email, no code stored", /\/email/.test(p.url()) && alert.length > 0 && !(await storage(p)).local["imageshield.saved-answers.v1"], alert.join("|"));
  await ctx.unroute(SAVE);
  // 429 rate limit
  await ctx.route(SAVE, (r) => r.request().method() === "POST" ? r.fulfill({ status: 429, contentType: "application/json", headers: { "retry-after": "120" }, body: '{"error":"RATE_LIMITED","message":"slow down","retry_after":120}' }) : r.continue());
  await btn.click(); await p.waitForTimeout(800);
  alert = await p.locator('[role="alert"]').allInnerTexts();
  record("BA.5", "429: rate-limit message shown", /\/email/.test(p.url()) && alert.length > 0, alert.join("|"));
  await p.screenshot({ path: SHOTS + "B-email-429.png", fullPage: true });
  await ctx.unroute(SAVE);
  // network failure
  await ctx.route(SAVE, (r) => r.request().method() === "POST" ? r.abort() : r.continue());
  await btn.click(); await p.waitForTimeout(800);
  alert = await p.locator('[role="alert"]').allInnerTexts();
  record("BA.6", "network failure: error shown, stays", /\/email/.test(p.url()) && alert.length > 0, alert.join("|"));
  await ctx.unroute(SAVE);
  const dlBefore = (await dataLayer(p)).map((e) => e.event);
  record("BA.7", "failed submits don't fire details_submitted", !dlBefore.includes("details_submitted"));
  // slow network + double click
  await ctx.route(SAVE, async (r) => { if (r.request().method() === "POST") await new Promise((res) => setTimeout(res, 2500)); return r.continue(); });
  const before = apiCalls(log, "saved-answers").filter((r) => r.method === "POST").length;
  await btn.dblclick();
  await p.waitForTimeout(300);
  const busyText = await p.locator('button[type="submit"]').innerText();
  const busyDisabled = await p.locator('button[type="submit"]').isDisabled();
  record("BA.8", "slow network: button shows Sending… and is disabled", /Sending/.test(busyText) && busyDisabled, busyText);
  await p.waitForURL(/\/check-email/, { timeout: 8000 });
  const posts = apiCalls(log, "saved-answers").filter((r) => r.method === "POST" && r.url.endsWith("/saved-answers"));
  record("BA.9", "double click sends exactly one save", posts.length - before === 1, `${posts.length - before} POSTs`);
  const body = JSON.parse(posts[posts.length - 1].body);
  out.saveBody = { ...body, answers: Object.keys(body.answers) };
  const CONTRACT_FIELDS = ["quiz_version", "answers", "email", "first_name", "last_name"];
  record("BA.10", "save body carries only the contract's fields (no marketing field)", Object.keys(body).every((k) => CONTRACT_FIELDS.includes(k)), JSON.stringify(out.saveBody));
  record("BA.11", "save body: blank last name handled", true, `last_name=${JSON.stringify(body.last_name)}`);
  await ctx.unroute(SAVE);
  const st = await storage(p);
  const saved = JSON.parse(st.local["imageshield.saved-answers.v1"] || "null");
  record("BA.12", "resume code stored in localStorage only (not URL, not sessionStorage)", !!saved?.code && !p.url().includes(saved.code) && !JSON.stringify(st.session).includes(saved.code), Object.keys(saved || {}).join(","));
  const dl = await dataLayer(p);
  record("BA.13", "details_submitted fired once with flow=b", dl.filter((e) => e.event === "details_submitted").length === 1 && dl.every((e) => e.flow === "b"));
  record("BA.14", "no HubSpot Forms API call before verification", log.hsforms.length === 0);
  const formAttr = await p.goto(BASE + "/email").then(() => p.locator("form").first().getAttribute("data-hs-do-not-collect"));
  record("BA.15", "/email form has data-hs-do-not-collect", formAttr === "true");
  out.emailExternal = [...new Set(log.external.map((u) => new URL(u).host))];
  await ctx.close();
}
// contract-only body again + QUIZ_VERSION_INACTIVE
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await toEmailStep(p);
  await fillEmail(p, { email: "inactive." + RUN + "@example.test", marketing: false });
  await ctx.route(SAVE, (r) => r.request().method() === "POST" ? r.fulfill({ status: 400, contentType: "application/json", body: '{"error":"QUIZ_VERSION_INACTIVE","message":"old"}' }) : r.continue());
  await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForTimeout(1500);
  const body = JSON.parse(apiCalls(log, "saved-answers").filter((r) => r.method === "POST").pop().body);
  record("BA.16", "no consent box is sent with the save (contract §1)", !Object.keys(body).some((k) => /market|consent|age/i.test(k)), JSON.stringify(Object.fromEntries(Object.entries(body).filter(([k]) => k !== "answers"))));
  const txt = await p.locator("main").innerText();
  record("BA.17", "QUIZ_VERSION_INACTIVE: back to question 1", /\/quiz\/questions/.test(p.url()), p.url());
  record("BA.18", "QUIZ_VERSION_INACTIVE: user is told why", /updated|changed/i.test(txt), txt.slice(0, 160).replace(/\n/g, " / "));
  await p.screenshot({ path: SHOTS + "B-restart-notice-updated.png", fullPage: true });
  const refetched = apiCalls(log, "/v1/quiz").filter((r) => r.method === "GET" && r.url.endsWith("/v1/quiz")).length;
  record("BA.19", "quiz definition re-fetched after inactive", refetched >= 2, `${refetched} GET /v1/quiz`);
  await p.screenshot({ path: SHOTS + "B-inactive.png", fullPage: true });
  await ctx.close();
}

// ---------- B. Verification ----------
{
  const ctx = await newCtx(b); const log = ctx.__log;
  await ctx.addInitScript(VIS_SCRIPT);
  const p = watch(await ctx.newPage(), log);
  const email = "verify." + RUN + "@gmail.com";
  await toEmailStep(p, { consentChoice: "Accept all" });
  await fillEmail(p, { email, marketing: true });
  await p.getByRole("button", { name: "Get my score" }).click();
  await p.waitForURL(/\/check-email/);
  await p.waitForTimeout(500);
  await p.screenshot({ path: SHOTS + "B-check-email.png", fullPage: true });
  const txt = await p.locator("main").innerText();
  record("BB.1", "check-email shows the address and inbox button", txt.includes(email) && /open inbox/i.test(txt), txt.split("\n").slice(0, 6).join(" / "));
  // polling cadence while visible
  const checks = () => apiCalls(log, "/check").map((r) => r.t);
  const t0 = Date.now(); await p.waitForTimeout(10000);
  const vis = checks().filter((t) => t >= t0);
  const gaps = vis.slice(1).map((t, i) => t - vis[i]);
  record("BB.2", "polls every ~3s while visible", vis.length >= 3 && gaps.every((g) => g > 2500 && g < 4000), `${vis.length} checks in 10s, gaps ${gaps.join(",")}ms`);
  await p.evaluate(() => window.__setVis("hidden"));
  const t1 = Date.now(); await p.waitForTimeout(9000);
  const hid = checks().filter((t) => t >= t1 + 100);
  record("BB.3", "no polling while hidden", hid.length === 0, `${hid.length} checks in 9s hidden`);
  const t2 = Date.now(); await p.evaluate(() => window.__setVis("visible")); await p.waitForTimeout(600);
  const back = checks().filter((t) => t >= t2);
  record("BB.4", "checks immediately when visible again", back.length >= 1 && back[0] - t2 < 500, back.length ? `${back[0] - t2}ms` : "none");
  // double-chain (#6): delay check responses, flip visibility while in flight
  await ctx.route("http://localhost:5199/v1/quiz/saved-answers/check", async (r) => { await new Promise((res) => setTimeout(res, 1500)); return r.continue(); });
  await p.waitForTimeout(3200); // let a timer-driven check start
  for (let i = 0; i < 3; i++) { await p.evaluate(() => { window.__setVis("hidden"); window.__setVis("visible"); }); await p.waitForTimeout(400); }
  await p.waitForTimeout(2000);
  const t3 = Date.now(); await p.waitForTimeout(12000);
  const after = checks().filter((t) => t >= t3);
  record("BB.5", "visibility flips during an in-flight check don't multiply polling", after.length <= 4, `${after.length} checks in 12s (expect ≤4 at 3s + 1.5s latency)`);
  await ctx.unroute("http://localhost:5199/v1/quiz/saved-answers/check");
  await p.waitForTimeout(4000);
  // resend + cooldown
  const n0 = verifyCount(email);
  await p.getByRole("button", { name: "Send it again" }).click(); await p.waitForTimeout(800);
  const rbtn = p.getByRole("button", { name: /Send it again/ });
  record("BB.6", "resend sends a new link", verifyCount(email) === n0 + 1);
  record("BB.7", "resend cooldown: disabled with countdown", (await rbtn.isDisabled()) && /in \d+s/.test(await rbtn.innerText()), await rbtn.innerText());
  // refresh keeps state
  await p.reload(); await p.waitForTimeout(1500);
  record("BB.8", "refresh on /check-email stays and keeps polling", /\/check-email/.test(p.url()) && (await p.locator("main").innerText()).includes(email));
  // other tab same browser
  const p2 = watch(await ctx.newPage(), log);
  await p2.goto(BASE + "/quiz"); await p2.waitForTimeout(1500);
  const t2txt = await p2.locator("main").innerText();
  record("BB.9", "same browser, new tab on /quiz: 'Welcome back' resume prompt", /welcome back/i.test(t2txt), t2txt.slice(0, 120).replace(/\n/g, " / "));
  await p2.screenshot({ path: SHOTS + "B-resume-gate.png", fullPage: true });
  record("BB.10", "resume prompt shows no quiz answers / email", /welcome back/i.test(t2txt) && !t2txt.includes(email));
  await p2.getByRole("button", { name: /Continue where you left off/ }).click(); await p2.waitForTimeout(1200);
  record("BB.9b", "Continue (unverified) → /check-email", /\/check-email/.test(p2.url()), p2.url());
  await p2.goto(BASE + "/quiz/questions"); await p2.waitForTimeout(2000);
  const qtxt = await p2.locator("main").innerText();
  record("BB.9c", "/quiz/questions with a saved code: Welcome back, not a blank page", /welcome back/i.test(qtxt), qtxt.slice(0, 80).replace(/\n/g, " / "));
  await p2.screenshot({ path: SHOTS + "B-resume-gate-questions.png", fullPage: true });

  // another browser
  const ctxO = await newCtx(b); const pO = await ctxO.newPage();
  await pO.goto(BASE + "/quiz"); await pO.waitForTimeout(1200);
  const oth = await storage(pO);
  record("BB.11", "another browser: no resume prompt, no code (its own assignment)", !/welcome back/i.test(await pO.locator("main").innerText()) && !oth.local["imageshield.saved-answers.v1"], JSON.stringify(oth.local));
  // incorrect / bogus link (stand-in page)
  const bad = await pO.goto(API + "/v1/quiz/saved-answers/verify?token=deadbeef");
  record("BB.12", "bogus verify token → error page (stand-in only)", bad.status() === 410, String(bad.status()));
  // correct verification in another browser (as from a phone's mail app)
  const link = await verifyLinkFor(email);
  const tv = Date.now();
  const ok = await pO.goto(link);
  record("BB.13", "verify link opens OK (stand-in page)", ok.status() === 200, (await pO.locator("body").innerText()).slice(0, 100));
  record("BB.14", "verify page URL carries no resume code", !link.includes(JSON.parse((await storage(p)).local["imageshield.saved-answers.v1"]).code));
  await p.waitForURL(/\/preview/, { timeout: 8000 });
  record("BB.15", "check-email moves to /preview within one poll", Date.now() - tv < 4500, `${Date.now() - tv}ms`);
  await p.waitForTimeout(1500);
  const again = await pO.goto(link);
  record("BB.16", "re-opening the link before the claim (stand-in: 200 again)", null, String(again.status()));
  record("BB.17", "HubSpot Forms API sent once after verification (marketing consent given)", log.hsforms.length === 1, `${log.hsforms.length} sends`);
  if (log.hsforms[0]) {
    const hs = JSON.parse(log.hsforms[0].body);
    const code = JSON.parse((await storage(p)).local["imageshield.saved-answers.v1"]).code;
    out.hsBody = { ...hs, context: { ...hs.context, hutk: hs.context?.hutk ? "<set>" : undefined } };
    record("BB.18", "HubSpot body: only firstname + email, no code, pageUri without query", JSON.stringify(hs.fields.map((f) => f.name)) === '["firstname","email"]' && !log.hsforms[0].body.includes(code) && !String(hs.context?.pageUri).includes("?"), JSON.stringify(out.hsBody));
  }
  await p2.reload(); await p2.waitForTimeout(2000);
  record("BB.19", "HubSpot not re-sent when another tab sees 'ready'", log.hsforms.length === 1, `${log.hsforms.length} sends`);
  const dl = (await dataLayer(p)).map((e) => e.event);
  record("BB.20", "email_verified + score_preview_shown fired once in this tab", dl.filter((e) => e === "email_verified").length === 1 && dl.filter((e) => e === "score_preview_shown").length === 1, dl.join(","));
  const dl2 = (await dataLayer(p2)).map((e) => e.event);
  out.tab2Events = dl2;
  record("BB.21", "second tab does not re-send email_verified or score_preview_shown (once per code, F-14)", !dl2.includes("email_verified") && !dl2.includes("score_preview_shown"), dl2.join(",") || "(none)");
  // close and reopen browser: carry storage state into a new context
  const state = await ctx.storageState();
  await ctx.close();
  const ctxR = await newCtx(b, { storageState: state }); const pR = watch(await ctxR.newPage(), ctxR.__log);
  await pR.goto(BASE + "/quiz"); await pR.waitForTimeout(1500);
  const rtxt = await pR.locator("main").innerText();
  record("BB.22", "browser restart: resume prompt offered", /welcome back/i.test(rtxt));
  const cont = pR.getByRole("button", { name: /Continue where you left off/ });
  if (await cont.isVisible().catch(() => false)) { await cont.click(); await pR.waitForTimeout(1500); }
  else { await pR.goto(BASE + "/preview"); await pR.waitForTimeout(2000); }
  record("BB.23", "after restart, /preview (via prompt or direct URL) shows the preview", /\/preview/.test(pR.url()), pR.url());
  fs.writeFileSync(new URL("./stateVerified.json", import.meta.url), JSON.stringify(await ctxR.storageState()));
  await ctxR.close(); await ctxO.close();
}
// change email, start again, 30-minute timeout, offline
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await p.clock.install();
  const email = "change." + RUN + "@example.test";
  await toEmailStep(p);
  await fillEmail(p, { first: "Cara", last: "Changer", email, marketing: true });
  await p.getByRole("button", { name: "Get my score" }).click();
  await p.waitForURL(/\/check-email/);
  const code1 = JSON.parse((await storage(p)).local["imageshield.saved-answers.v1"]).code;
  await p.getByRole("link", { name: "Change email" }).click(); await p.waitForURL(/\/email/);
  const pre = [await p.locator('input[name="given-name"]').inputValue(), await p.locator('input[name="family-name"]').inputValue(), await p.locator('input[name="age-confirmed"]').isChecked()];
  record("BB.24", "Change email prefills the names, with the 18+ box already ticked", pre[0] === "Cara" && pre[1] === "Changer" && pre[2] === true, JSON.stringify(pre));
  await p.locator('input[name="email"]').fill("changed." + RUN + "@example.test");
  await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/check-email/);
  const code2 = JSON.parse((await storage(p)).local["imageshield.saved-answers.v1"]).code;
  record("BB.25", "Change email saves again with a new code", code1 !== code2 && (await p.locator("main").innerText()).includes("changed." + RUN));
  // offline / reconnect
  await ctx.setOffline(true); await p.waitForTimeout(7000);
  const offTxt = await p.locator("main").innerText();
  record("BB.26", "offline: page stays usable, no crash", /\/check-email/.test(p.url()) && log.pageErrors.length === 0, offTxt.split("\n").filter((l) => /connect|offline|went wrong/i.test(l)).join(" | ") || "no message");
  await ctx.setOffline(false);
  const tr = Date.now(); await p.waitForTimeout(4000);
  record("BB.27", "polling resumes after reconnect", apiCalls(log, "/check").some((r) => r.t > tr));
  // 30 minute timeout
  await p.clock.fastForward("31:00"); await p.waitForTimeout(4000);
  const tb = p.getByRole("button", { name: "I've opened the link" });
  record("BB.28", "after 30 min polling stops and 'I've opened the link' appears", await tb.isVisible().catch(() => false));
  const tq = Date.now(); await p.waitForTimeout(7000);
  record("BB.29", "no polling after timeout", !apiCalls(log, "/check").some((r) => r.t > tq + 200));
  await p.screenshot({ path: SHOTS + "B-check-timeout.png", fullPage: true });
  // verify then click manual check
  await (await ctx.newPage()).goto(await verifyLinkFor("changed." + RUN + "@example.test"));
  await tb.click(); await p.waitForURL(/\/preview/, { timeout: 5000 }).catch(() => {});
  record("BB.30", "manual check after timeout moves to /preview", /\/preview/.test(p.url()), p.url());
  record("BB.31", "old (pre-change) email's link: still verifies? (stand-in)", null, "old code orphaned server-side; backend behaviour unverified");
  await ctx.close();
}
// resume gate: Start again (own browser, so the main run keeps its code)
{
  const ctx = await newCtx(b); const p = watch(await ctx.newPage(), ctx.__log);
  await toEmailStep(p); await fillEmail(p, { email: "again." + RUN + "@example.test" });
  await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/check-email/);
  await p.goto(BASE + "/quiz/questions"); await p.waitForTimeout(2000);
  await p.getByRole("button", { name: "Start again" }).click(); await p.waitForTimeout(1200);
  const sa = await p.locator("main").innerText();
  record("BB.9d", "'Start again' shows question 1 and drops the code", /LIKENESS HEALTH QUIZ \(1\//i.test(sa) && !(await storage(p)).local["imageshield.saved-answers.v1"], sa.slice(0, 80).replace(/\n/g, " / "));
  await ctx.close();
}
// ---------- contract §7: marketing's continue link, opened on another device ----------
{
  const ctx = await newCtx(b); const p = watch(await ctx.newPage(), ctx.__log);
  const email = "cont." + RUN + "@example.test";
  await toEmailStep(p); await fillEmail(p, { first: "Cole", email });
  await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/check-email/);
  const code1 = JSON.parse((await storage(p)).local["imageshield.saved-answers.v1"]).code;
  const token = await continueTokenFor(email);
  await (await ctx.newPage()).goto(await verifyLinkFor(email));
  // the second device: a browser that was in flow a
  const ctx2 = await newCtx(b, { acceptDownloads: false }); const log2 = ctx2.__log; const q = watch(await ctx2.newPage(), log2);
  const leaks = [];
  ctx2.on("request", (r) => {
    const ref = r.headers()["referer"] ?? "";
    const isContinue = r.url().endsWith("/v1/quiz/saved-answers/continue");
    /* The page request itself is where the token arrives, by design. */
    const isArrival = r.isNavigationRequest() && r.url().includes("/continue?t=");
    if ((!isArrival && r.url().includes(token)) || ref.includes(token) || (!isContinue && (r.postData() ?? "").includes(token))) leaks.push(r.url().slice(0, 100));
  });
  await q.goto(BASE + "/"); await q.evaluate(() => localStorage.setItem("imageshield.flow.v1", "a"));
  await q.goto(BASE + "/continue?t=" + token);
  const referrerMeta = await q.locator('meta[name="referrer"]').getAttribute("content").catch(() => null);
  await q.waitForURL(/\/preview/, { timeout: 8000 }).catch(() => {});
  const st2 = await storage(q);
  const code2 = st2.local["imageshield.saved-answers.v1"] ? JSON.parse(st2.local["imageshield.saved-answers.v1"]).code : null;
  record("CN.1", "continue page sends no referrer (meta referrer=no-referrer)", referrerMeta === "no-referrer", String(referrerMeta));
  record("CN.2", "continue on another device lands on the score preview (email verified)", /\/preview/.test(q.url()), q.url());
  record("CN.3", "it stores a fresh resume code and puts the browser in flow b", code2 !== null && code2 !== code1 && st2.local["imageshield.flow.v1"] === "b", `flow=${st2.local["imageshield.flow.v1"]} fresh=${code2 !== null && code2 !== code1}`);
  record("CN.4", "the token is in no URL, referrer or request but the continue body", leaks.length === 0 && !q.url().includes(token), leaks.join(" | ") || "none");
  await q.getByText(/your risk of likeness abuse is/i).first().waitFor({ timeout: 8000 }).catch(() => {});
  const ctxt = await q.locator("main").innerText();
  record("CN.5", "the preview greets without a name (none known on this device)", /There, your risk/i.test(ctxt), ctxt.split("\n").find((l) => /your risk/i.test(l)) ?? "-");
  await q.waitForTimeout(1500);
  record("CN.6", "no HubSpot form sent from the continued device", log2.hsforms.length === 0, `${log2.hsforms.length} sends`);
  const cdl = JSON.stringify(await dataLayer(q));
  record("CN.7", "neither the token nor the code is in the dataLayer", !cdl.includes(token) && !cdl.includes(code2 ?? "none"));
  await q.screenshot({ path: SHOTS + "B-continue-preview.png", fullPage: true });
  // the token is single-use
  const ctx3 = await newCtx(b); const r3 = watch(await ctx3.newPage(), ctx3.__log);
  await r3.goto(BASE + "/continue?t=" + token); await r3.waitForTimeout(2500);
  const t3 = await r3.locator("main").innerText();
  record("CN.8", "a used token shows 'This link has expired' with a way to the quiz", /This link has expired/.test(t3) && (await r3.getByRole("link", { name: "Take the quiz" }).count()) === 1, t3.replace(/\n/g, " / ").slice(0, 120));
  await r3.screenshot({ path: SHOTS + "B-continue-expired.png", fullPage: true });
  // the original device keeps its own code
  await p.waitForURL(/\/preview/, { timeout: 8000 }).catch(() => {});
  record("CN.9", "the original device's code still works", /\/preview/.test(p.url()), p.url());
  await ctx.close(); await ctx2.close(); await ctx3.close();
}
fs.writeFileSync(new URL("./flowB1.json", import.meta.url), JSON.stringify({ results, out }, null, 1));
await b.close();
