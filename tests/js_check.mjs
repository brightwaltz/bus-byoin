// ブラウザの合成（site/calc.js）が Python の合成（scripts/home_compose.py）と同じ答えを出すか。
// 使い方: node tests/js_check.mjs [日 YYYYMMDD]   （home_check.py の後。data/work/<日>/home_samples.json を読む）
import { readFileSync } from "node:fs";
import { compose, verdict, verdict5, bestByRides } from "../site/calc.js";

const ymd = process.argv[2] || "20261209";
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const samples = JSON.parse(readFileSync(`${root}data/work/${ymd}/home_samples.json`, "utf8"));
let cells = 0, bad = 0, stopBad = 0, vCells = 0, vBad = 0, v5Bad = 0;
const eqGo = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort());
const ex = [];
for (const s of samples) {
  const c = compose(base, s.lat, s.lon);
  if (JSON.stringify(c.stops) !== JSON.stringify(s.stops)) stopBad++;
  c.hospitals.forEach((r, i) => {
    const p = s.hospitals[i];
    cells++;
    const same = r.a === p.a && r.d === p.d && r.walkable === p.walkable && eqGo(r.go, p.go) &&
      r.a1 === p.a1 && r.d1 === p.d1 && eqGo(r.go1, p.go1);
    if (!same) { bad++; if (ex.length < 5) ex.push({ home: [s.lat, s.lon], h: base.hospitals[i].name, js: r, py: p }); }
    for (const day of base.weekdays) {
      base.hospitals[i].windows[day].forEach((w, k) => {
        vCells++;
        if (verdict(base.assumptions, r, w[0], w[1]) !== p.verdicts[day][k]) vBad++;
        if (verdict5(base.assumptions, r, w[0], w[1]) !== p.verdicts5[day][k]) v5Bad++;
      });
    }
  });
}
// 画面の「家を HH:MM に出る」「病院を HH:MM に出る」（乗る回数ごとの案、bestByRides）：最後の案は上限なしの go・d を超えず、
// 案は回数が増えるほど遅い。等しくない組は「乗り換えを 3 回以上すれば遅らせられる」の注記が出る組
const K = base.assumptions.max_rides;
const det = new Map();
const cnt = { goEq: 0, goLess: 0, goNone: 0, backEq: 0, backLess: 0, backNone: 0, bad: 0 };
// 乗り換えなし：base の go1・d1（前向き・NO_TRANSFER）と、道のりの乗る回数 1 回の案（逆向き・latest_rounds）が同じか
const one = { go: 0, goBad: 0, back: 0, backBad: 0 };
const ex1 = [];
for (const s of samples) {
  const c = compose(base, s.lat, s.lon);
  c.hospitals.forEach((r, i) => {
    const h = base.hospitals[i];
    if (r.no_stop) return;
    if (!det.has(h.id)) det.set(h.id, JSON.parse(readFileSync(`${root}site/data/h/${h.id}.json`, "utf8")));
    const d = det.get(h.id);
    for (const [end, g1] of Object.entries(r.go1)) {
      const o1 = bestByRides(d.go[end] || {}, c.stops, 1, true);
      const t1 = o1.length ? o1[0].t : null;
      one.go++;
      // go1 が値を持つ ⇔ a1 が受付の終わりに間に合う（前向き）⇔ 乗る回数 1 回の案がある（逆向き）
      const a1ok = r.a1 !== null && r.a1 <= Number(end.slice(0, 2)) * 3600 + Number(end.slice(3)) * 60;
      if (t1 !== g1 || a1ok !== (g1 !== null) || (o1.length && o1[0].rides !== 1)) {
        one.goBad++;
        if (ex1.length < 5) ex1.push({ h: h.name, end, g1, t1, a1: r.a1 });
      }
    }
    {
      const o1 = bestByRides(d.back || {}, c.stops, 1, false);
      one.back++;
      if ((o1.length ? o1[0].t : null) !== r.d1) {
        one.backBad++;
        if (ex1.length < 5) ex1.push({ h: h.name, back: true, d1: r.d1, t1: o1.length ? o1[0].t : null });
      }
    }
    for (const [end, g] of Object.entries(r.go)) {
      if (g === null) continue;
      const o = bestByRides(d.go[end] || {}, c.stops, K, true);
      if (!o.length) { cnt.goNone++; continue; }
      const t = o[o.length - 1].t;
      if (t > g || o.some((x, k) => k && (x.t <= o[k - 1].t || x.rides <= o[k - 1].rides))) cnt.bad++;
      t === g ? cnt.goEq++ : cnt.goLess++;
    }
    if (r.d !== null) {
      const o = bestByRides(d.back || {}, c.stops, K, false);
      if (!o.length) { cnt.backNone++; return; }
      const t = o[o.length - 1].t;
      if (t > r.d || o.some((x, k) => k && (x.t <= o[k - 1].t || x.rides <= o[k - 1].rides))) cnt.bad++;
      t === r.d ? cnt.backEq++ : cnt.backLess++;
    }
  });
}
console.log(`乗る回数ごとの案：行き 最後の案＝go ${cnt.goEq}・go より早い ${cnt.goLess}・案なし ${cnt.goNone}／帰り 最後の案＝d ${cnt.backEq}・d より早い ${cnt.backLess}・案なし ${cnt.backNone}／決まりに反する ${cnt.bad}`);
console.log(`乗り換えなし：行き ${one.go} 枠中 go1 と乗る回数 1 回の案の食い違い ${one.goBad}・帰り ${one.back} 組中 d1 と 1 回の案の食い違い ${one.backBad}`);
console.log(`家 ${samples.length}：500m 以内の標柱の食い違い ${stopBad}・（家, 病院）${cells} 組中 a・d・go・a1・d1・go1・歩いて行けるの食い違い ${bad}・受付の枠の判定 ${vCells} 中 食い違い 4 段 ${vBad}・5 段 ${v5Bad}`);
for (const e of ex) console.log(JSON.stringify(e));
for (const e of ex1) console.log(JSON.stringify(e));
process.exit(stopBad || bad || vBad || v5Bad || cnt.bad || one.goBad || one.backBad ? 1 : 0);
