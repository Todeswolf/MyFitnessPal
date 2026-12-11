// End-to-end check of the "Rekomposition" programme (onboarding choice, gym A, home circuit, settings).
import { chromium, devices } from "playwright";
// Usage: npm run build && npx vite preview &  then  node e2e/rekomp.mjs <screenshot-dir>
import fs from "node:fs";
const OUT = process.argv[2] ?? "e2e-out/rekomp";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["Pixel 7"] });
const p = await ctx.newPage();
const errors = [];
p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
p.on("dialog", (d) => d.accept());
const step = (s) => console.log("✓", s);

await p.goto("http://localhost:4173/");
await p.getByText("Sicherheit zuerst").waitFor();
for (const b of await p.getByRole("button", { name: "Nein" }).all()) await b.click();
await p.getByRole("button", { name: "Weiter" }).click();
await p.getByRole("button", { name: "Männlich" }).click();
await p.getByRole("button", { name: "Weiter" }).click();
await p.getByRole("button", { name: "Rekomposition (empfohlen)" }).click();
await p.screenshot({ path: `${OUT}/01-onboarding-program.png` });
await p.getByRole("button", { name: "Weiter" }).click();
await p.getByRole("button", { name: "Los geht's" }).click();
await p.getByRole("heading", { name: "Heute", exact: true }).waitFor();
step("onboarding with Rekomposition");
await p.screenshot({ path: `${OUT}/02-today.png`, fullPage: true });

await p.getByRole("button", { name: "Gym A – Beine, Brust, Rücken" }).click();
await p.getByText("Beinpresse").first().waitFor();
const heads = await p.locator(".block-head h3").allInnerTexts();
console.log("  Gym A:", heads.join(" | "));
const targets = await p.locator(".block-head .target").allInnerTexts();
console.log("  Latzug:", targets[2]);
if (!targets[2].includes("25 kg")) throw new Error("Latzug start weight");
await p.screenshot({ path: `${OUT}/03-gym-a.png`, fullPage: true });
step("gym A prescription");
await p.getByRole("button", { name: "Abbrechen" }).evaluate((el) => el.click());
await p.getByRole("heading", { name: "Heute", exact: true }).waitFor();

await p.getByRole("button", { name: "Home-Zirkel (ohne Geräte)" }).click();
await p.getByText("Kniebeuge (Körpergewicht)").first().waitFor();
await p.screenshot({ path: `${OUT}/04-home.png`, fullPage: true });
await p.getByRole("button", { name: "Satz erledigt" }).first().click();
await p.waitForTimeout(300);
const open = await p.locator("section.block.active .block-head h3").innerText();
console.log("  after Z1 round 1, open:", open);
if (!/Liegestütz/.test(open)) throw new Error("circuit did not advance");
step("circuit advances to Z2");
await p.screenshot({ path: `${OUT}/05-circuit.png` });
await p.getByRole("button", { name: "Abbrechen" }).evaluate((el) => el.click());

await p.getByRole("button", { name: "Profil" }).click();
await p.getByRole("heading", { name: "Programm" }).waitFor();
await p.screenshot({ path: `${OUT}/06-settings.png`, fullPage: true });
step("settings show programme");
console.log("console errors:", errors.length ? errors : "none");
await browser.close();
