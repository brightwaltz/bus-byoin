// 見本の家（docs/見本の家.md、12/10）の画面の検査。site/ を手元で配り、市ごとに見本のボタンを読んで押す。
// 使い方: PLAYWRIGHT_MODULE=<playwright の index.mjs> node tests/samples_ui_check.mjs
// - 名前を出す 10 市：ボタンが site/samples.js の 2 つ（名前も同じ並び）で、押すと家が置かれ、病院の判定が地図の一覧に出る。
// - ボタンの字は「家の名と 1 日の便の数」なので、見本の名前は読み上げの名前（aria-label）の「見本の家：」から「。」までで比べる。
// - 高知市：ボタンは家の場所の 4 つ。時刻つきの見本「土佐山・15 時に出る」は、土佐山の家を開いた後の知らせから 15:00 にできる。
// - 名前を出していない市区町村（例 魚津市）：見本の家の欄は出ない。
// - 10 市：1 つ目の見本で一覧の先頭の病院を開くと、時刻の注記が「事業者の Web の時刻表と 10 区間を照らし」になっている。
// - 熊本市・全国の束の「今は高知市だけです」の文：見本のある市では見本の家を挙げず、見本の無い市区町村では挙げる。
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const src = readFileSync(join(SITE, "samples.js"), "utf8");
const BY = JSON.parse(src.slice(src.indexOf("{", src.indexOf("SAMPLES_BY_CITY")), src.lastIndexOf("}") + 1));
const KOCHI = ["はりまや橋（中心部）", "長浜（南）", "土佐山（北の山あい）", "春野町西分（バス停が遠い）"];

const PORT = 18834;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", SITE], { stdio: "ignore" });
const base = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 50; i++) { try { if ((await fetch(base)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

const CASES = [
  { hash: "", name: "高知市", labels: KOCHI, click: false },
  ...Object.entries(BY).map(([b, s]) => ({ hash: `#${b}`, name: b, labels: s.map((x) => x.label), click: true })),
  { hash: "#m16204", name: "魚津市（名前を出していない）", labels: [], click: false },
];
const browser = await chromium.launch();
const errors = [];
let fails = 0;
for (const c of CASES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (e) => errors.push(`${c.name}: ${e}`));
  await page.goto(base + c.hash, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(2000);
  const buttons = page.locator(".samples button");
  const visible = await page.locator(".samples").isVisible().catch(() => false);
  const got = visible ? await buttons.evaluateAll((bs) => bs.map((b) => /^見本の家：(.+?)。/.exec(b.getAttribute("aria-label") ?? "")?.[1])) : [];
  const probs = [];
  if (JSON.stringify(got) !== JSON.stringify(c.labels)) probs.push(`ボタン ${JSON.stringify(got)}（期待 ${JSON.stringify(c.labels)}）`);
  // 「今は高知市だけです」の 1 文（#city-data）：見本のある市では「見本の家」を挙げない。見本の無い市区町村では挙げる
  if (c.hash) {
    const about = (await page.locator("#city-data").textContent().catch(() => "")) || "";
    const says = about.includes("見本の家・");
    if (!about.includes("今は高知市だけです")) probs.push("「今は高知市だけです」の文が無い");
    else if (says !== !c.labels.length) probs.push(`「今は高知市だけです」の文の見本の家（${says ? "挙げている" : "挙げていない"}）`);
  }
  if (!c.hash && !probs.length) {
    await buttons.nth(KOCHI.findIndex((s) => s.startsWith("土佐山"))).click();
    await page.locator("#late-note [data-at]", { hasText: "15 時に出る" }).click({ timeout: 5000 }).catch(() => probs.push("土佐山の家に「15 時に出る」の知らせが無い"));
    const t = await page.locator("#time").inputValue();
    if (t !== "15:00") probs.push(`「15 時に出る」の後の時刻「${t}」`);
  }
  if (c.click && !probs.length) {
    for (let i = 0; i < got.length; i++) {
      if (i) await page.locator("[data-tofind]").first().click();   // 見本のボタンは最初の画面だけにある。「変える」で戻る
      await buttons.nth(i).click();
      await page.waitForTimeout(1500);
      const home = ((await page.locator("#home").textContent().catch(() => "")) || "") + " " + ((await page.locator("#home-line").textContent().catch(() => "")) || "");
      const rows = await page.locator("#list .row-b").count();
      const summary = ((await page.locator("#summary").textContent().catch(() => "")) || "").trim();
      if (/の外です/.test(home) || !home.includes(got[i].replace(/（.*$/, ""))) probs.push(`${got[i]}：家の欄「${home.slice(0, 80)}」`);
      if (!rows || !summary) probs.push(`${got[i]}：病院の一覧が出ない（行 ${rows}・数「${summary}」）`);
      // 1 つ目の見本で、一覧の（歩いて行ける病院を除いた）先頭の病院を開き、時刻の注記が照らした市の文か（docs/時刻表の照合_10市.md）
      if (i === 0 && rows) {
        // 歩いて行ける病院には経路の注記が出ないので、それ以外の先頭を開く
        await page.locator("#list .row-b").filter({ hasNotText: "歩いて行ける" }).first().click();
        await page.locator("[data-hinfo]").click();   // 時刻の注記は「病院の情報」の乗り方の手順にある
        await page.waitForTimeout(1500);
        const det = (await page.locator("#hinfo").textContent().catch(() => "")) || "";
        await page.keyboard.press("Escape");
        if (!det.includes("事業者の Web の時刻表と 10 区間を照らし")) probs.push(`${got[i]}：開いた病院の時刻の注記が照らした市の文でない（「${det.slice(0, 60)}…」）`);
      }
    }
  }
  if (probs.length) fails++;
  console.log(`${probs.length ? "落ち" : "ok  "} ${c.name}${probs.length ? "　" + probs.join("／") : ""}`);
  await page.close();
}
await browser.close();
server.kill();
console.log(`console のエラー ${errors.length}`, errors.slice(0, 3));
console.log(fails || errors.length ? `落ちた ${fails} 件` : `${CASES.length} 件とも通った`);
process.exit(fails || errors.length ? 1 : 0);
