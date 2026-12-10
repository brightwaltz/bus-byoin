// 「家を出る時刻」を決めたときの計算（site/now.js・calc.js の hospitalVerdictAt）が、Python の答えと既存の表に合うか（11/20）。
// 使い方: node tests/js_now_check.mjs [日 YYYYMMDD]   （tt_export.py・now_check.py の後）
import { readFileSync } from "node:fs";
import { compose, homeStops, hospitalVerdictAt, hm } from "../site/calc.js";
import { prepTT, nowArrivals, latestLeave, NO_TRANSFER, jstNow, weekdayOf } from "../site/now.js";

const ymd = process.argv[2] || "20261209";
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const tt = JSON.parse(readFileSync(root + "site/data/tt.json", "utf8"));
const T = prepTT(tt);
const asm = base.assumptions;
const samples = JSON.parse(readFileSync(`${root}data/work/${ymd}/now_samples.json`, "utf8"));
const homes = JSON.parse(readFileSync(`${root}data/work/${ymd}/home_samples.json`, "utf8"));
const out = [];
let fail = 0;
const say = (ok, msg) => { out.push(msg); if (!ok) fail++; };

// 0. tt.json の標柱は base.json と同じ並びで始まる
say(base.stops.every((s, i) => JSON.stringify(tt.stops[i]) === JSON.stringify(s)),
  `0. tt.json の先頭 ${base.stops.length} 標柱が base.json と同じ並び：${base.stops.every((s, i) => JSON.stringify(tt.stops[i]) === JSON.stringify(s)) ? "はい" : "いいえ"}`);

// 1. 始発より前（0 時）に出るなら、表の合成（compose の a・a1）と同じ
{
  let n = 0, bad = 0;
  const ex = [];
  for (const h of homes) {
    const hs = homeStops(base, h.lat, h.lon);
    const c = compose(base, h.lat, h.lon);
    const r = nowArrivals(T, base, hs, 0);
    c.hospitals.forEach((x, k) => {
      n++;
      if (x.a !== r.a[k] || x.a1 !== r.a1[k]) { bad++; if (ex.length < 3) ex.push([h.lat, h.lon, base.hospitals[k].name, x.a, r.a[k], x.a1, r.a1[k]]); }
    });
  }
  say(bad === 0, `1. 0 時に出る：（家, 病院）${n} 組中 表の a・a1 との食い違い ${bad}` + (ex.length ? ` 例 ${JSON.stringify(ex)}` : ""));
}

// 2〜5. Python の答え（now_samples.json）と比べる
let nA = 0, badA = 0, nL = 0, badL = 0, badLeg = 0, nV = 0, badV = 0, nI = 0, badI = 0;
let later = 0, later10 = 0, leaveN = 0;
const exA = [], exL = [], exV = [], exI = [];
const t0 = performance.now();
for (const s of samples) {
  const hs = homeStops(base, s.lat, s.lon);
  const c = compose(base, s.lat, s.lon);
  const r = nowArrivals(T, base, hs, s.t);
  // 2. 最も早く着く時刻
  for (let k = 0; k < r.a.length; k++) {
    nA++;
    if (r.a[k] !== s.a[k] || r.a1[k] !== s.a1[k]) { badA++; if (exA.length < 3) exA.push([s.lat, s.lon, s.t, base.hospitals[k].name, s.a[k], r.a[k], s.a1[k], r.a1[k]]); }
  }
  // 3. 家を出る最も遅い時刻（前向きの二分探索 と 逆向きの latest）と、道のりの決まり
  for (const [ks, [pyL, pyL1]] of Object.entries(s.leave)) {
    const k = Number(ks), h = base.hospitals[k];
    for (const [slack, A, py] of [[T.slack, r.a[k], pyL], [NO_TRANSFER, r.a1[k], pyL1]]) {
      nL++;
      const o = latestLeave(T, h, hs, s.t, A, slack);
      const js = o ? o.leave : null;
      if (js !== py) { badL++; if (exL.length < 3) exL.push([s.lat, s.lon, s.t, h.name, slack === NO_TRANSFER ? "1回" : "上限なし", py, js]); }
      if (o) {
        leaveN++;
        if (o.leave > s.t) later++;
        if (o.leave >= s.t + 600) later10++;
        if (!legsOk(o, h, A, slack, s.t)) badLeg++;
      }
    }
  }
  // 4. 判定（曜日ごと、水曜は内科も）
  c.hospitals.forEach((x, k) => {
    const h = base.hospitals[k];
    const rr = { ...x, a: r.a[k], a1: r.a1[k] };
    for (const [key, [kind, per]] of Object.entries(s.verdicts[String(k)])) {
      const [d, dept] = key.split("|");
      nV++;
      const j = hospitalVerdictAt(asm, h, rr, d, dept || null, s.t);
      const jsPer = j.windows.map((w) => w.v);
      if (j.kind !== kind || JSON.stringify(jsPer) !== JSON.stringify(per)) { badV++; if (exV.length < 3) exV.push([h.name, key, kind, j.kind, per, jsPer]); }
    }
    // 5. 既存の表との不変条件：t に出て受付の終わりまでに着ける ⇔ 表の go（家を出る最も遅い時刻）≥ t。go1 と a1 も同じ
    if (x.no_stop) return;
    for (const [go, a] of [[x.go, r.a[k]], [x.go1, r.a1[k]]]) {
      for (const [end, g] of Object.entries(go)) {
        nI++;
        const reach = a !== null && a <= hm(end);
        if (reach !== (g !== null && g >= s.t)) { badI++; if (exI.length < 3) exI.push([s.lat, s.lon, s.t, h.name, end, a, g]); }
      }
    }
  });
}
const ms = performance.now() - t0;
say(badA === 0, `2. 最も早く着く時刻：（家, 時刻, 病院）${nA} 組中 Python（forward）との食い違い ${badA}（a・a1 とも）` + (exA.length ? ` 例 ${JSON.stringify(exA)}` : ""));
say(badL === 0 && badLeg === 0, `3. 家を出る最も遅い時刻：${nL} 組中 Python（逆向きの latest）との食い違い ${badL}・道のりの決まりに反する ${badLeg}` + (exL.length ? ` 例 ${JSON.stringify(exL)}` : ""));
out.push(`   （道のりのある ${leaveN} 組のうち、決めた時刻より遅く出てよいもの ${later}、10 分以上遅く出てよいもの ${later10}）`);
say(badV === 0, `4. 判定：${nV} 組中 Python（hospital_verdict_at）との食い違い ${badV}（病院の判定と枠ごとの判定）` + (exV.length ? ` 例 ${JSON.stringify(exV)}` : ""));
say(badI === 0, `5. 表の go・go1 との不変条件（t に出て受付の終わりまでに着ける ⇔ go ≥ t）：${nI} 組中 破れ ${badI}` + (exI.length ? ` 例 ${JSON.stringify(exI)}` : ""));
out.push(`   （2〜5 の JS の計算 ${(ms / 1000).toFixed(1)} 秒、（家, 時刻）${samples.length} 組）`);

// 6. 日付と時刻（日本の時刻、同じ便の日）
{
  const cases = [
    [new Date("2026-11-20T02:23:00Z"), "20261120", 11 * 3600 + 23 * 60],   // 日本の 11:23
    [new Date("2026-11-20T15:30:00Z"), "20261121", 30 * 60],               // 日本の翌 0:30
    [new Date("2026-11-19T23:59:59Z"), "20261120", 8 * 3600 + 59 * 60 + 59],
  ];
  const okNow = cases.every(([d, y, sec]) => { const j = jstNow(d); return j.ymd === y && j.sec === sec; });
  const okWd = weekdayOf("20261120") === "金" && weekdayOf("20261123") === "月" && weekdayOf("20270101") === "金";
  const okDates = tt.dates.includes("20261120") && !tt.dates.includes("20261121") && !tt.dates.includes("20261123") &&
    tt.dates.includes("20261124") && tt.dates.includes(ymd) && tt.dates.every((x) => !"土日".includes(weekdayOf(x)));
  say(okNow && okWd && okDates, `6. 日本の時刻 ${okNow ? "合う" : "合わない"}・曜日 ${okWd ? "合う" : "合わない"}・同じ便の日（11/20 あり、11/21・11/23 なし、11/24 あり、土日なし）${okDates ? "合う" : "合わない"}`);
}

// 7. 画面で家を選ぶたびの計算の重さ（はりまや橋、標柱の多い所）
{
  const hs = homeStops(base, 33.559394, 133.543262);
  const t1 = performance.now();
  nowArrivals(T, base, hs, 9 * 3600);
  out.push(`7. はりまや橋（500m 以内の標柱 ${hs.length}）で 9:00 に出る計算：${Math.round(performance.now() - t1)} ミリ秒`);
}

console.log(out.join("\n"));
process.exit(fail ? 1 : 0);

// 道のりの決まり：家を leave に出て標柱 stop に歩き、dep の便に乗る。乗るたびに余裕を守り、歩きはつなげない。
// 病院の近くの停留所で直接降りて（最後は乗る区間、11/22）歩くと A に着く。乗り換えなし（NO_TRANSFER）なら乗るのは 1 回
function legsOk(o, h, A, slack, t) {
  if (o.legs.length && o.legs[o.legs.length - 1].length !== 5) return false;
  if (o.leave < t || o.leave !== o.dep - o.walk) return false;
  if (!o.legs.length || o.legs[0].length !== 5 || o.legs[0][0] !== o.stop || o.legs[0][2] !== o.dep) return false;
  let here = o.stop, clock = null, rides = 0;
  for (const l of o.legs) {
    if (l[0] !== here) return false;
    if (l.length === 5) {
      if (clock !== null && l[2] < clock + (slack === NO_TRANSFER ? Infinity : slack)) return false;
      if (l[3] < l[2]) return false;
      clock = l[3]; here = l[1]; rides++;
    } else {
      clock += l[2]; here = l[1];
    }
  }
  const near = new Map(h.near.map(([x, w]) => [x, w]));
  return near.has(here) && here !== o.stop && clock + near.get(here) === A && o.arrive === A &&
    (slack !== NO_TRANSFER || rides === 1);
}
