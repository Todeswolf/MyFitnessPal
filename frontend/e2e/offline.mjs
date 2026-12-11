// Offline checks for the gym: start offline right after the first visit, start on a hanging
// network, and a whole training day without network.
// Usage: npm run build && npx vite preview &  then  node e2e/offline.mjs  (MFP_URL for another address)
import { chromium, devices } from "playwright";
const URL_ = process.env.MFP_URL ?? "http://localhost:4173/";
const b = await chromium.launch();
const res = {};
{ // 1: first visit only, then offline
  const ctx = await b.newContext({ ...devices["Pixel 7"] }); const p = await ctx.newPage();
  await p.goto(URL_); await p.getByText("Sicherheit zuerst").waitFor();
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await p.waitForTimeout(1500);
  await ctx.setOffline(true);
  try { await p.reload({ timeout: 10000 }); await p.getByText("Sicherheit zuerst").waitFor({ timeout: 8000 }); res.firstVisitOffline = "ok"; }
  catch (e) { res.firstVisitOffline = "FAIL: " + e.message.split("\n")[0]; }
  await ctx.close();
}
{ // 2: second start with a hanging network
  const ctx = await b.newContext({ ...devices["Pixel 7"] }); const p = await ctx.newPage();
  await p.goto(URL_); await p.getByText("Sicherheit zuerst").waitFor();
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await p.reload(); await p.getByText("Sicherheit zuerst").waitFor(); await p.waitForTimeout(1000);
  await ctx.route("**/*", async (r) => { await new Promise((ok) => setTimeout(ok, 30000)); await r.continue().catch(() => {}); });
  const t0 = Date.now();
  try { await p.reload({ timeout: 40000 }); await p.getByText("Sicherheit zuerst").waitFor({ timeout: 40000 }); res.lieFiStartSeconds = (Date.now() - t0) / 1000; }
  catch (e) { res.lieFiStartSeconds = "FAIL: " + e.message.split("\n")[0]; }
  await ctx.close();
}
{ // 3: a whole training day without network (only the very first visit was online)
  const ctx = await b.newContext({ ...devices["Pixel 7"] }); const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(URL_); await p.getByText("Sicherheit zuerst").waitFor();
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true)); await p.waitForTimeout(1000);
  await ctx.setOffline(true);
  try {
    await p.reload(); await p.getByText("Sicherheit zuerst").waitFor();
    for (const x of await p.getByRole("button", { name: "Nein" }).all()) await x.click();
    await p.getByRole("button", { name: "Weiter" }).click(); await p.getByRole("button", { name: "Männlich" }).click();
    await p.getByRole("button", { name: "Weiter" }).click(); await p.getByRole("button", { name: "Weiter" }).click();
    await p.getByRole("button", { name: "Los geht's" }).click();
    await p.getByRole("heading", { name: "Heute", exact: true }).waitFor();
    await p.getByRole("button", { name: "Gym A – Beine, Brust, Rücken" }).click();
    await p.getByText("Beinpresse").first().waitFor();
    await p.getByLabel("kg", { exact: true }).first().fill("60");
    await p.getByLabel("Wdh.", { exact: true }).first().fill("10");
    await p.getByRole("button", { name: "Satz erledigt" }).first().click();
    await p.getByRole("button", { name: "Einheit abschließen" }).evaluate((el) => el.click());
    await p.getByRole("group", { name: "Session-RPE" }).getByRole("button").nth(2).click();
    await p.getByRole("button", { name: "Speichern & auswerten" }).click();
    await p.getByText("Was die App gelernt hat").waitFor();
    await p.reload();
    await p.getByRole("button", { name: "Fortschritt" }).click();
    await p.locator('option[value="e1rm:leg_press"]').waitFor({ state: "attached" });
    res.offlineTrainingDay = errs.length ? "errors: " + errs.join("; ") : "ok";
  } catch (e) { res.offlineTrainingDay = "FAIL: " + e.message.split("\n").slice(0, 3).join(" / "); }
  await ctx.close();
}
console.log(JSON.stringify(res));
await b.close();
