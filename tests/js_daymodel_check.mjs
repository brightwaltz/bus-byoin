// 開いた病院の 1 日の図（site/day_model.js）と一覧の太い 2 本（site/trips.js の dayRow・rowTrips）の決まりが、判定と食い違わないか。
// 使い方: node tests/js_daymodel_check.mjs [市の束]   （書かなければ kochi と kumamoto の無作為の組と、見本の市の全部の見本の家）
import { readFileSync } from "node:fs";
import { compose, hospitalVerdictAt, windowsFor, hm } from "../site/calc.js";
import { prepTT } from "../site/now.js";
import { composeTT } from "../site/day.js";
import { prepShapes, cutLeg } from "../site/shape.js";
import { dayTables, dayRow, rowTrips, tripFit, mergeWindows } from "../site/trips.js";
import { dayModel } from "../site/day_model.js";
import { SAMPLES_BY_CITY } from "../site/samples.js";

const root = new URL("../site/data/", import.meta.url).pathname, J = (f) => JSON.parse(readFileSync(root + f, "utf8"));
const OK = ["乗り換えなしで往復", "乗り換えれば往復", "滞在が短ければ"], DRAWN = [...OK, "片道だけ", "行けない"];
const late = [];
let fail = 0;

// 1 院ぶん。図の決まりに合わない所の名前を返す（図を出さない判定なら null）
function one({ T, base, hs, comp, tables, shapeLen }, i, day, t) {
  const A = base.assumptions, h = base.hospitals[i], r = comp.hospitals[i];
  if (!h.lat || !h.near.length) return null;
  const judge = (at) => hospitalVerdictAt(A, h, at === null ? r : { ...r, ...arrivals(tables, i, at) }, day, "内科", at), { kind, best } = judge(t);
  const o = dayRow(base, tables, i, judge(t), day, "内科", t), raw = windowsFor(h, day, "内科").map((w) => w.slice(0, 2).map(hm)), bad = [];
  // まとめた枠は、元の枠と同じ時間を、重ならず、つながらずに覆う
  if (o.wins.some(([a, e], k) => k && a <= o.wins[k - 1][1]) || Array.from({ length: 288 }, (_, k) => k * 300).some((s) => raw.some(([a, e]) => a <= s && s < e) !== o.wins.some(([a, e]) => a <= s && s < e))) bad.push("枠のまとめが違う");
  if (!best || !DRAWN.includes(kind)) { if (o.row) bad.push("便で判定していないのに便を選んだ"); return bad.length ? bad : null; }
  const ok = OK.includes(kind), { row, win, stay, direct } = o, m = dayModel(T, base, h, hs, { ...o, shapeLen });
  if (direct !== (kind === "乗り換えなしで往復") || stay !== (["滞在が短ければ", "片道だけ"].includes(kind) ? A.stay_short_s : A.stay_long_s) || !(win[0] <= hm(best.w[0]) && win[1] >= hm(best.w[1]))) bad.push("判定と違う枠か条件で選んだ");
  // 片道だけなら受付に間に合う行きがあり、行けないなら無い
  if ((kind === "片道だけ" && !row.inTime.length) || (kind === "行けない" && row.inTime.length)) bad.push("判定と行きの便が合わない");
  const works = ([l, a], [from, to] = win, last = row.last) => l >= (t ?? 0) && a <= to && !!last && Math.max(a, from) + stay <= last[0];
  // 判定が往復できるなら太い 2 本で往復でき、時刻を決めていなければ、それより遅い行きでは往復できない
  if (ok && !(row.main && works(row.main) && m.fits && m.returns)) bad.push("往復できる判定なのに往復の便が無い");
  if (ok && t === null && row.go.some((x) => x[0] > row.main[0] && works(x))) bad.push("もっと遅い行きがある");
  if (kind === "行けない" && m.fits && m.returns) bad.push("行けない判定なのに往復できる");
  // 別の枠の便：その時刻に家を出ても判定は往復できる。より遅く出られる枠は漏れなく入り、「次の便」はどの枠でも往復できないときだけ出す
  let from = row.main?.[0];
  const later = t === null && ok && kind !== "滞在が短ければ" ? o.wins.filter((w) => w[0] > win[0]) : [], alts = [];
  for (const w of later) {
    const best = [direct && tables.one[i], tables.few[i], tables.any[i]].filter(Boolean).map(({ go, back }) => go.filter((x) => works(x, w, back.at(-1))).at(-1)).find(Boolean);
    if (best && best[0] > from) { alts.push([w, best]); from = best[0]; }
  }
  if (JSON.stringify(alts) !== JSON.stringify(o.alts.map((x) => [x.win, x.row.main])) || alts.some(([w, x], k) => m.alts[k].main.leave !== x[0] || m.alts[k].main.arrive !== x[1] || m.alts[k].win !== o.alts[k].win)) bad.push("別の枠の便が違う");
  // 細い行きの線は、太い線と別の枠の線を合わせて、同じ便を 2 度描かない。別の枠の細い線は、どれもその枠で往復できる
  const go = [m.main, ...m.thinGo, ...m.alts.flatMap((x) => [x.main, ...x.thin])].filter(Boolean).map((l) => l.leave);
  if (new Set(go).size !== go.length) bad.push("同じ便を 2 度描いた");
  if (m.alts.some((x, k) => x.thin.some((l) => !works([l.leave, l.arrive], x.win, o.alts[k].row.last)))) bad.push("別の枠の細い線が枠に合わない");
  if (alts.some(([, x]) => !OK.slice(0, 2).includes(judge(x[0]).kind))) bad.push("別の枠の便なのに、判定では往復できない");
  if (t === null && !!m.miss !== (!alts.length && row.go.some((x) => x[0] > (row.main?.[0] ?? -1)))) bad.push("次の便の出し方が違う");
  if (ok && kind !== "滞在が短ければ" && m.miss && OK.slice(0, 2).includes(judge(m.miss.leave).kind)) (row.few ? late : bad).push("次の便でも往復できる");
  // 1 本前・1 本後：替えた便がどの枠に間に合い、帰れるか
  if (row.main) for (const x of [row.go[row.go.indexOf(row.main) - 1], row.go[row.go.indexOf(row.main) + 1]].filter(Boolean)) {
    const f = tripFit(o, x), w = o.wins.find((w) => x[1] <= w[1]);
    if (f.win !== (w ?? null) || (f.returns > 0) !== (!!w && works([1e9, x[1]], w))) bad.push("替えた便の枠か帰りが違う");
    if (f.returns && stay === A.stay_long_s && !OK.slice(0, 2).includes(judge(x[0]).kind)) bad.push("替えた便で帰れるのに、判定では往復できない");
  }
  if (row.back.some((x) => x[0] > (row.last?.[0] ?? -1))) bad.push("帰りの最終より遅い帰りがある");
  // 一覧と図は同じ便。乗る回数は、上限なしに広げたときのほかは決めた回数まで
  for (const [line, trip] of [[m.main, row.main], [m.last, row.last]]) {
    if (line?.leave !== trip?.[0] || line?.arrive !== trip?.[1]) bad.push("一覧と図の便が違う");
    if (line && row.few && line.rides > (direct ? 1 : A.max_rides)) bad.push("乗る回数が多い");
  }
  if (m.returns !== (m.fits ? row.back.filter(([l]) => l >= Math.max(row.main[1], win[0]) + stay).length : 0)) bad.push("帰りの本数が違う");
  // 線：左右の端は出る時刻と着く時刻、高さは家 0・病院 1、時刻は戻らない
  for (const l of [m.main, m.miss, m.last, m.after, ...m.thinGo, ...m.thinBack, ...m.alts.flatMap((x) => [x.main, ...x.thin])].filter(Boolean)) {
    const up = l.dir === "go" ? [0, 1] : [1, 0], [s, e] = [l.xy[0], l.xy.at(-1)];
    if (s[0] !== l.leave || e[0] !== l.arrive || s[1] !== up[0] || e[1] !== up[1]) bad.push("線の端が違う");
    if (l.xy.some(([x, y], k) => !(y >= 0 && y <= 1) || (k && x < l.xy[k - 1][0]))) bad.push("線の高さか時刻の順がおかしい");
  }
  return bad;
}
// 受付の枠・時刻・いる時間を無作為に変えても、太い 2 本が決まりどおりか（便の表から、決まりの文のとおりに 1 本ずつ探す）
function rule({ tables, base }, i, rnd) {
  const start = 28800 + Math.floor(rnd() * 40) * 900, win = [start, start + 900 + Math.floor(rnd() * 16) * 900], stay = rnd() < 0.5 ? 3600 : 10800, t = rnd() < 0.5 ? null : 21600 + Math.floor(rnd() * 40) * 900;
  const { go, back } = tables.few[i], last = back.length ? back.reduce((p, q) => (q[0] > p[0] ? q : p)) : null;
  let fits = null, round = null, next = null;
  for (const x of go) {
    if (t !== null && x[0] < t) continue;
    next ??= x;
    if (x[1] <= win[1]) { fits = x; if (last && (x[1] < win[0] ? win[0] : x[1]) + stay <= last[0]) round = x; }
  }
  const row = rowTrips(tables, i, { direct: false, ok: false, win, stay, t }), want = t === null ? round ?? fits : next;
  return row.main?.[0] === want?.[0] && row.last?.[0] === last?.[0] ? [] : ["太い 2 本が決まりと違う"];
}
function arrivals({ any, one: direct }, i, t) {
  const at = (all) => all[i].go.find(([l]) => l >= t)?.[1] ?? null;
  return { a: at(any), a1: at(direct) };
}
function report(what, results) {
  const n = results.filter(Boolean), bad = {};
  for (const w of n.flat()) bad[w] = (bad[w] || 0) + 1;
  console.log(`${what}：${n.length} 組中 違い ${n.flat().length}${n.flat().length ? " " + JSON.stringify(bad) : ""}`);
  if (n.flat().length || !n.length) fail++;
}
const place = (city, base, T, p, shapeLen = null) => { const comp = city === "kochi" ? compose(base, ...p) : composeTT(T, base, ...p); return { T, base, comp, hs: comp.stops, shapeLen, tables: dayTables(T, base, comp.stops) }; };

// 1. 無作為の家・病院・曜日・時刻（種は決めてある）
for (const [city, homes, each] of [["kochi", 25, 30], ["kumamoto", 5, 24]].filter(([c]) => !process.argv[2] || c === process.argv[2])) {
  const dir = city === "kochi" ? "" : city + "/", base = J(dir + "base.json"), T = prepTT(J(dir + "tt.json")), P = dir ? null : prepShapes(J("shapes.json")), out = [];
  const shapeLen = P && ((l) => cutLeg(P, T.stops, l[0], l[1], l[4], "tt")?.len ?? null), rules = [];
  let z = 20261224; const rnd = () => (z = (z * 1103515245 + 12345) % 2147483648) / 2147483648, any = (a) => a[Math.floor(rnd() * a.length)];
  for (let q = 0; q < homes; q++) {
    const s = any(base.stops), w = place(city, base, T, [s[1] + (rnd() - 0.5) * 0.006, s[2] + (rnd() - 0.5) * 0.006], shapeLen);
    if (w.hs.length) for (let k = 0; k < each; k++) out.push(one(w, Math.floor(rnd() * base.hospitals.length), any(base.weekdays), k % 2 ? 21600 + Math.floor(rnd() * 12) * 3600 : null));
    if (w.hs.length) base.hospitals.forEach((_, i) => rules.push(rule(w, i, rnd)));
  }
  report(`${city} 無作為の組`, out);
  report(`${city} 受付の枠を変えた太い 2 本`, rules);
}
// 2. 見本の家から見た全部の病院（水曜、時刻を決めない）
if (!process.argv[2]) {
  const cities = J("nation/index.json").cities;
  for (const [city, samples] of Object.entries(SAMPLES_BY_CITY)) {
    const hit = Object.entries(cities).find(([, c]) => c[3] === city), { base, tt } = city === "kochi" || city === "kumamoto" || !hit ? { base: J((city === "kochi" ? "" : city + "/") + "base.json"), tt: J((city === "kochi" ? "" : city + "/") + "tt.json") } : J("nation/" + hit[1][7])[hit[0]], T = prepTT(tt);
    report(`${city} 見本の家 ${samples.length} か所`, samples.flatMap((s) => { const w = place(city, base, T, [s.lat, s.lon]); return w.hs.length ? base.hospitals.map((_, i) => one(w, i, "水", null)) : []; }));
  }
}
// 乗る回数を画面に出す回数までに限った便で選んだ院には、乗り換えをさらに増やせば、もっと遅く出ても往復できる院がある（画面では断りを出す）
console.log(`乗り換えを増やせば、次の便でも往復できる組 ${late.length}`);
// 枠をまとめても判定は変わらない（同じ・つながる・重なる・離れた枠）
{ const M = (a) => JSON.stringify(mergeWindows(a)), ws = [[[1, 3], [3, 5]], [[1, 3], [2, 5]], [[1, 5], [2, 3]], [[4, 6], [1, 3]], [[1, 3], [1, 3]], [[2, 2]]], want = ["[[1,5]]", "[[1,5]]", "[[1,5]]", "[[1,3],[4,6]]", "[[1,3]]", "[]"];
  const n = ws.filter((w, k) => M(w) !== want[k]).length; console.log(`枠のまとめ：${ws.length} 個中 違い ${n}`); if (n) fail++; }
console.log(fail ? `落ちた ${fail}` : "全部通った");
process.exit(fail ? 1 : 0);
