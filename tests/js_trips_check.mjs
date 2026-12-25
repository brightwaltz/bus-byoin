// 1 日の全便の表（site/trips.js）が、時刻表をそのままたどった答えと同じか。家と病院は無作為に選ぶ（種は決めてあり、毎回同じ組）。
// 使い方: node tests/js_trips_check.mjs [市の束] [倍率]   （市の束：kochi か site/data の下の名前。倍率は組の数に掛ける。既定は kochi と kumamoto）
import { readFileSync } from "node:fs";
import { compose, homeStops, hospitalVerdictAt } from "../site/calc.js";
import { prepTT, forwardK, nowArrivals, latestLeave, earliestReturn, NO_TRANSFER } from "../site/now.js";
import { composeTT } from "../site/day.js";
import { allTrips, dayTables, arriveFrom, kindsByTime } from "../site/trips.js";

const root = new URL("../site/data/", import.meta.url).pathname, scale = Number(process.argv[3] || 1);
let fail = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 出る時刻が遅いほど着く時刻も遅い組だけを、出る時刻の昇順で残す
const front = (p) => { p.sort((a, b) => b[0] - a[0] || a[1] - b[1]); const o = []; for (const q of p) if (!o.length || q[1] < o.at(-1)[1]) o.push(q); return o.reverse(); };

// 0. 手で作った小さな時刻表。停留所 0 は家のすぐ前で病院の近くでもあり、バス（便 0）は 0 を 10:10 に出て 1 を 10:20 に通り、0 に 10:40 に戻る。
// 0 で乗って一周して 0 で降りるのは数えない。家から 15 分歩いて 1 で乗る便（10:05 に家を出る）は数える。
// 便 1 は、1 を 11:00 に出て 2 に 11:10 に着く。0 から乗り、1 で乗り換えると、病院 2 に 11:12 に着く（余裕 2 分）
{
  const at = (h, m) => h * 3600 + m * 60, T = prepTT({ stops: [["家の前", 0, 0], ["隣", 0, 0], ["先", 0, 0]], trips: ["a", "b"], foot: [], slack: 120,
    conns: [[at(10, 10), at(10, 20), 0, 1, 0, 3], [at(10, 20), at(10, 40), 1, 0, 0, 3], [at(11, 0), at(11, 10), 1, 2, 1, 3]].flat() });
  const base = { assumptions: {}, hospitals: [{ near: [[0, 60]] }, { near: [[2, 120]] }] }, hs = [[0, 0, 0], [0, 1, 900]];
  const want = { 1: [[[at(10, 5), at(10, 41)]], [[at(10, 45), at(11, 12)]]], 3: [[[at(10, 5), at(10, 41)]], [[at(10, 45), at(11, 12)]]] };
  const far = { 1: [], 3: [[at(10, 10), at(11, 12)]] };      // 0 からしか乗れない家：乗り換えなしでは病院 2 に着けない
  let bad = 0;
  for (const K of [1, 3, Infinity]) {
    const w = want[K] ?? want[3]; allTrips(T, base, hs, K).forEach((x, i) => { bad += !same(x.go, w[i]); });
    const [own, two] = allTrips(T, base, [[0, 0, 0]], K); bad += !same(own.go, []) + !same(two.go, far[K] ?? far[3]);
  }
  console.log(`小さな時刻表：12 個中 違い ${bad}`); if (bad) fail++;
}

function check(city, n) {
  const dir = city === "kochi" ? "" : city + "/", J = (f) => JSON.parse(readFileSync(root + dir + f, "utf8"));
  const base = J("base.json"), T = prepTT(J("tt.json")), H = base.hospitals;
  let z = 20261224; const rnd = () => (z = (z * 1103515245 + 12345) % 2147483648) / 2147483648, any = (a) => a[Math.floor(rnd() * a.length)];
  const home = () => { for (;;) { const s = any(base.stops), p = [s[1] + (rnd() - 0.5) * 0.006, s[2] + (rnd() - 0.5) * 0.006], hs = homeStops(base, ...p); if (hs.length) return { p, hs }; } };
  // 家と病院の組。半分は病院から 900m ほどまでの家（家の停留所と病院の停留所が重なり、乗った停留所で降りる便を除く決まりが効く）
  const pair = (max) => { for (;;) {
    const h = any(H), hs = !h.near.length ? [] : rnd() < 0.5 ? homeStops(base, h.lat + (rnd() - 0.5) * 0.016, h.lon + (rnd() - 0.5) * 0.016) : home().hs;
    if (hs.length && [...hs.map((x) => x[1]), ...h.near.map((x) => x[0])].reduce((m, s) => m + (T.depsAt.get(s)?.length || 0), 0) <= max) return { hs, h };
  } };
  // 3 組に 1 組は、帰りの終わりを 18 時にして流す（ふだんの 30 時より遅い便は無いので、終わりの決まりを別に確かめる）
  const world = (h, q) => ({ ...base, hospitals: [h], assumptions: { ...base.assumptions, end_of_day_s: q % 3 ? base.assumptions.end_of_day_s ?? 108000 : 64800 } });
  const say = (what, m, bad) => { console.log(`${city} ${what}：${m} 個中 違い ${bad}`); if (bad || !m) fail++; };

  // 1. 乗る回数を 1〜3 回に限った便：停留所の発車を全部、1 つずつ時刻表に流した答えと同じ
  { let m = 0, bad = 0;
    for (let q = 0; q < n.brute; q++) {
      const { hs, h } = pair(900), K = 1 + (Math.floor(q / 3) % 3), one = world(h, q), end = one.assumptions.end_of_day_s, from = hs.map(([, s, w]) => [s, w]);
      const all = (A, B, own, cap) => front(A.flatMap(([s, w]) => (T.depsAt.get(s) || []).map((d) => {
        let a = Infinity;
        for (const { veh } of forwardK(T, s, d, T.slack, K).R) for (const [x, wx] of B) if (!(own && x === s) && veh[x] <= cap) a = Math.min(a, veh[x] + wx);
        return [d - w, a];
      }).filter(([, a]) => a < 1e9)));
      const got = allTrips(T, one, hs, K)[0], go = all(from, h.near, true, 1e9), back = all(h.near, from, false, end);
      m += go.length + back.length; bad += !same(got.go, go) + !same(got.back, back);
    }
    say("1. 1〜3 回までの便", m, bad); }

  // 2. 回数に上限の無い便と、乗り換えなしの便：1 本ずつ次の便を探した答えと同じ
  { let m = 0, bad = 0;
    for (let q = 0; q < n.walk; q++) {
      const { hs, h } = pair(700), one = world(h, q), end = one.assumptions.end_of_day_s;
      for (const [K, slack] of [[Infinity, T.slack], [1, NO_TRANSFER]]) {
        const go = [], back = [], got = allTrips(T, one, hs, K)[0];
        for (let t = 0; ;) { const r = nowArrivals(T, one, hs, t), a = K === 1 ? r.a1[0] : r.a[0]; if (a === null) break; const o = latestLeave(T, h, hs, t, a, slack); go.push([o.leave, a]); t = o.leave + 1; }
        for (let t = 0; ;) { const e = earliestReturn(T, h, hs, t, slack, end); if (!e) break; back.push([e.t, e.home]); t = e.t + 1; }
        m += go.length + back.length; bad += !same(got.go, go) + !same(front(got.back), front(back));
      }
    }
    say("2. 上限なしと乗り換えなしの便", m, bad); }

  // 3. 家を出る時刻を変えたときの着く時刻と判定：その時刻から流した答えと同じ
  { let m = 0, bad = 0;
    for (let q = 0; q < n.at; q++) {
      const { p, hs } = home(), comp = dir ? composeTT(T, base, ...p) : compose(base, ...p), tables = dayTables(T, base, hs), day = any(base.weekdays);
      // 半分は、どれかの便にちょうど乗れる時刻（その時刻を含むかどうかを見る）
      const times = [0, 1, 2, 3].map((i) => (i % 2 ? any(any(tables.any.filter((x) => x.go.length)).go)[0] : 18000 + Math.floor(rnd() * 960) * 60)), kinds = kindsByTime(base, comp, tables, day, "内科", times);
      times.forEach((t, i) => {
        const { a, a1 } = nowArrivals(T, base, hs, t), count = {};
        H.forEach((h, k) => {
          m += 2; bad += (arriveFrom(tables.any[k].go, t) !== a[k]) + (arriveFrom(tables.one[k].go, t) !== a1[k]);
          const { kind } = hospitalVerdictAt(base.assumptions, h, { ...comp.hospitals[k], a: a[k], a1: a1[k] }, day, "内科", t); count[kind] = (count[kind] || 0) + 1;
        });
        const sort = (o) => Object.entries(o).filter(([, v]) => v).sort(); m++; bad += !same(sort(count), sort(kinds[i]));
      });
    }
    say("3. 出る時刻ごとの着く時刻と判定の数", m, bad); }
}

const N = { kochi: { brute: 45, walk: 10, at: 25 }, other: { brute: 12, walk: 2, at: 6 } };
for (const c of process.argv[2] ? [process.argv[2]] : ["kochi", "kumamoto"]) check(c, Object.fromEntries(Object.entries(N[c] || N.other).map(([k, v]) => [k, Math.ceil(v * scale)])));
console.log(fail ? `落ちた ${fail}` : "全部通った");
process.exit(fail ? 1 : 0);
