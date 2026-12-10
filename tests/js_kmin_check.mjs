// 試し B の B4（11/23）：通院の例の「最も少ない乗る回数」（kMin）を、時刻表だけから出す site/now.js の fewestRides が、
// 高知の表（data/h/<ID>.json の go[受付の終わり] を calc.js の bestByRides で合わせた最初の案の乗る回数。app.js が exampleVisit に渡す値）と同じか。
// 使い方: node tests/js_kmin_check.mjs [日 YYYYMMDD] [家の数（既定 150）] [締め切りありで流す家の数（既定 10）]
//   比べる組：家（data/work/<日>/home_samples.json）× 病院 × 表に go がある受付の終わり（月〜金の枠の終わり）。表の値が null（乗る回数 K 回までの案が
//   家の標柱のどれにも無い）の組も比べる。合格は食い違い 0。
//   fewestRides は家ごとに forwardK を使い回す形（runs、画面と同じ）で全組を流し、先頭の家だけ使い回さない形（締め切り E で打ち切る）でも流す。
import { readFileSync } from "node:fs";
import { homeStops, bestByRides, hm } from "../site/calc.js";
import { prepTT, fewestRides } from "../site/now.js";
import { windowEnds } from "../site/day.js";

const ymd = process.argv[2] || "20261209";
const nHomes = Number(process.argv[3] || 150);
const nPlain = Number(process.argv[4] || 10);
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const T = prepTT(JSON.parse(readFileSync(root + "site/data/tt.json", "utf8")));
const K = base.assumptions.max_rides;
const homes = JSON.parse(readFileSync(`${root}data/work/${ymd}/home_samples.json`, "utf8")).slice(0, nHomes);
const det = new Map(base.hospitals.map((h) => [h.id, JSON.parse(readFileSync(`${root}site/data/h/${h.id}.json`, "utf8"))]));

// 表の go の受付の終わりと、day.js の windowEnds（月〜金の枠の終わり）が同じ集合か
let endSetBad = 0;
for (const h of base.hospitals) {
  const a = Object.keys(det.get(h.id).go).sort().join(","), b = windowEnds(h, base.weekdays).join(",");
  if (a !== b) endSetBad++;
}

const t0 = performance.now();
let n = 0, bad = 0, nOpt = 0, badOpt = 0, nPl = 0, badPl = 0;
const byK = new Map();
const ex = [];
homes.forEach((home, hi) => {
  const hs = homeStops(base, home.lat, home.lon);
  const runs = new Map();
  for (const h of base.hospitals) {
    for (const end of Object.keys(det.get(h.id).go)) {
      const opts = bestByRides(det.get(h.id).go[end] || {}, hs, K, true);
      const tab = opts.length ? opts[0].rides : null;
      const js = fewestRides(T, h, hs, hm(end), T.slack, K, runs);
      n++;
      byK.set(tab, (byK.get(tab) || 0) + 1);
      if (tab !== null) nOpt++;
      if (js !== tab) {
        bad++;
        if (tab !== null) badOpt++;
        if (ex.length < 5) ex.push({ 家: [home.lat, home.lon], 病院: h.name, 受付の終わり: end, 表: tab, 時刻表: js });
      }
      if (hi < nPlain) {
        nPl++;
        if (fewestRides(T, h, hs, hm(end), T.slack, K) !== tab) badPl++;
      }
    }
  }
});
const sec = ((performance.now() - t0) / 1000).toFixed(1);
console.log(`表の go の受付の終わりと windowEnds（月〜金）が違う病院：${base.hospitals.length} 院中 ${endSetBad}`);
console.log(`kMin（家 ${homes.length} × 病院 ${base.hospitals.length} × 受付の終わり）：${n} 件中 食い違い ${bad}`);
console.log(`  うち表に go の案がある組（kMin が 1〜${K}）：${nOpt} 件中 食い違い ${badOpt}・表の kMin の内訳 ` +
  [...byK.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([k, c]) => `${k === null ? "なし" : k + " 回"} ${c}`).join("・"));
console.log(`  使い回さない形（締め切り E で打ち切る、先頭の家 ${Math.min(nPlain, homes.length)}）：${nPl} 件中 食い違い ${badPl}`);
for (const e of ex) console.log("  例 " + JSON.stringify(e));
console.log(`かかった時間 ${sec} 秒`);
const ok = bad === 0 && badPl === 0 && endSetBad === 0;
console.log(ok ? "通った" : "通らない");
process.exit(ok ? 0 : 1);
