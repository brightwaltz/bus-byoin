// 一覧の「片道 最短」（site/burden.js）が、地区ごとの表示（scripts/area_tables.py）と同じ数え方か。
// 使い方: node tests/js_burden_check.mjs [日 YYYYMMDD]   （area_tables.py の後。site/data/burden.json・area.json と
//          data/work/<日>/burden_samples.json（home_samples.json の家ごとの Python の値）を読む）
// (a) area.json の地区の真ん中（メッシュの番号から area_tables.code_ij・mesh_center と同じ式で出す）ごとに c30・c45・c60 を数え直す
// (b) 無作為の家ごとに、病院ごとの最短所要が Python（area_tables.evaluate、組み直す前の表）と同じか
import { readFileSync } from "node:fs";
import { compose } from "../site/calc.js";
import { prepBurden, burdenTimes, burdenCount } from "../site/burden.js";

const ymd = process.argv[2] || "20261209";
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const area = JSON.parse(readFileSync(root + "site/data/area.json", "utf8"));
const bd = prepBurden(JSON.parse(readFileSync(root + "site/data/burden.json", "utf8")));
const samples = JSON.parse(readFileSync(`${root}data/work/${ymd}/burden_samples.json`, "utf8"));

function codeCenter(code) {
  const n = (a, b) => Number(code.slice(a, b));
  const [a, b, c, d, e, f, h, q] = [n(0, 2), n(2, 4), n(4, 5), n(5, 6), n(6, 7), n(7, 8), n(8, 9), n(9, 10)];
  const i = a * 320 + c * 40 + e * 4 + Math.floor((h - 1) / 2) * 2 + Math.floor((q - 1) / 2);
  const j = b * 320 + d * 40 + f * 4 + ((h - 1) % 2) * 2 + ((q - 1) % 2);
  return [(i + 0.5) / 480, 100 + (j + 0.5) / 320];
}

let fail = false;
// (a)
let cells = 0, cellBad = 0, nostopBad = 0, center = 0;
const exA = [];
for (const c of area.cells) {
  const [lat, lon] = codeCenter(c[0]);
  if (Math.abs(lat - c[1]) > 1e-6 || Math.abs(lon - c[2]) > 1e-6) center++;
  const hs = compose(base, lat, lon).stops;
  if (Number(hs.length === 0) !== c[4]) nostopBad++;
  const t = burdenTimes(bd, base, lat, lon, hs);
  const got = area.thresholds.map((L) => burdenCount(t, L));
  cells++;
  if (got.join() !== c.slice(5, 8).join()) { cellBad++; if (exA.length < 5) exA.push({ code: c[0], js: got, py: c.slice(5, 8) }); }
}
console.log(`(a) 地区 ${cells}：c30・c45・c60 の食い違い ${cellBad}・停留所なしの食い違い ${nostopBad}・真ん中の位置の食い違い ${center}`);
if (exA.length) console.log(JSON.stringify(exA));
if (cellBad || nostopBad || center || cells !== area.cells.length) fail = true;

// (b)
let homes = 0, pairs = 0, bad = 0, reach = 0, walk = 0, none = 0;
const exB = [];
for (const s of samples) {
  const hs = compose(base, s.lat, s.lon).stops;
  const t = burdenTimes(bd, base, s.lat, s.lon, hs);
  homes++;
  if (t.length !== s.dmin.length) { bad++; continue; }
  t.forEach((v, k) => {
    pairs++;
    if (v === null) none++; else if (v === 0) walk++; else reach++;
    if (v !== s.dmin[k]) { bad++; if (exB.length < 5) exB.push({ home: [s.lat, s.lon], h: bd.hospitals[k][0], js: v, py: s.dmin[k] }); }
  });
}
console.log(`(b) 家 ${homes}・家×病院 ${pairs}（着ける ${reach}・歩いて行ける ${walk}・便なしか数えない ${none}）：食い違い ${bad}`);
if (exB.length) console.log(JSON.stringify(exB));
if (bad || homes === 0) fail = true;
console.log(fail ? "NG" : "OK");
process.exit(fail ? 1 : 0);
