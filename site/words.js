// 画面に出す言葉と、一覧の段分け。どの関数も、渡した値から文字列か { color, text } の並びを返すだけ（HTML は入れない。使う側で esc する）。
// 午後の受付なら往復できる病院に「間に合わない」と書くのがいちばん重い誤りなので、文はここに集めて tests/js_words_check.mjs で時刻表と照らす。
//
// o＝trips.js の dayRow の答え（1本前・1本後に替えても、替える前の答えを渡す）、m＝day_model.js の dayModel の答え（替えたら、替えた後の図）。
// c＝1 院ごとのほかの値：
//   asm（base.assumptions）・kind（判定）・part（時刻表が一部だけの市）・day（"水"）・dept（"内科"、どの科でもなら null）
//   home（「長浜の家」）・name（病院の名）・dist（家からの直線 m）・near（仮の家のとき、本当の家から歩く分）・noStop（家の近くに停留所が無い）
//   depts（どの科でものときの受付の枠 windowsFor の答え。科を選んでいれば null）・arrive（arriveOf の答え）・more（moreTrips の答え）・step（1本前・1本後に替えた便 { f: tripFit の答え, trip: [出る, 着く] }）
import { fmt, hm, walkSec } from "./calc.js";
import { arriveFrom } from "./trips.js";

const TIGHT_S = 10 * 60;   // 受付の締めの何秒前より後に着くと「間に合わないことがある」と書くか
const span = ([start, end]) => `${fmt(start)}〜${fmt(end)}`;
export const place = (c) => (c.near ? "停留所の近く" : "家");

// ---------- 判定の言葉 ----------
// open＝病院を開いた画面、legend＝凡例と一覧の段、full＝全部書く所、part＝一部だけの市（書いていなければ同じ）
export const KINDS = {
  "乗り換えなしで往復": { open: "乗り換えなしで往復できる", legend: "乗り換えなしで往復" },
  "乗り換えれば往復": { open: "乗り換えれば往復できる", legend: "乗り換えれば往復" },
  "滞在が短ければ": { open: "滞在が短ければ往復できる", legend: "滞在が短ければ往復" },
  "片道だけ": { open: "片道だけ", legend: "片道だけ", part: "行きだけ見つかった" },
  "行けない": { open: "行けない", legend: "行けない", part: "見つからない" },
  "受付は終わり": { open: "受付は終わり", legend: "受付は終わり" },
  "歩いて行ける": { open: "歩いて行ける", legend: "歩いて行ける" },
  "停留所が遠い": { open: "停留所なし", legend: "停留所なし", full: "病院の近くに停留所なし", part: "病院の近くに時刻表データの停留所なし" },
  "受付なし": { open: "受付の情報なし", legend: "受付の情報なし", full: "受付時間の情報なし", part: "受付時間の情報なし" },
  "位置の情報なし": { open: "位置の情報なし", legend: "位置の情報なし" },
  "未設定": { open: "先に家の場所を決めてください。", legend: "" },
};
// where＝open・legend・full
export function kindWord(kind, where, { part, dept } = {}) {
  const k = KINDS[kind], word = (part && k.part) || k[where] || k.legend;
  return dept && word === "受付時間の情報なし" ? `${word}（${dept}）` : word;
}
// 一覧の、往復できない行の頭の言葉
export const rowWord = (kind, c, t) => (c.part && kind === "行けない" ? (t === null ? "受付に間に合う便が見つからない" : "この時刻からは見つからない") : kindWord(kind, "legend", c));

// ---------- 名前 ----------
const CORP = "(?:独立行政法人国立病院機構|(?:地方)?独立行政法人|国立(?:研究開発|大学)法人|公立大学法人|学校法人|宗教法人|(?:特定|社会|特別)?医療法人(?:社団|財団)?|(?:公益|一般)?(?:社団|財団)法人|社会福祉法人|(?:株式|有限)会社)";
const OWNERS = ["独立行政法人国立病院機構", `${CORP}.*?[会団構社院園] ?`, ".*(?:企業団|組合)立"].map((x) => new RegExp(`^(${x})(?=\\S*(?:病院|センター|ホスピタル|医院|クリニック))`));
// 届け出の名を [法人の名, 病院の名] に分ける。分けられなければ ["", 届け出の名]
export function owner(name) {
  const n = name.replaceAll("　", " ").trim();
  for (const re of OWNERS) {
    const head = n.match(re)?.[1];
    if (head && n.length - head.length >= 3) return [head.trim(), n.slice(head.length).trim()];
  }
  return ["", n];
}
// 2 行に折る所：空白の後か、「病院」「センター」「リハビリテーション」の切れ目（「総合病院」「リハビリテーション病院」の中では折らない）。
// どちらの行も 2 字以上で、長さの差がいちばん小さい所（同じなら後ろ）。無ければ null
export function split2(name) {
  let best = null;
  const cut = (i) => {
    const two = [name.slice(0, i).trim(), name.slice(i).trim()], gap = Math.abs(two[0].length - two[1].length);
    if (two.every((x) => x.length >= 2) && (!best || gap <= best.gap)) best = { two, gap };
  };
  for (const { 0: word, index } of name.matchAll(/[ 　]|病院|センター|(?:総合)?リハビリテーション/g)) {
    if (word.trim() && !(word === "病院" && /(?:ション|総合)$/.test(name.slice(0, index)))) cut(index);
    if (!word.trim() || word === "病院") cut(index + word.length);
  }
  return best?.two ?? null;
}
// 乗る区間 [乗る停留所, 降りる停留所, 発, 着, 便] の行き先。データに無いか、乗る停留所と同じ名（循環バス）か、「〜経由」で終わるなら
// 路線名、それも無ければ事業者名
export function dest(T, [from, , , , trip]) {
  const bare = (s) => (s ?? "").replace(/[（(].*/, "").trim(), [agency, route, sign] = T.trips[trip], to = bare(sign).replace(/\s*行き?$/, "");
  return to && !to.endsWith("経由") && to !== bare(T.stops[from][0]) ? `${to.replaceAll("　", " ")}行き` : route || agency;
}
// 乗り方の行 [{ time, stop, text, ride }]。ride が偽の行（歩き・乗り換え）は灰で書く。line＝dayModel の main か last
export function rideRows(T, line) {
  const rows = [], name = (i) => T.stops[i][0];
  let at = line.leave + line.walk, rode = false;
  for (const leg of line.legs) {
    const ride = leg.length === 5;
    if (ride && rode) rows.push({ time: fmt(at), stop: name(leg[0]), text: "で乗り換え", ride: false });
    rows.push(ride ? { time: fmt(leg[2]), stop: name(leg[0]), text: dest(T, leg), ride } : { time: fmt(at), stop: name(leg[0]), text: leg[2] ? `から歩く 約 ${Math.ceil(leg[2] / 60)} 分` : "で乗り換え", ride });
    at = ride ? leg[3] : at + leg[2];
    rode = ride;
  }
  return rows;
}
// 乗り方の最後の行：降りる停留所と、そこから歩く分
export function offRow(T, line) {
  const last = line.legs.findLast((l) => l.length === 5);
  return { time: fmt(last[3]), stop: T.stops[last[1]][0], text: `から歩く 約 ${Math.max(1, Math.ceil(line.lastWalk / 60))} 分`, ride: false };
}

// ---------- 便の言葉 ----------
// 病院に着く時刻（時刻を決めたとき）。画面に出す乗る回数の便に無ければ、上限なしの便から
export const arriveOf = ({ few, any }, i, t) => (t === null ? null : arriveFrom(few[i].go, t) ?? arriveFrom(any[i].go, t));

// 図に描いた便より乗り換えを増やせば、もっと遅く家を出られる便 go [{ win, how, leave }] と、もっと遅くまで病院にいられる便 back [{ how, leave }]。
// 滞在が短ければの院では、もっと遅く出られる別の枠の便も go に入る（how は空。dayRow の alts は往復できる院だけ）
// sooner＝時刻を決めたとき、乗り換えを増やせば着く、もっと早い時刻（無ければ null）
export function moreTrips({ few, any }, i, { row, win, wins, direct, stay, alts, t }, asm) {
  const go = [], back = [];
  if (!row?.works) return { go, back, sooner: null };
  const at = t === null || !row.few ? null : arriveFrom(any[i].go, t), sooner = at !== null && at < (arriveFrom(few[i].go, t) ?? Infinity) ? at : null;
  let leave = (alts.at(-1)?.row ?? row).main[0], home = row.last[0];
  for (const [table, how] of [[few[i], direct ? "乗り換えて" : ""], [any[i], `乗り換えを ${asm.max_rides} 回以上して`]]) {
    const last = table.back.at(-1)?.[0] ?? -1, open = ([, a]) => wins.find((w) => w[0] >= win[0] && a <= w[1] && Math.max(a, w[0]) + stay <= last);
    const trip = table.go.findLast((x) => x[0] > leave && open(x));
    if (trip) { leave = trip[0]; go.push({ win: open(trip), how, leave, arrive: trip[1] }); }
    if (last > home) { home = last; back.push({ how, leave: last }); }
  }
  return { go, back, sooner };
}
export const soonerWords = (c) => (c.more.sooner === null ? [] : [{ color: "", text: `乗り換えを ${c.asm.max_rides} 回以上すれば、${fmt(c.more.sooner)} に着く` }]);
// どの科でものとき、枠のうち arrive に着いてもまだ受付が開いている科（どの科も開いていれば空）。枠は科ごとに締めが違うのをまとめた物なので、
// 書かないと、先に締まる科の人が遅れる
function openDepts({ depts }, [start, end], arrive) {
  if (!depts) return "";
  const names = (list) => [...new Set(list.flatMap((w) => w[2]))], on = names(depts.filter(([a, e]) => hm(a) >= start && hm(a) < end && hm(e) >= arrive));
  return on.length === names(depts).length ? "" : on.length > 2 ? `${on[0]} ほか ${on.length - 1} 科` : on.join("、");
}
const windowOf = (win, depts) => `${span(win)} の受付${depts && `（${depts}）`}`;
export function deptWords(m, c) {
  const depts = m?.returns ? openDepts(c, [m.start, m.end], m.main.arrive) : "";
  return depts ? [{ color: "", text: `${fmt(m.main.leave)} で間に合うのは${depts}の受付です。ほかの科は受付の時間が違います。` }] : [];
}
// 時刻を決めないとき、使う枠のほかに、もっと遅く家を出られる便（別の受付の枠の便と、乗り換えを増やした便）
const laterTrips = (o, c) => [...o.alts.map(({ win, direct, row }) => ({ win, leave: row.main[0], arrive: row.main[1],
  how: o.row.few && !row.few ? `乗り換えを ${c.asm.max_rides} 回以上して` : o.direct && !direct ? "乗り換えて" : "" })), ...c.more.go];
const laterWords = (o, c) => laterTrips(o, c).map(({ win, how, leave, arrive }) => {
  const x = `${how && how + " "}${fmt(leave)} までに${place(c)}を出`;
  return o.wins.length > 1 ? `${windowOf(win, openDepts(c, win, arrive))}なら、${x}る` : `${x}ても間に合う`;
});
// 今日の一日を見ているとき（now＝今の秒）、画面に出している青い時刻がもう過ぎていれば、その断り（過ぎた時刻を、今の助言と読ませない）。
// 仮の家では、本当の家から歩く分だけ早く過ぎる。まだ間に合う便（替える前の便・別の受付の枠の便・乗り換えを増やした便）があれば、そのうちいちばん早い時刻を書く
export function pastWords(o, c, now) {
  if (o.t !== null || !o.row?.main) return "";
  const past = (leave) => leave - (c.near ?? 0) * 60 < now;
  if (!past(c.step ? c.step.trip[0] : o.row.main[0])) return "";
  const [next] = [{ how: "", leave: o.row.main[0] }, ...laterTrips(o, c)].filter((x) => !past(x.leave)).sort((p, q) => p.leave - q.leave);
  return next ? `（もう過ぎています。次は${next.how} ${fmt(next.leave)} まで）` : "（今日はもう過ぎています）";
}
// 図の便は乗る回数を限ってある。乗り換えを増やせば間に合うのに「間に合わない」とだけ書かないための断り
const limited = (o, c) => (o.direct ? "乗り換えなし" : `乗り換え ${c.asm.max_rides - 1} 回まで`);
// 間に合わない便の着く時刻。分に切り捨てると締めと同じになるときは切り上げる（11:30:20 着を「11:30」と書くと、間に合うと読める）
const lateAt = (arrive, end) => fmt(arrive > end && fmt(arrive) === fmt(end) ? arrive + 60 : arrive);
function tight(arrive, end) {
  if (end - arrive >= TIGHT_S) return [];
  const min = Math.floor(end / 60) - Math.floor(arrive / 60);
  return [{ color: "", text: `着くのは受付の締め${min ? `の ${min} 分前` : "と同じ時刻"}（〜${fmt(end)}）です。バスが遅れると間に合わないことがあります。` }];
}

// 行きの説明 [{ color, text }]：別の枠で往復できる便（go＝青の線の見本）、間に合わない次の便（miss＝灰の見本）、締めの近くに着く注意（見本なし）
export function goWords(o, m, c) {
  if (!m?.returns) return [];
  const out = o.t === null && !c.step ? laterWords(o, c).map((text) => ({ color: "go", text })) : [];
  if (m.miss && !c.step && !c.more.go.some((x) => !x.how)) {
    const at = lateAt(m.miss.arrive, m.end), next = `${c.more.go.length ? `${limited(o, c)}の` : ""}次の便は ${at} に着`;
    out.push({ color: "miss", text: m.why === "帰り" ? `${next}くが、${o.stay / 3600} 時間いると帰りの便が無い` : o.wins.length > 1 ? `${next}き、${fmt(m.end)} までの受付に間に合わない` : `${next}くが、受付は ${fmt(m.end)} まで` });
  }
  return [...out, ...tight(m.main.arrive, m.end)];
}
// 病院にいられる時間（30 分単位で切り捨て。受付の前に着けば、受付の始まりから数える）
const halfHours = (arrive, start, last) => Math.floor((last - Math.max(arrive, start)) / 1800);
// 帰りの説明 [{ color, text }]。帰りを 1 本前に替えても、「最終」は替える前の最終
export function backWords(o, m, c) {
  if (!m?.returns) return [];
  const last = o.row.last[0], half = halfHours(m.main.arrive, m.start, last), long = `${o.stay / 3600} 時間いたあとの帰りは、${fmt(last)} の最終`;
  const text = c.kind === "滞在が短ければ" ? `病院にいられるのは約 ${Math.floor(half / 2)} 時間${half % 2 ? "半" : ""}まで` : m.returns > 1 ? `${long}まで ${m.returns} 本` : `${long}だけ`;
  return [text, ...c.more.back.map(({ how, leave }) => `${how}帰るなら、${fmt(leave)} まで病院にいられる`)].map((text) => ({ color: "back", text }));
}
// 仮の家の帰り：着くのは停留所の近くなので、本当の家に着くころの時刻を添える
export const realHome = (arrive, c) => (c.near ? [{ color: "", text: `本当の家には ${fmt(arrive + c.near * 60)} ごろ` }] : []);
// 「1本前」「1本後」に替えた行きの説明。f＝tripFit の答え、trip＝[出る, 着く]。使う枠が替わらず往復できるなら空
export function tripWords(f, [leave, arrive], o, c) {
  const works = f.returns > 0, end = o.wins.at(-1)[1];
  if (works && f.win === o.win) return "";
  const but = !works && laterTrips(o, c).some((x) => x.leave >= leave) ? `${limited(o, c)}なら、` : "";
  return `${but}${fmt(leave)} に${place(c)}を出ると ${f.win ? fmt(arrive) : lateAt(arrive, end)} に着き、` +
    (works ? `${fmt(f.win[0])} からの受付になる` : f.win ? `${o.stay / 3600} 時間いると帰りの便が無い` : "受付に間に合わない");
}

// ---------- 往復できない理由 ----------
const dayText = (c) => `${c.day}曜${c.dept ? `・${c.dept}` : ""}`;
const walkText = (c) => `歩いて約 ${Math.max(1, Math.round(walkSec(c.dist, c.asm) / 60))} 分`;
// 片道だけ。受付の前に着く便は、受付の始まりも書く（書かないと、着いてすぐ帰れるように読める）
function oneWay(o, c) {
  const { win: [start], row: { main, last } } = o;
  if (!last) return c.part ? "帰りの便は見つからない" : "診察のあとに帰るバスがない";
  return `${fmt(main[1])} に着くが、${main[1] < start ? `受付は ${fmt(start)} から、` : ""}帰りの最終は ${fmt(last[0])}`;
}
// 一覧の、往復できない行の理由（ほかの判定は空）。受付の枠が 2 つ以上なら、いちばん遅い締めで書く（どの枠にも間に合わない）
export function why(o, c) {
  const end = o.wins.length ? o.wins.at(-1)[1] : null, late = c.arrive === null ? "" : `${lateAt(c.arrive, end)} に着くが、`;
  switch (c.kind) {
    case "滞在が短ければ": return `帰りの最終まで約 ${halfHours(o.row.main[1], o.win[0], o.row.last[0]) / 2} 時間`;
    case "片道だけ": return o.t !== null ? oneWay(o, c) : c.part ? "帰りの便は見つからない" : "診察のあとに帰るバスがない";
    case "行けない":
      if (c.noStop) return c.part ? "家の近くに時刻表データの停留所なし" : `家から ${c.asm.home_m}m 以内に停留所がありません`;
      if (late) return `${late}受付は ${fmt(end)} まで`;
      return c.part ? `受付（〜${fmt(end)}）` : o.t === null ? `受付（〜${fmt(end)}）に間に合うバスがない` : "この時刻からは便なし";
    case "受付は終わり": return `${late}受付は ${fmt(end)} まで`;
    case "歩いて行ける": return walkText(c);
    default: return "";
  }
}
// 病院の名の下の文の並び。往復できる院の帰りの説明は backWords と同じ文なので、帰りの欄に出すなら 2 度書かない
export function stateWords(o, m, c) {
  const few = o.row?.main && !o.row.few ? [`乗り換えが ${c.asm.max_rides} 回以上の便です`] : [], step = c.step && tripWords(c.step.f, c.step.trip, o, c);
  if (step) return [...few, step];
  switch (c.kind) {
    case "乗り換えなしで往復": case "乗り換えれば往復": case "滞在が短ければ":
      return [...few, ...(o.t === null && c.kind !== "滞在が短ければ" ? [] : backWords(o, m, c).slice(0, 1).map((x) => x.text))];
    case "片道だけ": return [...few, oneWay(o, c)];
    case "行けない":
      if (!c.part || c.noStop || c.arrive !== null) return [why(o, c)];
      return [o.t !== null ? "この時刻からは見つからない" : `受付（〜${fmt(o.wins.at(-1)[1])}）に間に合うバスは、時刻表データにある便では見つからない`];
    case "停留所が遠い": return [`病院から ${c.asm.hospital_stop_m}m 以内に${c.part ? "時刻表データの" : ""}停留所が無い`];
    case "受付なし": return [`${dayText(c)}の受付の時間がデータに無い`];
    case "歩いて行ける": return [`家から約 ${Math.round(c.dist / 10) * 10}m（${walkText(c)}）`, `受付：${o.wins.map(span).join("・")}`];
    case "受付は終わり": return [why(o, c)];
    case "位置の情報なし": return ["医療情報ネットに病院の位置が無いため判定していません"];
    default: return [];
  }
}

// ---------- 図 ----------
// 図の文に要る分だけの m。途中の停留所の計算を待たずに出せるので、つまみを動かす間も、その時刻の便で書ける
export function brief({ row, win, stay }) {
  if (!row) return null;
  const { main, last, back } = row, [start, end] = win ?? [0, -1], fits = !!main && main[1] <= end, line = (x) => x && { leave: x[0], arrive: x[1] };
  return { main: line(main), last: line(last), fits, returns: fits ? back.filter(([l]) => l >= Math.max(main[1], start) + stay).length : 0, start, end };
}
// 家の線の下の大きな時刻 { color, time, text, sub }。受付の枠が 2 つ以上なら、どの受付の話かを必ず sub に入れる。行きの便を描かないときは null
export function leaveWords(o, m, c) {
  const at = (color, s, text, sub = []) => ({ color, time: fmt(s), text: `${text}${place(c)}を出る`, sub });
  if (c.step) return at(m.returns ? "go" : "miss", m.main.leave, "に");
  if (o.t !== null) return at("", o.t, "に");
  if (!m?.fits) return null;
  if (!m.returns) return at("go", m.main.leave, "に");
  const depts = openDepts(c, o.win, m.main.arrive);
  return at("go", m.main.leave, "までに", [...(depts ? [`${span(o.win)}（一部の科）`] : o.wins.length > 1 ? [`${span(o.win)} の受付`] : []), ...(c.near ? [`本当の家からは ${fmt(m.main.leave - c.near * 60)} ごろ`] : [])]);
}
// 図の aria-label
export function chartLabel(o, m, c) {
  const head = `${c.home}から${c.name}への 1 日`;
  if (!m?.returns) return [head, ...(o.t === null || c.step ? [] : [`${fmt(o.t)} に${place(c)}を出る`]), kindWord(c.kind, "open", c), ...stateWords(o, m, c)].join("。");
  const { main, last } = m, leave = o.t !== null && !c.step ? `${fmt(o.t)} に${place(c)}を出ると` : c.step ? `${fmt(main.leave)} に${place(c)}を出ると` : `${fmt(main.leave)} までに${place(c)}を出れば`;
  return [head, `${leave} ${fmt(main.arrive)} に着き、${windowOf([m.start, m.end], openDepts(c, [m.start, m.end], m.main.arrive))}に間に合う`, ...(o.t === null && !c.step ? laterWords(o, c) : []),
    `病院は ${fmt(last.leave)} ${last.leave === o.row.last[0] ? "までに出れば" : "に出ると"} ${fmt(last.arrive)} に${place(c)}へ着く${realHome(last.arrive, c).map((x) => `（${x.text}）`).join("")}`, m.returns > 1 && c.kind !== "滞在が短ければ" ? `${o.stay / 3600} 時間いたあとの帰りは ${m.returns} 本` : backWords(o, m, c)[0].text].join("。");
}
// つまみの aria-valuetext（n＝往復できる院の数）と、「1本前」「1本後」の aria-label
export const timeText = (t, n, c = {}) => (t === null ? "決めない（一日のうちで見る）" : `${fmt(t)} に${place(c)}を出る。往復できるのは ${n} 院`);
export const stepLabel = (way, step) => `${way}を${step}の便に`;

// ---------- 一覧 ----------
const ROUND = ["乗り換えなしで往復", "乗り換えれば往復"], BAD = ["滞在が短ければ", "片道だけ", "行けない", "受付は終わり"];
const count = (rows, kinds) => rows.filter((r) => kinds.includes(r.kind)).length;

// 見出し head・その下の文 lead・最初の段の見出しの右 note・スマホで一覧の上に続けて書く文 phone。どれも { color, text } の並び。n＝往復できる院の数、c.near＝仮の家か
export function numbers(n, t, c = {}) {
  const x = (text, color = "") => ({ color, text }), hours = [x("受付が終わる前に着き、3 時間いても帰りのバスがある病院を数えます。")];
  const head = [x(t === null ? "この家から往復できる病院は " : `${fmt(t)} に${place(c)}を出ると、往復できるのは `), x(`${n} 院`, "ok")];
  if (!n) return { head, lead: hours, note: [], phone: hours };
  const times = [x("青い時刻", "go"), x("は濃い帯の受付に間に合う最後の便、"), x("朱の時刻", "back"), x("は帰りの最終")], back = [x("青い時刻", "go"), x("に着き、"), x("朱の時刻", "back"), x("までに病院を出れば帰れる")];
  return t === null ? { head, lead: times, note: [x("近い順。薄い帯は別の受付で、細い青の便なら間に合う")], phone: [x("近い順。"), ...times, x("。薄い帯は別の受付で、細い青の便なら間に合います。")] }
    : { head, lead: hours, note: back, phone: [...hours, ...back, x("。")] };
}
// 段の並び [{ head, rows, show }]（show＝最初に出す院の数）。rows は { kind, dist, arrive } を持つ院の並び（時刻を決めたときの arrive は arriveOf）。
// less＝窓に入らないときに減らす院の数。往復できない院は、1 院でもあれば必ず見せ、往復できる院が少ないときはその分まで出す
export function groups(rows, { t, part = false, less = 0 }) {
  const by = (kind) => rows.filter((r) => r.kind === kind).sort((p, q) => p.dist - q.dist), [one, change] = ROUND.map(by), bad = BAD.flatMap(by), five = Math.min(5, bad.length);
  const total = t !== null ? 5 : 10 - five - (bad.length ? 0 : less), cap = t !== null || bad.length ? 2 : 5;
  const n1 = Math.min(total - Math.min(cap, change.length), one.length), n2 = Math.min(total - n1, change.length);
  const nb = Math.max(five, 10 - n1 - n2) - less;
  // バスが着かない院（この時刻からは便なし）が混じるときは「バスは着くのに」と書かない
  const bus = t !== null && bad.every((r) => r.arrive !== null);
  const head = part ? (count(bad, ["滞在が短ければ"]) ? "3 時間いる往復は見つからない" : "見つからない・行きだけ見つかった") : bus ? "バスは着くのに、受付か帰りの便に間に合わない" : t === null && count(bad, ["滞在が短ければ"]) ? "3 時間いると往復できない" : "往復できない";
  return [{ head: `${ROUND[0]} ${one.length} 院`, rows: one, show: n1 }, { head: `${ROUND[1]} ${change.length} 院`, rows: change, show: n2 },
    { head: `${head} ${bad.length} 院`, rows: bad, show: Math.min(bad.length, Math.max(1, nb)) }].filter((g) => g.rows.length);
}
// 行の右の「直線 5.9km」「最短 46 分」（min＝片道の最短の秒。無い院は距離だけ）
export const farWords = (dist, min = null) => [`直線 ${(dist / 1000).toFixed(1)}km`, ...(min === null ? [] : [`最短 ${Math.ceil(min / 60)} 分`])];
// 一覧の下の 1 行 [{ kind, name, text }]。歩いて行ける院が 1 院なら、その名と歩く分
export function foot(rows, c) {
  const walk = rows.filter((r) => r.kind === "歩いて行ける"), far = ["停留所が遠い", "受付なし"].filter((k) => count(rows, [k]));
  return [...(walk.length ? [{ kind: "歩いて行ける", name: walk.length === 1 ? walk[0].name : "", text: walk.length === 1 ? walkText({ ...c, dist: walk[0].dist }) : `歩いて行ける ${walk.length} 院` }] : []),
    ...far.map((kind) => ({ kind, name: "", text: `${kindWord(kind, "legend", c)} ${count(rows, [kind])} 院` }))];
}
