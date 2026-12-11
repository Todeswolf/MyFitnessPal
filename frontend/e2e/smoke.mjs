// End-to-end smoke test of the PWA in a real (headless) Chrome, phone-sized.
// Usage:  npm run build && npx vite preview &     (serves on :4173)
//         node e2e/smoke.mjs <screenshot-dir>     (needs the `playwright` package)
// MFP_URL=http://localhost:8765/MyFitnessPal/ tests a sub-folder deployment.
import { chromium, devices } from "playwright";
import fs from "node:fs";

const BASE = process.env.MFP_URL ?? "http://localhost:4173/";
const OUT = process.argv[2] ?? "e2e-out";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["Pixel 7"], acceptDownloads: true });
const errors = [];
const watch = (p) => {
  p.on("console", (m) => { if (m.type() === "error" || /Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  p.on("dialog", async (d) => { await d.accept(d.type() === "prompt" ? "LÖSCHEN" : undefined); });
};
const p = await ctx.newPage();
watch(p);
const step = (s) => console.log("✓", s);

await p.goto(BASE);
await p.getByText("Sicherheit zuerst").waitFor();
for (const b of await p.getByRole("button", { name: "Nein" }).all()) await b.click();
await p.getByRole("button", { name: "Weiter" }).click();
await p.getByRole("button", { name: "Männlich" }).click();
await p.getByRole("button", { name: "Weiter" }).click();
await p.getByRole("button", { name: "Standard (mit Ausdauer)" }).click();
await p.getByRole("button", { name: "Weiter" }).click();
await p.getByRole("button", { name: "Los geht's" }).click();
await p.getByRole("heading", { name: "Heute", exact: true }).waitFor();
step("onboarding");

for (const g of ["Schlafqualität", "Energie", "Muskelkater", "Stress"]) {
  await p.getByRole("group", { name: g }).getByRole("button").nth(g === "Muskelkater" || g === "Stress" ? 1 : 3).click();
}
await p.getByRole("button", { name: "Speichern" }).click();
await p.getByText("Gut erholt").first().waitFor();
await p.screenshot({ path: `${OUT}/01-today.png` });
step("readiness saved");

await p.getByRole("button", { name: "Gym A – Kniebeuge & Drücken" }).click();
await p.getByText("Kniebeuge (Langhantel)").first().waitFor();
const kg = p.getByLabel("kg", { exact: true });
await kg.first().fill("80");
const reps = p.getByLabel("Wdh.", { exact: true });
await reps.first().fill("8");
await p.getByRole("button", { name: "Satz erledigt" }).first().click();
await p.waitForTimeout(300);
const next = await kg.nth(1).inputValue();
if (next !== "85") throw new Error("autoreg expected 85, got " + next);
await p.screenshot({ path: `${OUT}/02-workout.png` });
step("set logged, autoregulation suggests " + next + " kg");
await p.getByRole("button", { name: "Satz erledigt" }).nth(1).click();

await p.getByRole("button", { name: "Einheit abschließen" }).click();
await p.getByRole("group", { name: "Session-RPE" }).getByRole("button").nth(2).click();
await p.getByRole("button", { name: "Speichern & auswerten" }).click();
await p.getByText("Was die App gelernt hat").waitFor();
const learned = await p.locator(".list-item").first().innerText();
await p.screenshot({ path: `${OUT}/03-result.png` });
step("finished: " + learned.replace(/\s+/g, " "));

// Persistence across reloads (IndexedDB)
await p.reload();
await p.getByRole("button", { name: "Fortschritt" }).click();
await p.locator('option[value="e1rm:back_squat"]').waitFor({ state: "attached" });
await p.screenshot({ path: `${OUT}/04-progress.png` });
step("data survives reload");

// Offline: service worker serves the app shell
await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await p.reload(); // let the SW control the page
await ctx.setOffline(true);
await p.reload();
await p.getByRole("button", { name: "Fortschritt" }).click();
await p.locator('option[value="e1rm:back_squat"]').waitFor({ state: "attached" });
await ctx.setOffline(false);
step("works offline");

// Single tab lock
const p2 = await ctx.newPage();
await p2.goto(BASE);
await p2.getByText("bereits in einem anderen Tab").waitFor();
await p2.close();
step("second tab is blocked");

// Backup → delete → restore
await p.getByRole("button", { name: "Profil" }).click();
await p.getByText("Letztes Backup").waitFor();
await p.screenshot({ path: `${OUT}/05-settings.png`, fullPage: true });
const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Backup herunterladen (.sqlite)" }).click()]);
const backupPath = `${OUT}/backup.sqlite`;
await dl.saveAs(backupPath);
const head = fs.readFileSync(backupPath).subarray(0, 15).toString();
if (head !== "SQLite format 3") throw new Error("bad backup " + head);
step(`backup downloaded (${fs.statSync(backupPath).size} bytes) as ${dl.suggestedFilename()}`);

const [csv] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "CSV-Export (ZIP)" }).click()]);
await csv.saveAs(`${OUT}/export.zip`);
step("csv zip " + csv.suggestedFilename());

await Promise.all([p.waitForEvent("load"), p.getByRole("button", { name: "Alle Daten löschen" }).click()]);
await p.getByText("Sicherheit zuerst").waitFor();
step("all data deleted → onboarding");

const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("button", { name: /schon ein Backup/ }).click()]);
await Promise.all([p.waitForEvent("load"), chooser.setFiles(backupPath)]);
await p.getByRole("heading", { name: "Heute", exact: true }).waitFor();
await p.getByRole("button", { name: "Fortschritt" }).click();
await p.locator('option[value="e1rm:back_squat"]').waitFor({ state: "attached" });
step("backup restored");

console.log("console errors:", errors.length ? errors : "none");
await browser.close();
if (errors.length) process.exit(1);
