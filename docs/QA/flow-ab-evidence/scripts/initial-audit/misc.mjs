import fs from "node:fs";
import { launch, newCtx, watch, BASE, consent, doQuiz, record, results, apiCalls, verifyCount, fillEmail } from "./lib.mjs";
const b = await launch();
// storage blocked
{
  const ctx = await newCtx(b); const log = ctx.__log;
  await ctx.addInitScript(() => { Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("blocked", "SecurityError"); } }); });
  const p = watch(await ctx.newPage(), log);
  const email = "blocked" + Date.now() + "@example.test";
  await p.goto(BASE + "/quiz?flow=b"); await consent(p); await doQuiz(p); await p.waitForTimeout(800);
  record("ST.1", "localStorage blocked + ?flow=b: where does the quiz end", null, p.url());
  if (/\/email/.test(p.url())) {
    await fillEmail(p, { email });
    for (let i = 0; i < 3 && /\/email/.test(p.url()); i++) {
      await p.getByRole("button", { name: "See my score" }).click(); await p.waitForTimeout(2500);
    }
    record("ST.2", "storage blocked: email submit loops back and re-sends", verifyCount(email) <= 1, `url=${p.url()} saves=${apiCalls(log, "saved-answers").filter(r=>r.url.endsWith("/saved-answers")).length} emails=${verifyCount(email)} errors=${log.pageErrors.length}`);
  }
  await ctx.close();
}
// bundle: JS bytes per route, branch vs main
const sizes = {};
for (const [name, base] of [["branch", "http://localhost:3100"], ["main", "http://localhost:3200"]]) {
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
