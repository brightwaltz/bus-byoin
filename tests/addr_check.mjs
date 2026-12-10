// 手元の住所データ（site/addr.js・site/data/addr/）で、ABR の全部の住居・地番・町字を引き直して、同じ点に戻るか（11/20）。
// 使い方: node tests/addr_check.mjs   （scripts/addr_export.py の後）
import { readFileSync, existsSync } from "node:fs";
import { prepTowns, addrFind } from "../site/addr.js";
import { distM } from "../site/calc.js";

const root = new URL("..", import.meta.url).pathname;
const towns = prepTowns(JSON.parse(readFileSync(root + "site/data/addr/towns.json", "utf8")));
const cache = new Map();
const load = async (id) => {
  if (!cache.has(id)) { const f = `${root}site/data/addr/t/${id}.json`; cache.set(id, existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null); }
  return cache.get(id);
};
const out = [];
let fail = 0;
const say = (ok, m) => { out.push(m); if (!ok) fail++; };

// 0. 同じ名前の町字
const names = new Map();
for (const t of towns) names.set(t.name, (names.get(t.name) || 0) + 1);
const dup = [...names].filter(([, n]) => n > 1);
out.push(`0. 町字 ${towns.length}・同じ名前のもの ${dup.length}${dup.length ? " " + JSON.stringify(dup.slice(0, 5)) : ""}`);

// 1. 町字の名前（漢字・かな）→ その町字の点
let n1 = 0, bad1 = 0, kanaBad = 0, nk = 0;
const ex1 = [];
for (const t of towns) {
  if (t.lat === null) continue;
  n1++;
  const r = await addrFind(towns, `高知市${t.name}`, load);
  if (!r.length || r[0].lat !== t.lat || r[0].lon !== t.lon || r[0].level !== "exact") { bad1++; if (ex1.length < 3) ex1.push([t.name, r[0]]); }
  if (!t.chome && names.get(t.name) === 1) {
    nk++;
    const rk = await addrFind(towns, t.baseKana, load);
    if (!rk.length || rk[0].lat !== t.lat) kanaBad++;
  }
}
say(bad1 === 0 && kanaBad === 0, `1. 町字の名前：点のある ${n1} 中 引き直して違う ${bad1}・かなで引いて違う ${kanaBad}（丁目の無い ${nk} 町字）` + (ex1.length ? ` 例 ${JSON.stringify(ex1)}` : ""));

// 2. 住居表示の住居（街区・住居番号・枝）、3. 地番
let n2 = 0, bad2 = 0, n3 = 0, bad3 = 0;
const ex2 = [], ex3 = [];
for (const t of towns) {
  const d = await load(t.id);
  if (!d) continue;
  for (const [blk, rs] of Object.entries(d.r || {})) {
    for (const [k, pt] of Object.entries(rs)) {
      n2++;
      const [a, b] = k.split("-");
      const q = `高知市${t.name}${blk}番${a}号` + (b ? `-${b}` : "");
      const r = await addrFind(towns, q, load);
      if (!r.length || r[0].level !== "exact" || r[0].lat !== pt[0] || r[0].lon !== pt[1]) { bad2++; if (ex2.length < 3) ex2.push([q, r[0]]); }
    }
  }
  for (const [k, pt] of Object.entries(d.p || {})) {
    n3++;
    const parts = k.split("-");
    const q = `高知市${t.name}${parts[0]}番地${parts.slice(1).join("-")}`;
    const r = await addrFind(towns, q, load);
    if (!r.length || r[0].lat !== pt[0] || r[0].lon !== pt[1]) { bad3++; if (ex3.length < 5) ex3.push([q, r[0]]); }
  }
}
say(bad2 === 0, `2. 住居表示の住居：${n2} 件中 引き直して違う点 ${bad2}` + (ex2.length ? ` 例 ${JSON.stringify(ex2)}` : ""));
out.push(`3. 地番：${n3} 件中 引き直して違う点 ${bad3}` + (ex3.length ? ` 例 ${JSON.stringify(ex3)}` : ""));

// 4. 病院 68 の住所（ナビイ）：どの段まで引けるか、ナビイの点との距離（ナビイの点は地理院の検索と同じ出どころらしく、正解ではない）
const hosp = JSON.parse(readFileSync(root + "data/work/20261209/hospitals.json", "utf8")).filter((h) => h.city === "高知市");
const lv = {}, far = [];
for (const h of hosp) {
  const r = await addrFind(towns, h.address, load);
  const l = r.length ? r[0].level : "なし";
  lv[l] = (lv[l] || 0) + 1;
  if (r.length && l !== "town") { const m = distM(h.lat, h.lon, r[0].lat, r[0].lon); if (m > 100) far.push([h.name, h.address, r[0].label, Math.round(m)]); }
}
out.push(`4. 高知市の病院 ${hosp.length} の住所：段 ${JSON.stringify(lv)}・番地まで引けてナビイの点から 100m 超 ${far.length}${far.length ? " " + JSON.stringify(far.slice(0, 5)) : ""}`);

console.log(out.join("\n"));
process.exit(fail ? 1 : 0);
