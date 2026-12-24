// Screenshots of Flow A and Flow B screens, desktop and phone. OUT=dir prefix.
import { launch, newCtx, BASE, consent, doQuiz, tick, fillPhone, toEmailStep, fillEmail, verifyLinkFor } from "./lib.mjs";
const OUT = process.env.OUT ?? "before";
const dir = new URL(`./shots/ui-iteration/${OUT}/`, import.meta.url).pathname;
import fs from "node:fs"; fs.mkdirSync(dir, { recursive: true });
const RUN = Date.now().toString(36);
const b = await launch();
const sizes = { desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } };
const shot = (p, name) => p.screenshot({ path: `${dir}${name}.png`, fullPage: true });
for (const [size, viewport] of Object.entries(sizes)) {
  // Flow A: details and otp
  {
    const ctx = await newCtx(b, { viewport }); const p = await ctx.newPage();
    await p.goto(BASE + "/quiz?flow=a"); await consent(p); await doQuiz(p); await p.waitForURL(/\/details/);
    await p.waitForTimeout(600); await shot(p, `A-details-${size}`);
    await p.locator('input[name="given-name"]').fill("Ada"); await p.locator('input[name="family-name"]').fill("Tester");
    await p.locator('input[name="email"]').fill(`a.${RUN}.${size}@gmail.com`); await fillPhone(p);
    await tick(p, "sms-consent"); await tick(p, "age-confirmed");
    await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/otp/); await p.waitForTimeout(600);
    await shot(p, `A-otp-${size}`); await ctx.close();
  }
  // Flow B: email, check-email (gmail + other), preview
  for (const domain of ["gmail.com", "example.test"]) {
    const ctx = await newCtx(b, { viewport }); const p = await ctx.newPage();
    await toEmailStep(p); await p.waitForTimeout(600);
    if (domain === "gmail.com") await shot(p, `B-email-${size}`);
    const email = `b.${RUN}.${size}@${domain}`;
    await fillEmail(p, { first: "Bea", email });
    await p.getByRole("button", { name: "See my score" }).click(); await p.waitForURL(/\/check-email/); await p.waitForTimeout(800);
    await shot(p, `B-check-email-${domain.split(".")[0]}-${size}`);
    if (domain === "gmail.com") {
      // resend feedback once the cooldown has run (30 s): skip waiting, just shoot the countdown state above
      const v = await ctx.newPage(); await v.goto(await verifyLinkFor(email)); await v.close();
      await p.waitForURL(/\/preview/, { timeout: 10000 }); await p.waitForTimeout(1500);
      await shot(p, `B-preview-${size}`);
    }
    await ctx.close();
  }
}
await b.close();
console.log("done", dir);
