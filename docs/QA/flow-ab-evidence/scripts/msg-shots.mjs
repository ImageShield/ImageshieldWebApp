// Flow B messaging round: screenshots of every flow b step + flow a's /otp (must be unchanged).
// Run against a build pointed at the stand-in API. OUT=before|after.
import { launch, newCtx, BASE, consent, doQuiz, tick, fillPhone, toEmailStep, fillEmail, verifyLinkFor, enterOtp, waitScore } from "./lib.mjs";
import fs from "node:fs";
const OUT = process.env.OUT ?? "before";
const dir = new URL(`./shots/messaging/${OUT}/`, import.meta.url).pathname;
fs.mkdirSync(dir, { recursive: true });
const RUN = Date.now().toString(36);
const b = await launch();
const sizes = { desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } };
const shot = (p, name, fullPage = true) => p.screenshot({ path: `${dir}${name}.png`, fullPage });
const texts = {};
let n = 0;
const BASE_NUM = 1000 + Math.floor(Math.random() * 8000);
const num = () => `202${String(BASE_NUM + n++).padStart(7, "5")}`;
for (const [size, viewport] of Object.entries(sizes)) {
  {
    const ctx = await newCtx(b, { viewport }); const p = await ctx.newPage();
    await p.goto(BASE + "/quiz?flow=a"); await consent(p); await doQuiz(p); await p.waitForURL(/\/details/);
    await p.locator('input[name="given-name"]').fill("Ada"); await p.locator('input[name="family-name"]').fill("Tester");
    await p.locator('input[name="email"]').fill(`a.${RUN}.${size}@example.com`); await fillPhone(p, num());
    await tick(p, "sms-consent"); await tick(p, "age-confirmed");
    await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/otp/); await p.waitForTimeout(800);
    await shot(p, `A-otp-${size}`); texts[`A-otp-${size}`] = await p.locator("main").innerText(); await ctx.close();
  }
  {
    const ctx = await newCtx(b, { viewport }); const p = await ctx.newPage();
    await toEmailStep(p); await p.waitForTimeout(600); await shot(p, `B-1-email-${size}`);
    const email = `b.${RUN}.${size}@gmail.com`;
    await p.locator('input[name="given-name"]').fill("Bea"); await p.locator('input[name="family-name"]').fill("Tester"); await p.locator('input[name="email"]').fill(email); await tick(p, "age-confirmed");
    await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/check-email/); await p.waitForTimeout(800);
    await shot(p, `B-2-check-email-${size}`);
    const v = await ctx.newPage(); await v.goto(await verifyLinkFor(email)); await v.close();
    await p.waitForURL(/\/preview/, { timeout: 10000 }); await p.waitForTimeout(1800);
    await shot(p, `B-3-preview-${size}`); await shot(p, `B-3-preview-${size}-fold`, false);
    texts[`B-preview-${size}`] = await p.locator("main").innerText();
    await fillPhone(p, num()); await tick(p, "sms-consent");
    await p.getByRole("button", { name: "See my full report" }).click(); await p.waitForURL(/\/otp/); await p.waitForTimeout(1200);
    await shot(p, `B-4-otp-${size}`); texts[`B-otp-${size}`] = await p.locator("main").innerText();
    await enterOtp(p); await waitScore(p); await p.waitForTimeout(1500);
    await shot(p, `B-5-score-${size}`);
    await ctx.close();
  }
}
fs.writeFileSync(`${dir}texts.json`, JSON.stringify(texts, null, 1));
await b.close();
console.log("done", dir);
