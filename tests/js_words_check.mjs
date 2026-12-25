// 画面の言葉（site/words.js）に出る時刻と判定が、時刻表から別に求めた答えと合うか。見本の 11 市の全部の見本の家・全部の院・水曜の内科・
// 時刻 3 つ（決めない・9:00・14:00）で文を作り、文の中の時刻を読み取って、その時刻に家を出たときの判定
// （now.js の nowArrivals で着く時刻を出し、calc.js の hospitalVerdictAt に渡す）と照らす。
// 使い方: node tests/js_words_check.mjs
import { readFileSync } from "node:fs";
import { VERDICTS5, compose, hospitalVerdictAt, windowsFor, hm, fmt } from "../site/calc.js";
import { prepTT, nowArrivals } from "../site/now.js";
import { composeTT } from "../site/day.js";
import { dayTables, dayRow, tripFit, arriveFrom } from "../site/trips.js";
import { dayModel } from "../site/day_model.js";
import { SAMPLES_BY_CITY } from "../site/samples.js";
import { departures } from "../site/net.js";
import * as W from "../site/words.js";

const J = (f) => JSON.parse(readFileSync(new URL(`../site/data/${f}`, import.meta.url), "utf8")), CITIES = J("nation/index.json").cities;
const DAY = "水", DEPT = "内科", ROUND = VERDICTS5.slice(0, 2), OK = VERDICTS5.slice(0, 3), SAMPLES = { kochi: [["長浜", 33.502108, 133.545079], ["はりまや橋", 33.559394, 133.543262], ["土佐山", 33.634663, 133.528699], ["春野町西分", 33.5102, 133.4955]] };
const bad = new Map(), n = {};
const wrong = (what, where) => { if (!bad.has(what)) bad.set(what, []); bad.get(what).push(where); };
const seen = (what) => { n[what] = (n[what] || 0) + 1; };
const sec = (s) => (s.startsWith("翌") ? 86400 + hm(s.slice(1)) : hm(s)), TIME = "(翌?\\d+:\\d\\d)", minute = (s) => s - (s % 60);

function load(key) {
  const own = key === "kochi" ? "" : `${key}/`, hit = Object.entries(CITIES).find(([, c]) => c[3] === key);
  const { base, tt } = key === "kochi" || key === "kumamoto" ? { base: J(`${own}base.json`), tt: J(`${own}tt.json`) } : J(`nation/${hit[1][7]}`)[hit[0]];
  if (key === "kochi") { const out = J("hospital_info.json").exclude; base.hospitals = base.hospitals.filter((h) => !(h.id in out)); }
  return { key, base, T: prepTT(tt), name: hit?.[1][1] };
}
// 1 つの家。judge(i, t, win)＝家を t に出たときの判定（win を渡すと、その枠だけ）
function place({ key, base, T }, name, lat, lon) {
  const comp = key === "kochi" ? compose(base, lat, lon) : composeTT(T, base, lat, lon), hs = comp.stops, tables = dayTables(T, base, hs), memo = new Map();
  let direct = 0;
  const at = (t) => {
    if (!memo.has(t)) {
      const table = { a: tables.any.map((x) => arriveFrom(x.go, t)), a1: tables.one.map((x) => arriveFrom(x.go, t)) };
      // nowArrivals は家 1 か所で 50 回（便の多い 3 市は 5 回）までにし、残りは便の表から引く（表が nowArrivals と同じことは、この回と js_trips_check で見る）
      const now = direct++ < (T.n < 60000 ? 50 : 5) ? nowArrivals(T, base, hs, t) : table;
      if (JSON.stringify(now) !== JSON.stringify(table)) wrong("便の表が nowArrivals と違う", `${name} ${fmt(t)}`);
      memo.set(t, now);
    }
    return memo.get(t);
  };
  const judge = (i, t, win = null) => {
    const h = base.hospitals[i], r = comp.hospitals[i], w = win && { ...h, windows: { [DAY]: windowsFor(h, DAY, DEPT).filter((x) => win[0] <= hm(x[0]) && hm(x[1]) <= win[1]) } };
    return hospitalVerdictAt(base.assumptions, w ?? h, t === null ? r : { ...r, a: at(t).a[i], a1: at(t).a1[i] }, DAY, DEPT, t);
  };
  return { base, T, name, comp, hs, tables, at, judge };
}
function context(p, i, t, part = false) {
  const h = p.base.hospitals[i], j = p.judge(i, t), asm = p.base.assumptions, o = dayRow(p.base, p.tables, i, j, DAY, DEPT, t);
  const m = o.row && p.hs.length ? dayModel(p.T, p.base, h, p.hs, o) : null;
  return { o, m, c: { asm, kind: j.kind, part, day: DAY, dept: DEPT, home: `${p.name}の家`, name: W.owner(h.name)[1], dist: p.comp.hospitals[i].m, noStop: !p.hs.length, arrive: W.arriveOf(p.tables, i, t), more: W.moreTrips(p.tables, i, o, asm) } };
}
// 「13:00〜16:00 の受付なら、」の枠。書いていなければ null
const windowIn = (s) => { const x = s.match(new RegExp(`${TIME}〜${TIME} の受付`)); return x && [sec(x[1]), sec(x[2])]; };

// 往復できる院の、行きの説明・帰りの説明・大きな時刻
function round(p, i, t, { o, m, c }, no) {
  const kinds = c.kind === "滞在が短ければ" ? OK : ROUND, r = p.comp.hospitals[i], go = W.goWords(o, m, c), back = W.backWords(o, m, c), big = W.leaveWords(o, m, c), one = c.kind === ROUND[0];
  const says = [];     // 「この時刻までに家を出れば往復できる」と書いた時刻と枠
  if (t === null) says.push([sec(big.time), big.sub.length ? windowIn(big.sub[0]) : null, "大きな時刻"]);
  for (const { color, text } of go) if (color === "go") says.push([sec(text.match(new RegExp(`${TIME} までに`))[1]), windowIn(text), "別の便"]);
  for (const [at, win, what] of says) {
    seen(what);
    if (o.wins.length > 1 && !win) no(`${what}に、どの受付の話かが無い`);
    if (win && !o.wins.some((w) => w[0] === win[0] && w[1] === win[1])) no(`${what}の枠が、受付の時間に無い`);
    if (!kinds.includes(p.judge(i, at, win).kind)) no(`${what}に家を出ると、その受付では往復できない`);
  }
  if (t === null && kinds.includes(p.judge(i, Math.max(...says.map(([at]) => at)) + 60).kind)) no("書いた時刻より遅く家を出ても往復できる");
  // もう過ぎた時刻の断り：今の時刻に家を出ても往復できるなら「次は」、できなければ「今日はもう」。書いた次の時刻に出れば往復できる
  if (t === null) for (const now of [10 * 3600 + 1200, 14 * 3600 + 1800]) {
    const text = W.pastWords(o, c, now), next = text.match(new RegExp(`次は.*?${TIME} まで`))?.[1];
    seen(!text ? "まだ過ぎていない" : next ? "過ぎたが、次がある" : "今日はもう過ぎた");
    if (!text !== m.main.leave >= now) no("過ぎた時刻の断りの有無が違う");
    if (text && !next !== !kinds.includes(p.judge(i, now).kind)) no("過ぎた後にまだ往復できるかが違う");
    if (next && (sec(next) < minute(now) || !kinds.includes(p.judge(i, sec(next)).kind))) no("次の時刻に家を出ると、往復できない");
  }
  for (const { text } of W.soonerWords(c)) {
    seen("乗り換えを増やせば早く着く");
    if (sec(text.match(new RegExp(`${TIME} に着く`))[1]) !== minute(p.at(t).a[i])) no("乗り換えを増やしたときの着く時刻が違う");
    if (p.at(t).a[i] >= m.main.arrive) no("乗り換えを増やしても、早く着かない");
  }
  for (const { text } of go.filter((x) => x.color === "miss")) {
    const next = m.miss.leave, limit = !text.startsWith("次の便は"), [, shown] = text.match(new RegExp(`${TIME} に着`)), at = p.at(next), kind = p.judge(i, next).kind;
    seen(limit ? "次の便（乗り換えの断りつき）" : "次の便");
    if (next <= m.main.leave || o.row.go.some(([l]) => l > m.main.leave && l < next)) no("次の便が、次の便でない");
    if (!limit && kinds.includes(kind)) no("「次の便は…間に合わない」と書いたのに、その便で出ても往復できる");
    if (limit && !go.some((x) => x.color === "go" && /乗り換え/.test(x.text))) no("乗り換えの断りがあるのに、乗り換えた便の時刻が無い");
    const real = one ? at.a1[i] : at.a[i];
    if (!limit && o.row.few && real !== null && sec(shown) !== minute(real) && sec(shown) !== minute(real) + 60 && real > m.miss.arrive) no("次の便の着く時刻が違う");
    if (text.includes("帰りの便が無い")) { if (p.judge(i, next, [m.start, m.end]).kind === "行けない" && !limit) no("受付に間に合わない便を、帰れないと書いた"); }
    else if (sec(shown) <= m.end || !text.includes(fmt(m.end))) no("間に合わない便の時刻が、受付の終わりより前か同じ");
  }
  if (t === null && o.wins.length === 1 && o.row.go.some(([l]) => l > m.main.leave) && !go.some((x) => x.color === "miss")) no("次の便の説明が無い");
  // 締めの近く：画面に出す便の着く時刻から、締めまで 10 分未満のときだけ
  const near = go.find((x) => !x.color), left = m.end - m.main.arrive;
  if (!!near !== left < 600 || (near && left >= 60 && +near.text.match(/の (\d+) 分前/)?.[1] !== Math.floor(m.end / 60) - Math.floor(m.main.arrive / 60) && fmt(m.main.arrive) !== fmt(m.end))) no("締めの近くの注意が違う");
  if (near) seen("締めの近く");
  // 帰り：最終と、乗り換えを増やしたときの最終は、判定の表の帰りの最終と同じ
  const last = one ? r.d1 : r.d, homes = back.map(({ text }) => text.match(new RegExp(`${TIME}(?: の最終| まで病院)`))?.[1]).filter(Boolean);
  if (c.kind !== "滞在が短ければ") {
    const [, h, count] = back[0].text.match(/^(\d+) 時間いたあとの帰りは、.*最終(?:まで (\d+) 本|だけ)$/) ?? [], from = Math.max(p.at(minute(m.main.leave))[one ? "a1" : "a"][i], m.start);
    const n = o.row.back.filter(([l]) => l >= from + h * 3600).length;
    if (+h !== 3 || (count ? +count : 1) > n || m.returns !== (count ? +count : 1)) no("帰りの本数が違う");
    if (one && homes[0] !== fmt(last)) no("帰りの最終が違う");
  } else {
    const [, h, half] = back[0].text.match(/約 (\d+) 時間(半?)まで/), stay = r.d - Math.max(m.main.arrive, m.start), said = h * 3600 + (half ? 1800 : 0);
    if (!(said <= stay + 1 && said >= 3600)) no("病院にいられる時間が長すぎる");
    if (+W.why(o, c).match(/約 ([\d.]+) 時間/)[1] * 3600 !== said) no("一覧と開いた画面で、いられる時間が違う");
  }
  if (c.kind !== "滞在が短ければ" && homes.at(-1) !== fmt(Math.max(r.d, last))) no("もっと遅い帰りの断りが無い");
  if (o.row.few === W.stateWords(o, m, c).some((x) => x.includes("3 回以上の便です"))) no("乗り換えが多い便の断りが違う");
  if (t !== null) {
    if (sec(big.time) !== t || big.text.includes("まで")) no("決めた時刻の書き方が違う");
    if (one && minute(p.at(t).a1[i]) !== minute(m.main.arrive)) no("着く時刻が違う");
    if (!one && o.row.few && p.at(t).a[i] > m.main.arrive) no("着く時刻が違う");
  }
  if (m.miss && t !== null) no("時刻を決めたのに次の便を書いた");
}
// 「1本前」「1本後」に替えた便の説明
function steps(p, i, { o, c }, no) {
  const { go, main } = o.row, at = go.indexOf(main), kinds = [2, 3].includes(VERDICTS5.indexOf(c.kind)) ? OK : ROUND;
  for (const trip of [at - 1, at + 1, at + 2].map((k) => go[k]).filter((x) => x && (o.t === null || x[0] >= o.t))) {
    const f = tripFit(o, trip), text = W.tripWords(f, trip, o, c), kind = p.judge(i, trip[0]).kind, fine = f.returns > 0;
    seen(text ? "替えた便の説明" : "替えた便（説明なし）");
    if (!text) { if (!kinds.includes(p.judge(i, trip[0], o.win).kind)) no("往復できない便に替えたのに、説明が無い"); continue; }
    const fail = /間に合わない|帰りの便が無い/.test(text);
    if (fail && /^翌?\d/.test(text) && kinds.includes(kind)) no("替えた便で往復できるのに、できないと書いた");
    if (!fail) { const from = sec(text.match(new RegExp(`${TIME} からの受付`))[1]), win = o.wins.find((w) => w[0] === from); if (!win || !kinds.includes(p.judge(i, trip[0], win).kind)) no("替えた便の受付が違う"); }
    if (text.includes("受付に間に合わない") && sec(text.match(new RegExp(`${TIME} に着`))[1]) <= o.wins.at(-1)[1]) no("間に合わない便の時刻が、受付の終わりより前か同じ");
    if (fine === fail) no("替えた便の説明が、帰りの本数と合わない");
  }
}
// 往復できない院の理由
function reason(p, i, t, { o, m, c }, no) {
  const words = [W.why(o, c), ...W.stateWords(o, m, c)], a = t === null ? p.comp.hospitals[i].a : p.at(t).a[i], d = p.comp.hospitals[i].d, end = o.wins.at(-1)?.[1];
  seen(c.kind);
  for (const s of words) {
    const arrive = s.match(new RegExp(`^${TIME} に着く`))?.[1], until = s.match(new RegExp(`(?:受付は |受付（〜)${TIME}(?: まで|）)`))?.[1];
    if (until && sec(until) !== end) no("いちばん遅い受付の終わりで書いていない");
    if (["行けない", "受付は終わり"].includes(c.kind) && arrive && !(sec(arrive) > end && sec(arrive) >= minute(a))) no("間に合わない便の時刻が、受付の終わりより前か同じ");
    if (/便なし|から便は見つからない/.test(s) && a !== null) no("便があるのに、便なしと書いた");
    if (/間に合うバスがない/.test(s) && a !== null && a <= end) no("間に合うバスがあるのに、ないと書いた");
    if (c.kind === "行けない" && p.hs.length && t !== null && a !== null && !arrive) no("バスは着くのに、着く時刻が無い");
    if (c.kind === "行けない" && !p.hs.length !== s.includes("停留所")) no("家の近くに停留所が無いときの文が違う");
    if (c.kind === "片道だけ" && arrive) {
      const last = sec(s.match(new RegExp(`最終は ${TIME}`))[1]), from = s.match(new RegExp(`受付は ${TIME} から`))?.[1];
      if (last > d || !o.wins.some(([, e]) => sec(arrive) <= e)) no("片道だけの時刻が違う");
      if (Math.max(sec(arrive), from ? sec(from) : 0) + 3600 <= last - 60) no("1 時間いても帰れるのに、片道だけの理由にした");
    }
  }
}
function check(p, i, t) {
  if (!p.base.hospitals[i].lat) return null;
  const x = context(p, i, t), { o, m, c } = x, no = (what) => wrong(what, `${p.name} ${c.name} ${t === null ? "決めない" : fmt(t)} ${c.kind}`);
  const label = W.chartLabel(o, m, c), all = [label, W.why(o, c), ...W.stateWords(o, m, c), ...[...W.goWords(o, m, c), ...W.backWords(o, m, c)].map((q) => q.text), ...W.split2(c.name) ?? []];
  if (all.some((s) => typeof s !== "string" || /undefined|null|NaN|—|<|\[object/.test(s))) no("文に値でない物が混じった");
  if (o.row?.works) { round(p, i, t, x, no); if (!label.includes(o.wins.length > 1 && t === null ? "の受付なら" : "に着き、") && o.alts.length) no("図の説明に別の受付が無い"); } else reason(p, i, t, x, no);
  if (o.row?.main) steps(p, i, x, no);
  return { kind: c.kind, dist: c.dist, arrive: c.arrive, name: c.name };
}

let total = 0;
const kochi = {}, daily = {};
for (const key of ["kochi", ...Object.keys(SAMPLES_BY_CITY).filter((k) => k !== "kochi")]) {
  const city = load(key), A = city.base.assumptions, homes = SAMPLES[key] ?? SAMPLES_BY_CITY[key].map((s) => [s.label.replace(/（.*/, ""), s.lat, s.lon]);
  if (A.stay_long_s !== 10800 || A.max_rides !== 3) wrong("言葉の中の 3 時間・3 回が、計算の前提と違う", key);
  for (const [name, lat, lon] of homes) {
    const p = place(city, name, lat, lon);
    if (key === "kochi") kochi[name] = p;
    const near = p.hs.map(([, i]) => i), leaves = departures(p.T, new Set(near));
    daily[name] = leaves.length;
    if (leaves.some((s) => !near.some((i) => p.T.depsAt.get(i)?.includes(s)))) wrong("乗れない時刻を、家の近くを出る便に数えた", name);
    for (const t of [null, 9 * 3600, 14 * 3600]) {
      const rows = city.base.hospitals.map((_, i) => check(p, i, t)).filter(Boolean), g = W.groups(rows, { t }), sum = (kinds) => rows.filter((r) => kinds.includes(r.kind)).length;
      total += rows.length;
      const unfit = [...VERDICTS5.slice(2), "受付は終わり"];
      if (g.reduce((s, q) => s + q.rows.length, 0) !== sum([...ROUND, ...unfit]) || g.some((q) => !q.rows.length || !(q.show >= 0 && q.show <= q.rows.length) || !q.head.endsWith(` ${q.rows.length} 院`))) wrong("一覧の段の院の数が違う", name);
      if (!sum(unfit) !== !g.some((q) => unfit.includes(q.rows[0].kind) && q.show > 0)) wrong("往復できない院が、最初に出ない", name);
      if (g.some((q) => q.head.startsWith("バスは着くのに")) && rows.some((r) => unfit.includes(r.kind) && r.arrive === null)) wrong("バスが着かない院を、着くと書いた", name);
    }
  }
}

// 決まった例（画面の絵にある文）
const same = (what, got, want) => { seen("決まった例"); if (JSON.stringify(got) !== JSON.stringify(want)) wrong(`例が違う：${what}`, `${JSON.stringify(got)} ではなく ${JSON.stringify(want)}`); };
const at = (home, name, t = null, more = {}) => { const p = kochi[home], x = context(p, p.base.hospitals.findIndex((h) => h.name.endsWith(name)), t); Object.assign(x.c, more); return x; };
const T14 = 14 * 3600, texts = (list) => list.map((x) => x.text);
{
  const { o, m, c } = at("長浜", "高知医療センター");
  same("行き", W.goWords(o, m, c)[0], { color: "go", text: "13:00〜16:00 の受付なら、13:39 までに家を出る" });
  same("帰り", texts(W.backWords(o, m, c)), ["3 時間いたあとの帰りは、18:32 の最終まで 7 本"]);
  same("大きな時刻", W.leaveWords(o, m, c), { color: "go", time: "9:59", text: "までに家を出る", sub: ["8:00〜11:00 の受付"] });
  same("図の説明", W.chartLabel(o, m, c), "長浜の家から高知医療センターへの 1 日。9:59 までに家を出れば 10:53 に着き、8:00〜11:00 の受付に間に合う。13:00〜16:00 の受付なら、13:39 までに家を出る。病院は 18:32 までに出れば 19:24 に家へ着く。3 時間いたあとの帰りは 7 本");
  const next = o.row.go[o.row.go.indexOf(o.row.main) + 1];
  same("1本後", W.tripWords(tripFit(o, next), next, o, c), "10:10 に家を出ると 11:23 に着き、13:00 からの受付になる");
  same("1本前の帰り", W.chartLabel(o, { ...m, last: m.after }, c).split("。")[3], "病院は 14:14 に出ると 15:24 に家へ着く");
  same("仮の家", W.leaveWords(o, m, { ...c, near: 53 }), { color: "go", time: "9:59", text: "までに停留所の近くを出る", sub: ["8:00〜11:00 の受付", "本当の家からは 9:06 ごろ"] });
}
{
  const { o, m, c } = at("長浜", "近森病院"), now = hm("14:30");
  same("過ぎた時刻", [W.pastWords(o, c, hm("10:10")), W.pastWords(o, c, now), W.pastWords(o, c, hm("16:00"))], ["", "（もう過ぎています。次は乗り換えて 15:44 まで）", "（今日はもう過ぎています）"]);
  same("過ぎた時刻（仮の家は、本当の家から歩く分だけ早い）", [W.pastWords(o, { ...c, near: 53 }, hm("9:20")), W.pastWords(o, { ...c, near: 53 }, hm("9:10"))], ["（もう過ぎています。次は 14:10 まで）", ""]);
  same("過ぎた時刻（替えた便）", [W.pastWords(o, { ...c, step: { trip: o.row.go[0] } }, now), W.pastWords(o, { ...c, step: { trip: [now, now + 1800] } }, now), W.pastWords(o, { ...c, step: { trip: o.row.go[0] } }, hm("10:10")), W.pastWords(o, { ...c, step: { trip: o.row.go[0] } }, hm("16:00"))],
    ["（もう過ぎています。次は乗り換えて 15:44 まで）", "", `（もう過ぎています。次は ${fmt(o.row.main[0])} まで）`, "（今日はもう過ぎています）"]);
  same("時刻を決めたときは、過ぎた断りを出さない", W.pastWords(at("長浜", "近森病院", T14).o, c, now), "");
  same("仮の家に着く", [texts(W.realHome(m.last.arrive, { near: 53 })), W.realHome(m.last.arrive, {})], [["本当の家には 20:17 ごろ"], []]);
}
// 乗れる便だけを別に数えた数（家の近くに停留所があっても、その日の便が無ければ 0）
same("1 日の便の数", ["はりまや橋", "長浜", "土佐山", "栄", "通町筋", "ＮＴＴ岡山前", "八丁堀", "山形駅前", "宝伝"].map((x) => Object.entries(daily).find(([k]) => k.startsWith(x))?.[1]), [970, 73, 18, 1618, 2722, 975, 3043, 637, 0]);
{
  // 往復できる院が少ないときは、できない院を 10 院まで出す。窓に入らないとき（less）はそこから減らす
  const few = [...Array(1).fill("乗り換えなしで往復"), ...Array(18).fill("行けない")].map((kind, dist) => ({ kind, dist, arrive: T14 })), show = (t, less) => W.groups(few, { t, part: true, less }).map((g) => g.show);
  same("往復できる院が少ない段", [show(T14, 0), show(T14, 2), show(null, 0), show(null, 2)], [[1, 9], [1, 7], [1, 9], [1, 7]]);
}
{
  const { o, m, c } = at("長浜", "横浜病院"), next = o.row.go[o.row.go.indexOf(o.row.main) + 1];
  same("次の便", W.goWords(o, m, c).find((x) => x.color === "miss").text, "次の便は 12:17 に着くが、受付は 12:00 まで");
  same("間に合わない 1本後", W.tripWords(tripFit(o, next), next, o, c), "12:04 に家を出ると 12:17 に着き、受付に間に合わない");
}
for (const [name, state, row] of [["高知医療センター", "16:03 に着くが、受付は 16:00 まで"], ["横浜病院", "14:23 に着くが、受付は 12:00 まで"], ["土佐希望の家　医療福祉センター", "16:43 に着くが、帰りの最終は 16:47"], ["すこやかな杜", "病院にいられるのは約 2 時間まで", "帰りの最終まで約 2 時間"]]) {
  const { o, m, c } = at("長浜", name, T14);
  same(`14:00 の ${name}`, [W.stateWords(o, m, c), W.why(o, c)], [[state], row ?? state]);
}
{
  const { o, m, c } = at("長浜", "長浜病院");
  same("歩いて行ける", W.stateWords(o, m, c), ["家から約 120m（歩いて約 3 分）", "受付：8:30〜12:30・14:00〜18:00"]);
}
same("停留所なし", W.stateWords({ t: null, row: null }, null, { asm: { hospital_stop_m: 500 }, kind: "停留所が遠い" }), ["病院から 500m 以内に停留所が無い"]);
same("受付なし", W.stateWords({ t: null, row: null }, null, { kind: "受付なし", day: DAY, dept: DEPT }), ["水曜・内科の受付の時間がデータに無い"]);
for (const [t, want] of [[null, [["乗り換えなしで往復 19 院", 5], ["乗り換えれば往復 34 院", 5]]], [T14, [["乗り換えなしで往復 15 院", 3], ["乗り換えれば往復 25 院", 2], ["バスは着くのに、受付か帰りの便に間に合わない 13 院", 5]]]]) {
  const p = kochi["長浜"], rows = p.base.hospitals.map((_, i) => context(p, i, t).c).map((c) => ({ ...c }));
  same("段", W.groups(rows, { t }).map((g) => [g.head, g.show]), want);
  same("下の 1 行", W.foot(rows, rows[0]).map((x) => [x.name, x.text]), [["長浜病院", "歩いて約 3 分"], ["", "停留所なし 2 院"], ["", "受付の情報なし 11 院"]]);
}
{
  const p = kochi["長浜"], { o, m, c } = at("長浜", "高知医療センター"), rows = (l) => W.rideRows(p.T, l).map((r) => `${r.time} ${r.stop} ${r.text}`);
  same("乗り方", [rows(m.main), rows(m.last)], [["10:00 長浜 高岡行き", "10:16 南はりまや橋 から歩く 約 4 分", "10:31 はりまや橋 望海ケ丘行き"], ["18:35 高知医療センター 桟橋車庫行き", "19:00 南はりまや橋 で乗り換え", "19:07 南はりまや橋 桂浜行き"]]);
  same("一部だけの市", [W.kindWord("行けない", "legend", { part: true }), W.rowWord("行けない", { part: true }, null), W.kindWord("受付なし", "legend", { part: true, dept: DEPT }), W.rowWord("片道だけ", { part: true }, null)], ["見つからない", "受付に間に合う便が見つからない", "受付時間の情報なし（内科）", "行きだけ見つかった"]);
  same("行き先", ["循環", "高知駅経由", "長浜", ""].map((sign) => W.dest({ stops: [["長浜"]], trips: [["とさでん交通", "桂浜線", sign]] }, [0, 1, 0, 0, 0])), ["循環行き", "桂浜線", "桂浜線", "桂浜線"]);
  same("見出し", [W.numbers(53, null).head, W.numbers(40, T14).head].map((x) => texts(x).join("")), ["この家から往復できる病院は 53 院", "14:00 に家を出ると、往復できるのは 40 院"]);
  same("仮の家は、停留所の近くを出る時刻", [texts(W.numbers(33, hm("11:13"), { near: 53 }).head).join(""), W.timeText(hm("11:13"), 33, { near: 53 })], ["11:13 に停留所の近くを出ると、往復できるのは 33 院", "11:13 に停留所の近くを出る。往復できるのは 33 院"]);
}
// どの科でものとき：書いた科だけが、その時刻に出てその枠の受付に間に合うか（科ごとに、その科の枠だけで判定し直す）
for (const p of Object.values(kochi)) p.base.hospitals.forEach((h, i) => {
  const asm = p.base.assumptions, r = p.comp.hospitals[i], v = hospitalVerdictAt(asm, h, r, DAY, null, null);
  if (!ROUND.includes(v.kind)) return;
  const o = dayRow(p.base, p.tables, i, v, DAY, null, null), m = dayModel(p.T, p.base, h, p.hs, o), depts = windowsFor(h, DAY, null), t = m.main.leave, now = p.at(t);
  const all = [...new Set(depts.flatMap((w) => w[2]))], on = all.filter((d) => {
    const windows = { [DAY]: windowsFor(h, DAY, d).filter((w) => o.win[0] <= hm(w[0]) && hm(w[1]) <= o.win[1]) };
    return OK.includes(hospitalVerdictAt(asm, { ...h, windows }, { ...r, a: now.a[i], a1: now.a1[i] }, DAY, d, t).kind);
  });
  const said = W.deptWords(m, { depts })[0]?.text.match(/間に合うのは(.+)の受付です/)[1], names = said?.split(/、| ほか /).filter((x) => !/^\d+ 科$/.test(x)) ?? all, more = Number(said?.match(/ほか (\d+) 科/)?.[1] ?? 0);
  seen(said ? "どの科でも（科の名を書いた）" : "どの科でも（どの科も間に合う）");
  if (names.length + more !== on.length || names.some((d) => !on.includes(d))) wrong("どの科でもの、間に合う科が違う", `${p.name}→${h.name}（${said ?? "全部"}、答え ${on.join("・")}）`);
});
same("一部だけの市の段", ["滞在が短ければ", "行けない"].map((kind) => W.groups([{ kind }], { t: null, part: true }).map((g) => g.head)), [["3 時間いる往復は見つからない 1 院"], ["見つからない・行きだけ見つかった 1 院"]]);
{
  const { o, m, c } = at("長浜", "高知医療センター"), w = W.brief(o);
  same("途中の停留所を計算する前の文", [W.leaveWords(o, w, c), W.chartLabel(o, w, c)], [W.leaveWords(o, m, c), W.chartLabel(o, m, c)]);
  same("降りる停留所", [m.main, m.last].map((l) => Object.values(W.offRow(kochi["長浜"].T, l)).join(" ")), ["10:51 高知医療センター から歩く 約 3 分 false", "19:24 長浜 から歩く 約 1 分 false"]);
}
same("名前", ["高知県・高知市病院企業団立高知医療センター", "医療法人　杉山会　すぎやま病院", "独立行政法人地域医療機能推進機構高知西病院", "近森病院"].map((x) => W.owner(x)[1]), ["高知医療センター", "すぎやま病院", "高知西病院", "近森病院"]);
same("2 行", ["リハビリテーション病院すこやかな杜", "高知医療センター", "高知総合リハビリテーション病院", "近森病院"].map(W.split2), [["リハビリテーション病院", "すこやかな杜"], ["高知医療", "センター"], ["高知", "総合リハビリテーション病院"], ["近森", "病院"]]);

console.log(`${total} 院・時刻の組、調べた文：${Object.entries(n).map(([k, v]) => `${k} ${v}`).join("・")}`);
for (const [what, list] of bad) console.log(`違う：${what} ${list.length} 件（${list.slice(0, 3).join(" ／ ")}）`);
console.log(bad.size ? `落ちた ${bad.size}` : "全部通った");
process.exit(bad.size ? 1 : 0);
