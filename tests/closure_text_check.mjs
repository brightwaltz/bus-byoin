// 閉院の照合（docs/閉院の照合.md、12/10）の後の画面の文の検査。site/ を手元で配り、市ごとに出典（#credits）と受付時間の注意（#hours-text）を読む。
// 使い方: PLAYWRIGHT_MODULE=<playwright の index.mjs> node tests/closure_text_check.mjs
// - 照らした 10 市：「照らした」と書き、その市で外した病院だけを理由つきで出す。「閉院の確かめもしていません」とは書かない。
// - 高知市：外した病院は高知市の分（高橋病院）だけ。ほかの市の病院の理由を出さない。
// - 照らしていない市区町村（例 魚津市）：今までどおり「照合をしていない」「確かめもしていません」。
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const PORT = 18833;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", SITE], { stdio: "ignore" });
const base = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 50; i++) { try { if ((await fetch(base)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

const NOT_CHECKED_CREDIT = "閉院などの照合をしていない";
const NOT_CHECKED_HOURS = "閉院した病院の確かめもしていません";
const CHECKED = "保険医療機関の一覧（2026 年 12 月 1 日時点）と照らした";
const CASES = [
  { hash: "", name: "高知市", has: ["外した病院：高橋病院"], not: ["丹羽病院", "聖ヶ塔病院", "大東よつば病院"] },
  { hash: "#m33100", name: "岡山市", has: [CHECKED, "外した病院：丹羽病院", "外した病院：幸町記念病院"], not: [NOT_CHECKED_CREDIT, NOT_CHECKED_HOURS, "高橋病院", "聖ヶ塔病院"] },
  { hash: "#kumamoto", name: "熊本市", has: [CHECKED, "外した病院：聖ヶ塔病院", "外した病院：自衛隊熊本病院"], not: [NOT_CHECKED_CREDIT, NOT_CHECKED_HOURS, "丹羽病院"] },
  { hash: "#m44201", name: "大分市", has: [CHECKED, "外した病院：大東よつば病院"], not: [NOT_CHECKED_CREDIT, NOT_CHECKED_HOURS] },
  { hash: "#m23100", name: "名古屋市", has: [CHECKED, "外した病院は無い"], not: [NOT_CHECKED_CREDIT, NOT_CHECKED_HOURS, "外した病院："] },
  { hash: "#m16204", name: "魚津市（照らしていない）", has: [NOT_CHECKED_CREDIT, NOT_CHECKED_HOURS], not: [CHECKED, "外した病院："] },
];
const browser = await chromium.launch();
const errors = [];
let fails = 0;
for (const c of CASES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (e) => errors.push(`${c.name}: ${e}`));
  await page.goto(base + c.hash, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(2500);
  const text = (await page.locator("#credits").textContent().catch(() => "")) + "\n" + (await page.locator("#hours-text").textContent().catch(() => ""));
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
