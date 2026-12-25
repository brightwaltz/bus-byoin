// 表の道のり（data/h の go・back、家か病院を最も遅く出る形）を、同じ時刻に出たまま早く着く乗り継ぎに替える（site/now.js の soonerGo・soonerBack、12/24）。
// 表は後ろから組むので、乗り換えの後も最も遅い便に乗る形になり、帰りの最終で「約 2 時間待ちます」と出る例があった。
// 使い方: node tests/js_sooner_check.mjs [日 YYYYMMDD] [家の数（既定 150）]
//   1. 帰り：病院を出る時刻と乗る回数は同じ・家に着く時刻は遅くならない・道のりの決まり（時刻の順、乗り換えの余裕、始めと終わりの停留所）に合う
//   2. 行き：家を出る時刻・乗る停留所・乗る回数は同じ・病院に着く時刻は遅くならない（受付の終わりも超えない）・道のりの決まりに合う
//   3. 回数を限らない earliestReturn より早くは着かない（前向きの計算どうしの突き合わせ）
//   4. 見本の家（長浜）から高知医療センター：18:32 に出る帰りの最終は、19:24 に家に着く（2026-12-09 の水曜の時刻表）
import { readFileSync } from "node:fs";
import { homeStops, bestByRides, hm, fmt } from "../site/calc.js";
import { prepTT, earliestReturn, soonerGo, soonerBack } from "../site/now.js";

const ymd = process.argv[2] || "20261209";
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const T = prepTT(JSON.parse(readFileSync(root + "site/data/tt.json", "utf8")));
const asm = base.assumptions;
const homes = JSON.parse(readFileSync(`${root}data/work/${ymd}/home_samples.json`, "utf8")).slice(0, Number(process.argv[3] || 150));
homes.push({ lat: 33.502108, lon: 133.545079, nagahama: true });
const det = new Map(base.hospitals.map((h) => [h.id, JSON.parse(readFileSync(`${root}site/data/h/${h.id}.json`, "utf8"))]));
let fail = 0;
const say = (ok, msg) => { console.log(`${ok ? "○" : "×"} ${msg}`); if (!ok) fail++; };

// 道のりの決まり（js_return_check.mjs と同じ見方）：t に立って first の停留所まで歩き、乗り換えの余裕 slack を空けて、時刻の順に乗る
function legsOk(legs, ready, lastOk) {
  if (!legs.length || legs[0].length !== 5 || legs[legs.length - 1].length !== 5 || !lastOk(legs[legs.length - 1][1])) return false;
  let clock = ready, here = legs[0][0], first = true;
  for (const l of legs) {
    if (l[0] !== here) return false;
    if (l.length === 5) {
      if (l[2] < clock + (first ? 0 : T.slack) || l[3] < l[2]) return false;
      clock = l[3]; here = l[1]; first = false;
    } else { clock += l[2]; here = l[1]; }
  }
  return true;
}
const rides = (legs) => legs.filter((l) => l.length === 5).length;
const res = { back: { n: 0, bad: 0, cut: 0, cut30: 0, most: 0, worse: 0 }, go: { n: 0, bad: 0, cut: 0, cut30: 0, most: 0 } };
const ex = [];
for (const home of homes) {
  const hs = homeStops(base, home.lat, home.lon), walkHome = new Map(hs.map(([, s, w]) => [s, w]));
  for (const h of base.hospitals) {
    const near = new Map(h.near), D = det.get(h.id);
    const note = (k, o, was, now, ok, s) => {
      const c = res[k];
      c.n++;
      if (!ok) { c.bad++; if (ex.length < 5) ex.push([k, home.lat, home.lon, h.name, fmt(o.t), fmt(was), s && fmt(now)]); return; }
      if (now < was) { c.cut++; c.most = Math.max(c.most, was - now); if (was - now >= 1800) c.cut30++; }
    };
    for (const o of bestByRides(D.back || {}, hs, asm.max_rides, false)) {
      const last = o.legs[o.legs.length - 1], was = last[3] + walkHome.get(o.stop);
      const s = soonerBack(T, h, hs, o, T.slack, asm.end_of_day_s);
      const ok = s && s.t === o.t && s.rides === rides(s.legs) && s.rides === o.rides && s.home <= was && s.home <= asm.end_of_day_s + s.walk &&
        near.has(s.legs[0][0]) && legsOk(s.legs, o.t + near.get(s.legs[0][0]), (x) => x === s.stop && walkHome.has(x)) &&
        s.home === s.legs[s.legs.length - 1][3] + walkHome.get(s.stop) && s.walk === walkHome.get(s.stop) && s.src === "tt";
      note("back", o, was, s && s.home, ok, s);
      if (ok && o.rides === asm.max_rides) {
        const e = earliestReturn(T, h, hs, o.t, T.slack, asm.end_of_day_s);
        if (!e || e.home > s.home) res.back.worse++;
      }
      if (home.nagahama && h.name.endsWith("高知医療センター") && fmt(o.t) === "18:32") res.sample = [was, s && s.home];
    }
    for (const [end, per] of Object.entries(D.go)) {
      for (const o of bestByRides(per, hs, asm.max_rides, true)) {
        const last = o.legs[o.legs.length - 1], was = last[3] + near.get(last[1]);
        const s = soonerGo(T, h, o, T.slack);
        const ok = s && s.t === o.t && s.stop === o.stop && s.walk === o.walk && s.rides === rides(s.legs) && s.rides === o.rides &&
          s.arrive <= was && s.arrive <= hm(end) && s.legs[0][0] === o.stop && legsOk(s.legs, o.t + o.walk, (x) => near.has(x)) &&
          s.arrive === s.legs[s.legs.length - 1][3] + near.get(s.legs[s.legs.length - 1][1]) && s.src === "tt";
        note("go", o, was, s && s.arrive, ok, s);
      }
    }
  }
}
for (const [k, name] of [["back", "1. 帰り"], ["go", "2. 行き"]]) {
  const c = res[k];
  say(c.bad === 0 && c.n > 0, `${name}：${c.n} 組中 決まりに反する ${c.bad}（早く着くようになった ${c.cut}、うち 30 分以上 ${c.cut30}、最大 ${Math.round(c.most / 60)} 分）`);
}
if (ex.length) console.log("  例", JSON.stringify(ex));
say(res.back.worse === 0, `3. 回数を限らない earliestReturn より早く着く帰り：${res.back.worse}（0 のはず）`);
say(res.sample && fmt(res.sample[0]) === "21:23" && fmt(res.sample[1]) === "19:24", `4. 長浜の家へ、高知医療センターを 18:32 に出る帰り：${res.sample ? res.sample.map(fmt).join(" から ") : "見つからない"}（21:23 から 19:24 のはず）`);
process.exit(fail ? 1 : 0);
