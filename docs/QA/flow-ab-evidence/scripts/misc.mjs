import fs from "node:fs";
import { launch, newCtx, watch, BASE, SHOTS, consent, doQuiz, record, results, apiCalls, verifyCount, fillEmail } from "./lib.mjs";
const b = await launch();
// storage blocked
{
  const ctx = await newCtx(b); const log = ctx.__log;
  await ctx.addInitScript(() => { Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("blocked", "SecurityError"); } }); });
  const p = watch(await ctx.newPage(), log);
  const email = "blocked" + Date.now() + "@example.test";
  await p.goto(BASE + "/quiz?flow=b"); await consent(p); await doQuiz(p); await p.waitForTimeout(800);
  record("ST.1", "localStorage blocked + ?flow=b (switch on): visitor is in flow a → /details", /\/details/.test(p.url()), p.url());
  record("ST.2", "storage blocked: no saved-answers call, no email, no page error", apiCalls(log, "saved-answers").length === 0 && verifyCount(email) === 0 && log.pageErrors.length === 0, `saves=${apiCalls(log, "saved-answers").length} errors=${log.pageErrors.length}`);
  await p.goto(BASE + "/email"); await p.waitForTimeout(1500);
  record("ST.3", "storage blocked: /email by URL hands over to flow a (not a blank or dead-end page)", !/\/email$/.test(new URL(p.url()).pathname), p.url());
  await ctx.close();
}
// saved-answers write refused (quota) while the flow itself is stored
{
  const ctx = await newCtx(b); const log = ctx.__log;
  await ctx.addInitScript(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith("imageshield.saved-answers")) throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); }; });
  const p = watch(await ctx.newPage(), log);
  const email = "quota" + Date.now() + "@example.test";
  await p.goto(BASE + "/quiz?flow=b"); await consent(p); await doQuiz(p); await p.waitForURL(/\/email/);
  await fillEmail(p, { email }); await p.getByRole("button", { name: "See my score" }).click(); await p.waitForTimeout(1500);
  const al = await p.locator('[role="alert"]').allInnerTexts();
  record("ST.4", "code can't be kept: message on /email, nothing saved or emailed, no redirect", /\/email$/.test(new URL(p.url()).pathname) && al.some((t) => /browser/i.test(t)) && apiCalls(log, "saved-answers").length === 0 && verifyCount(email) === 0, al.join(" | "));
  await p.screenshot({ path: SHOTS + "B-storage-blocked-message.png", fullPage: true });
  await ctx.close();
}
// bundle: JS bytes per route, branch vs main
const sizes = {};
for (const [name, base] of [["branch-off", "http://localhost:3100"], ["branch-on", "http://localhost:3300"], ["main", "http://localhost:3200"]]) {
  for (const path of ["/quiz", "/quiz/questions", "/details", "/otp", "/calculating", "/score", "/email", "/check-email", "/preview"]) {
    const ctx = await b.newContext(); let bytes = 0;
    ctx.on("response", async (r) => { if (r.url().endsWith(".js") && r.url().startsWith(base)) { try { bytes += (await r.body()).length; } catch {} } });
    const p = await ctx.newPage(); const res = await p.goto(base + path, { waitUntil: "networkidle" }).catch(() => null);
    sizes[`${name} ${path}`] = res && res.status() < 400 ? Math.round(bytes / 1024) + " KB" : `HTTP ${res?.status()}`;
    await ctx.close();
  }
}
console.log(JSON.stringify(sizes, null, 1));
fs.writeFileSync(new URL("./misc.json", import.meta.url), JSON.stringify({ results, sizes }, null, 1));
await b.close();
