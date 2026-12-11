// 時刻表の照合（docs/時刻表の照合_10市.md、12/10）の後の画面の文の検査。site/ を手元で配り、市ごとに出典（#credits）を読む。
// 使い方: PLAYWRIGHT_MODULE=<playwright の index.mjs> node tests/ttcheck_text_check.mjs
// - 照らした 10 市：「事業者の Web の時刻表と、無作為に選んだ 10 区間を照らした」と、照らせた区間の数を書く。「照合はしていない」とは書かない。
//   岡山市は照らせたのが 8 区間（2 区間は停留所の時刻が公表されていない）。
// - 照らしていない市区町村（例 魚津市）：今までどおり「事業者の時刻表との照合はしていない」。
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const PORT = 18835;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", SITE], { stdio: "ignore" });
const base = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 50; i++) { try { if ((await fetch(base)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

const NOT_CHECKED = "事業者の時刻表との照合はしていない";
const CHECKED = "事業者の Web の時刻表と、無作為に選んだ 10 区間を照らした";
const all10 = "照らせた 10 区間で発の時刻がすべて同じ";
const CASES = [
  ...["m06201", "m23100", "m24201", "m30201", "m34100", "m36201", "m41201", "kumamoto", "m44201"].map((b) => ({ hash: `#${b}`, name: b, has: [CHECKED, all10], not: [NOT_CHECKED] })),
  { hash: "#m33100", name: "m33100（岡山市）", has: [CHECKED, "照らせた 8 区間で発の時刻がすべて同じ", "2 区間は停留所の時刻が公表されていなかった"], not: [NOT_CHECKED, all10] },
  { hash: "#m16204", name: "魚津市（照らしていない）", has: [NOT_CHECKED], not: [CHECKED] },
];
const browser = await chromium.launch();
const errors = [];
let fails = 0;
for (const c of CASES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (e) => errors.push(`${c.name}: ${e}`));
  await page.goto(base + c.hash, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(2500);
  const text = (await page.locator("#credits").textContent().catch(() => "")) || "";
  const miss = c.has.filter((s) => !text.includes(s));
  const extra = c.not.filter((s) => text.includes(s));
  const ok = !miss.length && !extra.length;
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "落ち"} ${c.name}${miss.length ? `　無い：${miss.join("／")}` : ""}${extra.length ? `　あってはいけない：${extra.join("／")}` : ""}`);
  await page.close();
}
await browser.close();
server.kill();
console.log(`console のエラー ${errors.length}`, errors.slice(0, 3));
console.log(fails || errors.length ? `落ちた ${fails} 件` : `${CASES.length} 件とも通った`);
process.exit(fails || errors.length ? 1 : 0);
