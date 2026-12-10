// 試し A（11/23）：時刻表（site/data/tt.json）だけから出した一日の値（site/day.js）が、表の合成（site/calc.js の compose）と同じか。
// 使い方: node tests/js_day_check.mjs [日 YYYYMMDD] [家の数（既定 150）] [--stops]   （js_check.mjs と同じ data/work/<日>/home_samples.json の家）
//   A1：（家, 病院）の組ごとに a・d・go（受付の終わりごと）・a1・d1・go1・歩いて行ける を比べる。合格は食い違い 0
//   --stops（補足、約 1 分）：家の側の標柱 1 つずつを家の標柱（歩く 0 秒）にして、base の標柱ごとの値（hospitals[].a[j] など）と比べる。
//     家 150 では、家の標柱が病院の近くの停留所でもあるときの go・go1 の流し直しを外しても値が変わらない（11/23 に確かめた）ので、その決まりはここで見る
//   A2：家 1 軒（67 院・月〜金の枠の終わり全部）の計算時間の中央値・最大
//   A3：day.js には表の値（hospitals[].a・d・go・a1・d1・go1）を消した base を渡す。data/h/*.json は読まない
import { readFileSync } from "node:fs";
import { compose } from "../site/calc.js";
import { prepTT } from "../site/now.js";
import { composeTT, dayValues } from "../site/day.js";

const args = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const perStop = process.argv.includes("--stops");
const ymd = args[0] || "20261209";
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const samples = JSON.parse(readFileSync(`${root}data/work/${ymd}/home_samples.json`, "utf8")).slice(0, Number(args[1] || 150));
const t0 = performance.now();
const T = prepTT(JSON.parse(readFileSync(root + "site/data/tt.json", "utf8")));
const prepMs = performance.now() - t0;
// 表の値を消した base（day.js がこれを読んでいたら値が出ない）
const TABLE = ["a", "d", "go", "a1", "d1", "go1"];
const bare = { ...base, hospitals: base.hospitals.map((h) => Object.fromEntries(Object.entries(h).filter(([k]) => !TABLE.includes(k)))) };

const FIELDS = ["a", "d", "go", "a1", "d1", "go1", "walkable"];
const eqGo = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort());
const same = (f, x, y) => (f === "go" || f === "go1" ? eqGo(x[f], y[f]) : x[f] === y[f]);
const bad = Object.fromEntries(FIELDS.map((f) => [f, 0])), badPy = Object.fromEntries(FIELDS.map((f) => [f, 0]));
let pairs = 0, pairBad = 0, stopBad = 0, goCells = 0, goCellBad = 0, go1Cells = 0, go1CellBad = 0;
const ex = [];
const ms = [], passes = [];
for (const s of samples) {
  const c = compose(base, s.lat, s.lon);
  const t1 = performance.now();
  const r = composeTT(T, bare, s.lat, s.lon);
  ms.push([performance.now() - t1, r.stops.length]);
  passes.push(r.passes);
  if (JSON.stringify(r.stops) !== JSON.stringify(c.stops)) stopBad++;
  c.hospitals.forEach((p, i) => {
    const q = r.hospitals[i];
    pairs++;
    let any = false;
    for (const f of FIELDS) {
      if (!same(f, q, p)) { bad[f]++; any = true; }
      if (!same(f, q, s.hospitals[i])) badPy[f]++;
    }
    for (const [g, G] of [["go", 0], ["go1", 1]]) {
      for (const end of new Set([...Object.keys(p[g]), ...Object.keys(q[g])])) {
        if (G) { go1Cells++; if (p[g][end] !== q[g][end]) go1CellBad++; } else { goCells++; if (p[g][end] !== q[g][end]) goCellBad++; }
      }
    }
    if (any) {
      pairBad++;
      if (ex.length < 5) {
        const diff = Object.fromEntries(FIELDS.filter((f) => !same(f, q, p)).map((f) => [f, { 表: p[f], 時刻表: q[f] }]));
        ex.push({ 家: [s.lat, s.lon], 病院: base.hospitals[i].name, 標柱: r.stops.length, ...diff });
      }
    }
  });
}
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * (b.length - 1) + 0.5))]; };
const med = (a) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const times = ms.map((x) => x[0]);
const worst = ms.reduce((x, y) => (y[0] > x[0] ? y : x));
console.log(`A1 家 ${samples.length} × 病院 ${base.hospitals.length}：500m 以内の標柱の食い違い ${stopBad}`);
for (const f of FIELDS) console.log(`  ${f}：${pairs} 組中 食い違い ${bad[f]}（Python の home_samples と比べて ${badPy[f]}）`);
console.log(`  go の枠（受付の終わり）：${goCells} 枠中 食い違い ${goCellBad}・go1：${go1Cells} 枠中 食い違い ${go1CellBad}`);
console.log(`  どれかが食い違う組：${pairs} 組中 ${pairBad}`);
for (const e of ex) console.log("  例 " + JSON.stringify(e));
console.log(`A2 node ${process.version}（${process.arch}）：時刻表の準備（prepTT）${prepMs.toFixed(0)} ms（一度だけ）。家 1 軒 ${samples.length} 軒：` +
  `中央値 ${med(times).toFixed(0)} ms・90% ${q(times, 0.9).toFixed(0)} ms・最大 ${worst[0].toFixed(0)} ms（標柱 ${worst[1]}）・最初の 1 軒 ${times[0].toFixed(0)} ms`);
const pk = (k) => passes.map((p) => p[k]);
console.log(`  流した CSA（家 1 軒あたり 中央値／最大）：前向き ${med(pk("fwd"))}／${Math.max(...pk("fwd"))}・前向きの流し直し ${med(pk("fwdRedo"))}／${Math.max(...pk("fwdRedo"))}・` +
  `逆向き（流し直しを含む）${med(pk("rev"))}／${Math.max(...pk("rev"))}・うち流し直し ${med(pk("revRedo"))}／${Math.max(...pk("revRedo"))}`);
let stopsBad = 0;
if (perStop) {
  const PER = ["a", "d", "go", "a1", "d1", "go1"];
  const b = Object.fromEntries(PER.map((f) => [f, 0]));
  let n = 0, cells = 0;
  const exS = [];
  const t2 = performance.now();
  base.home_stops.forEach((s, j) => {
    const [, lat, lon] = base.stops[s];
    const r = dayValues(T, bare, [[j, s, 0]], lat, lon);
    base.hospitals.forEach((h, i) => {
      n++;
      const v = r.hospitals[i];
      for (const f of ["a", "d", "a1", "d1"]) if (v[f] !== h[f][j]) { b[f]++; if (exS.length < 5) exS.push([base.stop_ids[s], h.name, f, h[f][j], v[f]]); }
      for (const f of ["go", "go1"]) {
        for (const e of new Set([...Object.keys(h[f]), ...Object.keys(v[f])])) {
          cells++;
          const want = h[f][e] ? h[f][e][j] : undefined;
          if (want !== v[f][e]) { b[f]++; if (exS.length < 5) exS.push([base.stop_ids[s], h.name, f, e, want, v[f][e]]); }
        }
      }
    });
  });
  stopsBad = PER.reduce((x, f) => x + b[f], 0);
  console.log(`補足（--stops）標柱 ${base.home_stops.length} × 病院 ${base.hospitals.length}：${n} 組中 食い違い ` + ["a", "d", "a1", "d1"].map((f) => `${f} ${b[f]}`).join("・") +
    `／go・go1 は枠 ${cells / 2} ずつ中 go ${b.go}・go1 ${b.go1}（${((performance.now() - t2) / 1000).toFixed(0)} 秒）`);
  for (const e of exS) console.log("  例 " + JSON.stringify(e));
}
process.exit(stopBad || pairBad || stopsBad ? 1 : 0);
