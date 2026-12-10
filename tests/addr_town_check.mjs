// 試し B（11/23）：高知市のほかの市の住所を町名・丁目まで引く site/addr_town.js が、町字の一覧（scripts/city_towns.py の
// site/data/<市>/towns.json）の全部の町字を、その町字の代表点に戻すか。使い方: node tests/addr_town_check.mjs [市（既定 kumamoto）]
import { readFileSync } from "node:fs";
import { prepCityTowns, townFind } from "../site/addr_town.js";

const city = process.argv[2] || "kumamoto";
const root = new URL("..", import.meta.url).pathname;
const D = prepCityTowns(JSON.parse(readFileSync(`${root}site/data/${city}/towns.json`, "utf8")));
let fail = 0;
const out = [];
const say = (ok, m) => { out.push(m); if (!ok) fail++; };
const back = (q, t) => townFind(D, q).some((f) => f.lat === t.lat && f.lon === t.lon && f.pt === "town");
let n = 0, bad1 = 0, bad2 = 0;
const ex = [];
for (const t of D.towns) {
  n++;
  if (!back(`${D.pref}${D.city}${t.ward}${t.name}`, t)) { bad1++; if (ex.length < 3) ex.push(t.name); }
  // 区を書かない入力（「水前寺6丁目」）でも候補に入る（同じ名前が別の区にあれば両方）
  if (!back(t.name, t)) { bad2++; if (ex.length < 3) ex.push(t.name); }
}
say(bad1 === 0 && bad2 === 0, `${D.city}の町字 ${n}：県・市・区から書いて戻らない ${bad1}・町名からだけで戻らない ${bad2}${ex.length ? " 例 " + ex.join("・") : ""}`);
const one = (q) => townFind(D, q).map((f) => f.label);
for (const [q, want] of [["水前寺6丁目", "熊本市中央区水前寺6丁目"], ["熊本市中央区水前寺六丁目", "熊本市中央区水前寺6丁目"], ["水前寺6-1-1", "熊本市中央区水前寺6丁目"], ["すいぜんじ", "熊本市中央区水前寺1丁目"]]) {
  const got = one(q);
  say(got[0] === want, `「${q}」→ ${JSON.stringify(got.slice(0, 2))}`);
}
say(one("熊本駅前").length === 0, `町名でない「熊本駅前」→ ${JSON.stringify(one("熊本駅前"))}（バス停の名前は画面の localFind が引く）`);
console.log(out.join("\n"));
console.log(fail === 0 ? "通った" : `通らない ${fail}`);
process.exit(fail === 0 ? 0 : 1);
