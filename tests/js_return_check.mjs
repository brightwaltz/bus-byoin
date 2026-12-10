// 通院の例（site/now.js の earliestReturn・exampleVisit、11/22 深夜）が、判定と表の値に合うか。
// 使い方: node tests/js_return_check.mjs [日 YYYYMMDD] [家の数（既定 150）]   （home_samples.json の家 × 病院）
//   1. 帰りの境：d（帰りの最終）に病院を出ると帰る便があり、d＋1 秒だと無い（乗り換えなしは d1 で同じ）。Python の csa.latest との突き合わせ
//   3〜5（11/23）：行きを最も少ない乗る回数に限ること・latestLeaveK と Python の latest_rounds の表・家を出る時刻を決めたときの帰り
//   2. 一日で見るとき、◎・乗・○ の病院の例：行きは目標（受付の始まりか最も早く着く時刻の遅い方）までに着き、家を出るのは go（受付の終わりに
//      間に合う最も遅い時刻）以前。帰りは X 以後に病院を出て、d（◎ は d1）以前。道のりは時刻の順で、行きは病院の近くの停留所で降り、
//      帰りは病院の近くの停留所で乗って家の標柱で降りる
import { readFileSync } from "node:fs";
import { compose, homeStops, hospitalVerdict, hospitalVerdictAt, bestByRides, hm } from "../site/calc.js";
import { prepTT, earliestReturn, exampleVisit, latestLeaveK, nowArrivals, NO_TRANSFER } from "../site/now.js";

const ymd = process.argv[2] || "20261209";
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const T = prepTT(JSON.parse(readFileSync(root + "site/data/tt.json", "utf8")));
const asm = base.assumptions;
const homes = JSON.parse(readFileSync(`${root}data/work/${ymd}/home_samples.json`, "utf8")).slice(0, Number(process.argv[3] || 150));
const DAYS = ["月", "火", "水", "木", "金"];
const det = new Map(base.hospitals.map((h) => [h.id, JSON.parse(readFileSync(`${root}site/data/h/${h.id}.json`, "utf8"))]));
let fail = 0;
const out = [];
const say = (ok, msg) => { out.push(msg); if (!ok) fail++; };

// 道のりの決まり：時刻の順・乗り換えの余裕・始めと終わりの停留所
function legsOk(legs, firstOk, lastOk, slack) {
  const rides = legs.filter((l) => l.length === 5);
  if (!rides.length || legs[0].length !== 5 || legs[legs.length - 1].length !== 5) return false;
  if (!firstOk(legs[0][0]) || !lastOk(legs[legs.length - 1][1])) return false;
  let clock = null, here = legs[0][0];
  for (const l of legs) {
    if (l[0] !== here) return false;
    if (l.length === 5) {
      if (clock !== null && l[2] < clock + (slack >= NO_TRANSFER ? Infinity : slack)) return false;
      if (l[3] < l[2]) return false;
      clock = l[3]; here = l[1];
    } else { clock += l[2]; here = l[1]; }
  }
  return true;
}

const t0 = performance.now();
let nLate = 0, badLate = 0, earlyLeft = 0;
let nB = 0, badB = 0, nV = 0, badGo = 0, badBack = 0, noBack = 0, badLegs = 0, tight = 0, nK = 0, overK = 0, fallback = 0;
const exB = [], exV = [];
for (const home of homes) {
  const hs = homeStops(base, home.lat, home.lon);
  const c = compose(base, home.lat, home.lon);
  const homeSet = new Set(hs.map(([, s]) => s));
  base.hospitals.forEach((h, k) => {
    const r = c.hospitals[k];
    if (r.walkable || r.no_stop) return;
    // 1. 帰りの境
    for (const [d, slack] of [[r.d, T.slack], [r.d1, NO_TRANSFER]]) {
      if (d === null) continue;
      nB++;
      const at = earliestReturn(T, h, hs, d, slack, asm.end_of_day_s);
      const after = earliestReturn(T, h, hs, d + 1, slack, asm.end_of_day_s);
      if (!at || after || at.t !== d) {
        badB++;
        if (exB.length < 3) exB.push([home.lat, home.lon, h.name, slack === NO_TRANSFER ? "1回" : "上限なし", d, at && at.t, after && after.t]);
      }
    }
    // 2. 一日で見るときの例
    const nearSet = new Set(h.near.map(([x]) => x));
    const seen = new Set();   // 曜日が違っても枠と判定が同じなら同じ例になるので、1 回だけ見る
    for (const day of DAYS) {
      const j = hospitalVerdict(asm, h, r, day, null);
      if (!["乗り換えなしで往復", "乗り換えれば往復", "滞在が短ければ"].includes(j.kind)) continue;
      const w = j.best.w;
      const key = `${w[0]}|${w[1]}|${j.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      nV++;
      const one = j.kind === "乗り換えなしで往復";
      const a = one ? r.a1 : r.a, d = one ? r.d1 : r.d, goEnd = (one ? r.go1 : r.go)[w[1]];
      const goOpts = bestByRides(det.get(h.id).go[w[1]] || {}, hs, asm.max_rides, true);
      const kMin = goOpts.length ? goOpts[0].rides : null;
      const ex = exampleVisit(T, asm, h, hs, j.kind, w, a, null, one, kMin);
      if (!one && kMin !== null) { nK++; if (ex.k === null) fallback++; else if (ex.go.rides > kMin) overK++; }
      const slack = one ? NO_TRANSFER : T.slack;
      const g = ex.go;
      if (!g || g.arrive > ex.target || g.leave > goEnd || ex.target > hm(w[1])) {
        badGo++;
        if (exV.length < 3) exV.push(["行き", home.lat, home.lon, h.name, day, w, ex.target, g && g.arrive, g && g.leave, goEnd]);
      }
      if (hm(w[1]) - a < 10 * 60) tight++;
      // 受付の始まりの 60 分以上前に着くので替えた例（11/23）：始まりより後、締めの 10 分前までに着く
      if (ex.late) { nLate++; if (!(g && g.arrive > hm(w[0]) && g.arrive <= hm(w[1]) - 600)) { badLate++; if (exV.length < 3) exV.push(["遅らせた行き", home.lat, home.lon, h.name, day, w, g && g.arrive]); } }
      else if (g && hm(w[0]) - g.arrive >= 3600) earlyLeft++;
      if (!ex.back) { noBack++; if (exV.length < 3) exV.push(["帰りなし", home.lat, home.lon, h.name, day, w, ex.X, d]); continue; }
      if (ex.back.t < ex.X || ex.back.t > d) {
        badBack++;
        if (exV.length < 3) exV.push(["帰り", home.lat, home.lon, h.name, day, w, ex.X, ex.back.t, d]);
      }
      const okGo = g && legsOk(g.legs, (s) => homeSet.has(s), (s) => nearSet.has(s), slack);
      const okBack = legsOk(ex.back.legs, (s) => nearSet.has(s), (s) => homeSet.has(s), slack);
      if (!okGo || !okBack) { badLegs++; if (exV.length < 3) exV.push(["道のり", home.lat, home.lon, h.name, day, okGo, okBack]); }
    }
  });
}
say(badB === 0, `1. 帰りの境（d に出ると便があり d＋1 秒だと無い、乗り換えなしは d1）：${nB} 組中 食い違い ${badB}` + (exB.length ? ` 例 ${JSON.stringify(exB)}` : ""));
say(badGo === 0 && badBack === 0 && noBack === 0 && badLegs === 0,
  `2. 通院の例（家 ${homes.length} × 病院 × 月〜金の枠と判定の組、◎・乗・○）：${nV} 組中 行きの決まりに反する ${badGo}・帰りが無い ${noBack}・帰りの時刻が X〜d の外 ${badBack}・道のりの決まりに反する ${badLegs}` +
  (exV.length ? ` 例 ${JSON.stringify(exV)}` : ""));
say(overK === 0, `3. 乗り換えありの例のうち、行きを最も少ない乗る回数に限ったもの：${nK} 組中 ${nK - fallback}（回数を超えた 0 のはず：${overK}）・限ると帰れないので回数を限らない決まりに戻した ${fallback}`);
say(badLate === 0, `2b. 受付の始まりの 60 分以上前に着くので遅らせた例：${nV} 組中 ${nLate}（決まりに反する ${badLate}）・遅らせられずに 60 分以上前に着くまま ${earlyLeft}`);
out.push(`（参考）最も早い便でも受付の締めの 10 分前より後に着く組：${nV} 組中 ${tight}`);

// 4. 乗る回数を限った latestLeaveK が、Python の latest_rounds の表（data/h の go[受付の終わり]）と合うか（家 30 か所）
{
  let n = 0, bad = 0;
  const ex = [];
  for (const home of homes.slice(0, 30)) {
    const hs = homeStops(base, home.lat, home.lon);
    base.hospitals.forEach((h) => {
      const D = det.get(h.id);
      for (const [end, per] of Object.entries(D.go)) {
        for (let k = 1; k <= asm.max_rides; k++) {
          let py = null;
          for (const [, i, w] of hs) {
            const opts = per[String(i)];
            if (!opts) continue;
            let o = null;
            for (const x of opts) if (x[0] <= k) o = x;
            if (o && (py === null || o[1] - w > py)) py = o[1] - w;
          }
          const js = latestLeaveK(T, h, hs, 0, hm(end), T.slack, k);
          n++;
          if ((js ? js.leave : null) !== py || (js && js.rides > k)) { bad++; if (ex.length < 3) ex.push([home.lat, home.lon, h.name, end, k, py, js && js.leave, js && js.rides]); }
        }
      }
    });
  }
  say(bad === 0, `4. 乗る回数 k 回までの家を出る最も遅い時刻（latestLeaveK）と Python の表（go[受付の終わり]）：家 ${Math.min(30, homes.length)} の ${n} 組中 食い違い ${bad}` + (ex.length ? ` 例 ${JSON.stringify(ex)}` : ""));
}

// 5. 家を出る時刻を決めたとき（now_samples.json の先頭 200 の（家, 時刻））：◎・乗・○ の帰りの例があり、X 以後・d 以前に病院を出る
{
  const samples = JSON.parse(readFileSync(`${root}data/work/${ymd}/now_samples.json`, "utf8")).slice(0, 200);
  let n = 0, none = 0, bad = 0;
  const ex = [];
  for (const sm of samples) {
    const hs = homeStops(base, sm.lat, sm.lon);
    const c = compose(base, sm.lat, sm.lon);
    const na = nowArrivals(T, base, hs, sm.t);
    base.hospitals.forEach((h, k) => {
      const r = { ...c.hospitals[k], a: na.a[k], a1: na.a1[k] };
      if (r.walkable || r.no_stop) return;
      const j = hospitalVerdictAt(asm, h, r, "水", null, sm.t);
      if (!["乗り換えなしで往復", "乗り換えれば往復", "滞在が短ければ"].includes(j.kind)) return;
      n++;
      const one = j.kind === "乗り換えなしで往復";
      const e = exampleVisit(T, asm, h, hs, j.kind, j.best.w, one ? r.a1 : r.a, sm.t, one);
      const d = one ? r.d1 : r.d;
      if (!e.back) { none++; if (ex.length < 3) ex.push([sm.lat, sm.lon, sm.t, h.name, "帰りなし"]); }
      else if (e.back.t < e.X || e.back.t > d) { bad++; if (ex.length < 3) ex.push([sm.lat, sm.lon, sm.t, h.name, e.X, e.back.t, d]); }
    });
  }
  say(none === 0 && bad === 0, `5. 家を出る時刻を決めたとき（水曜、${samples.length} の（家, 時刻））：◎・乗・○ ${n} 組中 帰りの例が無い ${none}・X〜d の外 ${bad}` + (ex.length ? ` 例 ${JSON.stringify(ex)}` : ""));
}
out.push(`かかった時間 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`);
console.log(out.join("\n"));
console.log(fail === 0 ? "通った" : `通らない ${fail}`);
process.exit(fail === 0 ? 0 : 1);
