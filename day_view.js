// 1 日の図。横＝時刻、下の線＝家、上の線＝病院。太い青＝行き、太い朱＝帰りの最終、黒＝病院にいる間、細い線＝ほかの便、灰＝乗っても間に合わない便。
// 渡すのは trips.js の dayRow の答え o（一覧の行と同じ物）と、開いた病院だけ day_model.js の dayModel の答え m（途中の停留所の高さ）。
// DOM には触らず、SVG の文字列と位置だけを返す
import { fmt } from "./calc.js";

const INK = "#121C2B", SUB = "#4A5666", NAVY = "#14305C", GRID = "#D5DBE3", GO = "#1660C4", BACK = "#C2410C", MISS = "#7A879B", GONE = "#98A3B3";
const WIN = "#CFE0F5", OTHER = "#E9EEF5", SHADE = "#EAF1FB", DEAD = "#5C7298", WHITE = "#fff";
const MANY = 100;            // 細い便がこの本数を超えたら、段の無い直線にする（段が重なって読めない）
const LONG = 3 * 3600;       // 「3 時間いても帰れる」の判定で使った時間。これより短ければ、滞在が短ければ・片道だけの判定
const f1 = (v) => +v.toFixed(1);
const range = ([a, e]) => `${fmt(a)}〜${fmt(e)}`;

// ---------- 軸 ----------
// 軸の端 [時, 時]。ふだんは 6〜22 時で、画面に出す便が 6 時より前に出れば 5 時から、22 時より後に家へ着けば 24 時まで。
// 大きい図と一覧の図は同じ軸を使うので、画面に出す全部の院の、時刻を決めないときの dayRow の答えを渡す（決めても軸が動かない）
export function span(rows) {
  const lines = rows.map(linesOf).flatMap((q) => [q.state === "late" ? null : q.main, q.state === "late" ? null : q.last, ...q.thinGo, ...q.alts.flatMap((x) => [x.main, ...x.thin])]).filter(Boolean);
  return [lines.some(([l]) => l < 6 * 3600) ? 5 : 6, lines.some(([, a]) => a > 22 * 3600) ? 24 : 22];
}

// 時刻（秒）→ 横の位置。left・right は軸の外の余白
export function timeX({ width, left, right, span: [t0, t1] }) {
  const a = left, b = width - right, X = (s) => a + (s / 3600 - t0) / (t1 - t0) * (b - a);
  return Object.assign(X, { a, b, t0, t1 });
}

// ---------- 文字と線 ----------
// 文字の幅の見積もり。数字のいちばん広いヒラギノの幅で数えるので、ほかの書体では余る側に外れる
const wide = (s, size, bold = false) => size * [...s].reduce((w, c) => w + (/\d/.test(c) ? (bold ? 0.71 : 0.66) : c === ":" ? 0.27 : c === " " ? 0.33 : 1), 0);
const text = (x, y, s, size, c, { bold = false, anchor = "start", halo = 0 } = {}) =>
  `<text x="${f1(x)}" y="${f1(y)}" font-size="${size}" fill="${c}" font-weight="${bold ? 700 : 400}" text-anchor="${anchor}"${halo ? ` stroke="${WHITE}" stroke-width="${halo}" stroke-linejoin="round" paint-order="stroke"` : ""}>${s}</text>`;
const d = (p) => "M" + p.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L");
const stroke = (paths, c, w, opacity = 1) => (paths.length ? `<path d="${paths.map(d).join("")}" fill="none" stroke="${c}" stroke-width="${f1(w)}" stroke-linejoin="round" stroke-linecap="round"${opacity < 1 ? ` stroke-opacity="${opacity}"` : ""}/>` : "");
const edged = (p, c, w, edge) => stroke([p], WHITE, w + edge) + stroke([p], c, w);
const rect = (X, a, b, y0, y1, fill) => { const x0 = Math.max(X(a), X.a), x1 = Math.min(X(b), X.b); return x1 > x0 ? `<path d="M${f1(x0)} ${f1(y0)}H${f1(x1)}V${f1(y1)}H${f1(x0)}z" fill="${fill}"/>` : ""; };
const grid = (X, y0, y1) => { let p = ""; for (let t = X.t0; t <= X.t1; t++) p += `M${f1(X(t * 3600))} ${f1(y0)}V${f1(y1)}`; return `<path d="${p}" stroke="${GRID}"/>`; };
const clear = (list, x, w, gap) => list.every(([a, b]) => x >= b + gap || x + w <= a - gap);

// 時の目盛り。両端に「時」。となりの文字まで 8px に足りない数字は出さない（左の端は「時」を省いて入るなら省く）
export function hourLabels(X, y, size, step) {
  const put = [], out = [];
  const add = (sec, s, anchor) => {
    const n = wide(s, size), x = X(sec) - { start: 0, middle: n / 2, end: n }[anchor];
    if (!clear(put, x, n, 8)) return;
    put.push([x, x + n]);
    out.push(text(X(sec), y, s, size, SUB, { anchor }));
  };
  const first = 6 * 3600, room = X(first + step * 3600) - wide(`${6 + step}`, size) / 2 - X(first);
  add(X.t1 * 3600, `${X.t1} 時`, "end");
  add(first, wide("6 時", size) + 8 <= room ? "6 時" : "6", X.t0 === 6 ? "start" : "middle");
  for (let t = 6 + step; t < X.t1; t += step) add(t * 3600, `${t}`, "middle");
  return out.join("");
}

// ---------- どの便を、どの線で描くか（大きい図と一覧の図で同じ） ----------
// state：ok＝往復できる、oneway＝着くが帰れない（片道だけ）、late＝受付に間に合わないか、替えた便では帰れない、null＝便で判定していない。
// step＝「1本前」「1本後」で行きを替えた、turn＝帰りを替えた。gone＝決めた時刻より前に出た便。
// win＝濃く塗る枠：判定に使った枠。時刻を決めて間に合わないときは、いちばん遅くまで開いている枠と比べる
function linesOf({ wins, win, stay, row, alts, t }) {
  if (!row) return { state: null, win, thinGo: [], thinBack: [], alts: [], gone: [] };
  const { go, back, main, last, round, inTime } = row, [start, end] = win ?? [0, -1], fits = !!main && main[1] <= end;
  const homeward = fits ? back.filter(([l]) => l >= Math.max(main[1], start) + stay) : [];
  const own = (t === null ? round.at(-1) ?? inTime.at(-1) : go.find(([l]) => l >= t)) ?? null, step = main !== own;
  const state = homeward.length ? "ok" : fits && !row.works ? "oneway" : "late", plain = state !== "late";
  const late = plain ? null : main ?? (t === null ? go[0] : null);
  return {
    state, main, last, late, step, win: late && t !== null && !step && win ? wins.at(-1) : win, turn: !!last && last !== back.at(-1), returns: homeward.length, long: stay >= LONG,
    miss: state === "ok" && t === null && !alts.length && !step ? go.find(([l]) => l > main[0]) ?? null : null,
    thinGo: plain ? (round.length ? round : inTime).filter((x) => x !== main) : [], thinBack: homeward.filter((x) => x !== last),
    alts: plain ? alts.map(({ win: w, row: r }, k) => ({ win: w, main: r.main, thin: r.round.filter((x) => x !== r.main && x !== main && x[0] > (alts[k - 1]?.row ?? row).main[0]) })) : [],
    gone: t === null ? [] : go.filter(([l]) => l < t),
  };
}
const goPts = ([l, a]) => [[l, 0], [a, 1]], backPts = ([l, a]) => [[l, 1], [a, 0]];

// ---------- 開いた病院の図 ----------
const PC = { w: 10, thin: 1.6, next: 3.4, band: 40, home: 5, hosp: 3, opacity: 0.62, big: 38, words: 16, label: 16, head: 34, low: 43, lowAt: 49, hours: 68, hour: 15, step: 2, foot: 80 };
const PC_FIRST = { ...PC, w: 9, big: 35, label: 15, low: 40, hours: 66, foot: 78 };
const PHONE = { w: 7, thin: 1.1, next: 2.6, band: 30, home: 4, hosp: 2.6, opacity: 0.7, big: 28, words: 15, label: 14, head: 24, low: 31, lowAt: 35, hours: 54, hour: 14, step: 4, foot: 62 };

// 受付の文字の場所 [{ x, 段, 文字, 使う枠か, 幅 }]（x は左の端）。段 0＝帯の中、1・2＝帯の上の行。帯に入れば真ん中、きつければ締めの線の
// 4px 左にそろえ、それも帯からはみ出せば帯の上に出す。「受付」は使う枠の左の端で、時刻より上の行。枠が 3 つ以上なら使う枠だけ書く
function bandRows(X, wins, win, S, lo) {
  const own = win ?? wins[0], out = [], over = [];
  if (!own) return out;
  for (const w of [own, ...wins.filter((q) => q !== own && wins.length < 3)]) {
    const on = w === own, s = range(w), n = wide(s, S.label, on), x0 = Math.max(X(w[0]), X.a), x1 = Math.min(X(w[1]), X.b);
    if (n + 6 <= x1 - x0) { out.push({ x: n + 8 <= x1 - x0 ? (x0 + x1 - n) / 2 : x1 - 4 - n, row: 0, s, on, n }); continue; }
    let x = Math.min(x0, X.b - n);
    for (const [u, v] of over) if (!clear([[u, v]], x, n, 10)) x = w[0] >= own[0] ? v + 10 : u - 10 - n;
    if (!on && (x >= x1 - 8 || x + n <= x0 + 8 || x < lo || x + n > X.b)) continue;
    out.push({ x, row: 1, s, on, n }); over.push([x, x + n]);
  }
  const x = Math.max(X(own[0]), X.a), n = wide("受付", S.label, true), row = 1 + out[0].row;
  out.push({ x, row: row === 1 && !clear(over, x, n, 8) ? 2 : row, s: "受付", on: true, n });
  return out;
}
const bandY = (row, S) => (row ? -S.band - 7 - (row - 1) * (S.label + 4) : -(S.band - S.label) / 2 - S.label * 0.12);

// 大きな時刻と続く言葉。sub があれば続く言葉を 2 行に積む
const bigWidth = (t, words, sub, S, size = S.big) => wide(t, size, true) + 7 + Math.max(wide(words, S.words, true), wide(sub, 14));
function big(x, y, t, c, words, sub, S, size = S.big) {
  const time = `<tspan font-size="${size}" fill="${c}" letter-spacing="-.5">${t}</tspan>`, open = `<text x="${f1(x)}" y="${f1(y)}" font-weight="700" stroke="${WHITE}" stroke-width="6" stroke-linejoin="round" paint-order="stroke">`;
  if (!sub) return `${open}${time}<tspan dx="7" font-size="${S.words}" fill="${INK}">${words}</tspan></text>`;
  const x2 = x + wide(t, size, true) + 5;
  return `${open}${time}</text>` + text(x2, y - 12, words, S.words, INK, { bold: true, halo: 5 }) + text(x2, y + 5, sub, 14, INK, { halo: 5 });
}

// 開いた病院の図。m が無ければ、段の無い直線だけで描く（重い院は先にこれを出し、後から m を足して描き直す）。
// width＝図の幅、height＝家の線と病院の線の間、left・right＝軸の外の余白、phone＝スマホの寸法、first＝最初の画面の見本（少し小さい）、
// start＝家の線の下の大きな時刻（words.js の leaveWords）、goal＝帰りに着く所（words.js の place）、label＝読み上げの文（chartLabel。属性に入れられる形で）。
// 返す高さは svg の上からの px。xHome・xHosp は、地図からの線がつながる端（スマホの病院の線だけ、画面の右の縁から来るので右の端）
export function dayChart(m, o, { width, height, left, right, span: ends, phone = false, first = false, start, goal, label }) {
  const S = phone ? PHONE : first ? PC_FIRST : PC, X = timeX({ width, left, right, span: ends }), q = linesOf(o), { t, wins } = o, used = q.win, ok = q.state === "ok";
  const lo = phone ? Math.min(22, left) : left, hi = Math.min(width, phone ? X.b : X.b + 30);

  // 図の外の大きな時刻。数字の真ん中を線の端に合わせ、枠からはみ出す分だけ寄せる
  const at = (sec, w) => Math.max(lo, Math.min(X(sec) - wide(fmt(sec), S.big, true) / 2, hi - w));
  const leave = ok ? { sec: q.last[0], words: `${q.turn ? "に" : "までに"}病院を出る` } : null;

  // 病院を出る時刻は、ふだん帯の 10px 上。受付の文字に掛かるときだけ上げる
  const labels = bandRows(X, wins, used, S, lo), lw = leave && bigWidth(fmt(leave.sec), leave.words, "", S), lx = leave && at(leave.sec, lw);
  const up = Math.max(S.band + 10, ...labels.filter((b) => leave && b.row && !clear([[lx, lx + lw]], b.x, b.n, 10)).map((b) => S.label + 4 - bandY(b.row, S)));
  const yHosp = Math.max(up + S.head, ...labels.map((b) => S.label - bandY(b.row, S))), yHome = yHosp + height, total = yHome + S.foot;

  const steps = new Map([m?.main, m?.miss, m?.last, m?.after, ...(m ? [...m.thinGo, ...m.thinBack, ...m.alts.flatMap((x) => [x.main, ...x.thin])] : [])].filter(Boolean).map((l) => [l.dir + l.leave, l.xy]));
  const many = q.thinGo.length + q.thinBack.length + q.alts.reduce((n, x) => n + x.thin.length, 0) > MANY;
  const draw = (pts) => pts.map(([s, y]) => [X(s), yHome - height * y]);
  const go = (x) => draw(steps.get("go" + x[0]) ?? goPts(x)), back = (x) => draw(steps.get("back" + x[0]) ?? backPts(x));
  const thinGo = many ? (x) => draw(goPts(x)) : go, thinBack = many ? (x) => draw(backPts(x)) : back;
  const grey = (p, w = S.next) => edged(p, MISS, w, 3.6), axis = (y, w) => stroke([[[X.a, y], [X.b, y]]], INK, w);

  let s = wins.map((w) => (w === used ? rect(X, w[0], w[1], yHosp, yHome, SHADE) : "") + rect(X, w[0], w[1], yHosp - S.band, yHosp, w === used ? WIN : OTHER)).join("") + grid(X, yHosp, yHome);
  let lines = stroke(q.gone.map((x) => draw(goPts(x))), GONE, S.thin * 0.8, 0.45) + stroke([...q.thinGo, ...q.alts.flatMap((x) => x.thin)].map(thinGo), GO, S.thin, S.opacity) + stroke(q.thinBack.map(thinBack), BACK, S.thin, S.opacity);
  lines += q.alts.map((x) => edged(go(x.main), GO, S.next, 3.6)).join("");
  if (used && used[1] <= X.t1 * 3600) lines += `<path d="M${f1(X(used[1]))} ${f1(yHosp - S.band)}V${f1(yHome)}" stroke="${DEAD}" stroke-width="2"/>`;
  if (q.miss && !(phone && first)) lines += grey(go(q.miss));      // スマホの最初の画面には、灰の線の説明を置く所が無い
  lines += axis(yHosp, S.hosp) + axis(yHome, S.home);
  if (ok) {
    const g = go(q.main), b = back(q.last);
    lines += stroke([g, b], WHITE, S.w + 5) + stroke([[g.at(-1), b[0]]], INK, S.w - 1) + stroke([g], GO, S.w) + stroke([b], BACK, S.w);
  } else if (q.state === "oneway") lines += (q.last ? grey(back(q.last)) : "") + edged(go(q.main), GO, S.w, 5);
  else if (q.late) lines += grey(go(q.late), q.step ? S.w : S.next);
  // 軸を広げた図では、24 時より後（5 時より前）を軸の端で切る
  s += X.t0 === 5 || X.t1 === 24 ? `<svg x="${f1(X.a)}" width="${f1(X.b - X.a)}" height="${f1(total)}" viewBox="${f1(X.a)} 0 ${f1(X.b - X.a)} ${f1(total)}">${lines}</svg>` : lines;

  s += labels.map((b) => text(b.x + b.n / 2, yHosp + bandY(b.row, S), b.s, S.label, b.on ? NAVY : SUB, { bold: b.on, anchor: "middle" })).join("");
  if (leave) s += big(lx, yHosp - up, fmt(leave.sec), BACK, leave.words, "", S);
  const fixed = t !== null && !q.step, sub = (phone ? start?.sub.slice(-1) : start?.sub)?.join("　") ?? "", y = yHome + (t === null || sub ? S.low : S.lowAt);
  let rowEnd = lo;
  if (start) {
    // 時刻を決めたときは、続けて着く時刻。2 つで右の端を越えるなら左へ寄せ、それでも越えるなら言葉を縮め、だめなら行きの見出しに任せる
    const w = bigWidth(start.time, start.text, sub, S), z = f1(S.big * 0.68);
    const arrive = fixed && (ok || q.state === "oneway") ? [["に着く", 18], ["着", 12]].map(([words, gap]) => ({ words, gap, w: gap + bigWidth(fmt(q.main[1]), words, "", S, z) })).find((a) => w + a.w <= hi - lo) : null;
    const x = at(fixed ? t : q.main[0], w + (arrive?.w ?? 0));
    s += big(x, y, start.time, { go: GO, miss: SUB }[start.color] ?? INK, start.text, sub, S) + (arrive ? big(x + w + arrive.gap, y, fmt(q.main[1]), GO, arrive.words, "", S, z) : "");
    rowEnd = x + w + (arrive?.w ?? 0);
  }
  // 家に着く時刻は、同じ行に入るときだけ（帰りの見出しに同じ時刻がある）
  if (ok && !phone && hi - bigWidth(fmt(q.last[1]), `に${goal}に着く`, "", S, 16) - 17 > rowEnd) s += text(hi, y - 2, `<tspan fill="${BACK}">${fmt(q.last[1])}</tspan><tspan dx="5">に${goal}に着く</tspan>`, 16, INK, { bold: true, anchor: "end", halo: 5 });
  s += hourLabels(X, yHome + S.hours, S.hour, S.step);
  const svg = `<svg width="${width}" height="${f1(total)}" viewBox="0 0 ${width} ${f1(total)}" role="img" aria-label="${label}" style="display:block;font-family:inherit;forced-color-adjust:none">${s}</svg>`;
  return { svg, yHome, yHosp, xHome: X.a, xHosp: phone ? X.b : X.a, height: total };
}

// ---------- 一覧の行の小さい図 ----------
// 大きい図と同じ形で、どの便もまっすぐな線。時刻は、太い線にもほかの時刻にも重ならない側に書く。width は行の幅（PC は一覧の列、スマホは画面）、
// height＝家の線と病院の線の間。svg は上下に 5px ずつ高い。word＝便で判定していない院の図の中に書く言葉（歩いて行ける）
export function miniChart(o, { width, height, span: ends, phone = false, word = "" }) {
  const X = timeX({ width, left: phone ? 48 : 0, right: phone ? 22 : 40, span: ends }), q = linesOf(o), { t, wins } = o, pad = 5, yt = pad, yb = pad + height, w = phone ? 3.8 : 4.4, size = phone || t !== null ? 16 : 17;
  const draw = (pts) => pts.map(([s, y]) => [X(s), yb - height * y]), go = (x) => draw(goPts(x)), back = (x) => draw(backPts(x));
  let s = wins.map((x) => rect(X, x[0], x[1], yt, yb, x === q.win ? WIN : OTHER)).join("") + (phone ? "" : grid(X, yt, yb));
  let lines = stroke(q.gone.map(go), GONE, 0.9, 0.4) + stroke([...q.thinGo, ...q.alts.flatMap((x) => [x.main, ...x.thin])].map(go), GO, 0.9, 0.55) + stroke(q.thinBack.map(back), BACK, 0.9, 0.5);
  lines += stroke([[[X.a, yt], [X.b, yt]]], GONE, 1) + stroke([[[X.a, yb], [X.b, yb]]], INK, 2.4);
  const thick = [], put = [], base = yb - 7;
  if (q.state === "ok") {
    const g = go(q.main), b = back(q.last);
    thick.push(g, b);
    lines += stroke([g, b], WHITE, w + 2) + stroke([[g[1], b[0]]], INK, w - 1.4) + stroke([g], GO, w) + stroke([b], BACK, w);
  } else if (q.state === "oneway") {
    const g = go(q.main), b = q.last && back(q.last);
    thick.push(g, ...(b ? [b] : []));
    lines += (b ? edged(b, MISS, w - 1, 2) : "") + edged(g, GO, w, 2);
  } else if (q.late) { thick.push(go(q.late)); lines += edged(go(q.late), MISS, w - 1, 2); }
  s += X.t0 === 5 || X.t1 === 24 ? `<svg x="${f1(X.a)}" width="${f1(X.b - X.a)}" height="${height + 2 * pad}" viewBox="${f1(X.a)} 0 ${f1(X.b - X.a)} ${height + 2 * pad}">${lines}</svg>` : lines;

  // 太い線が、文字の高さの間で占める横の幅（寝た線ほど、太さの分が横に広がる）
  const busy = thick.map(([[x0, y0], [x1, y1]]) => {
    const [a, b] = [base - size * 0.76 - 2, base + 2].map((y) => x0 + (y - y0) / (y1 - y0) * (x1 - x0)).sort((p, r) => p - r), cap = w / 2 + 1, side = cap * Math.hypot(x1 - x0, y1 - y0) / height;
    return [Math.max(a - side, Math.min(x0, x1) - cap), Math.min(b + side, Math.max(x0, x1) + cap)];
  });
  // spots は置く場所の候補（よい順）。どこにも入らなければ 14px に縮めて、もう一度探す
  const label = (words, c, spots) => {
    for (const z of [size, 14]) {
      const n = wide(words, z, true), x = spots(n).find((v) => v >= Math.min(X.a, 16) && v + n <= width - (phone ? 16 : 0) && clear(busy, v, n, 1) && clear(put, v, n, 6));
      if (x === undefined) continue;
      put.push([x, x + n]);
      s += text(x + n / 2, base, words, z, c, { bold: true, anchor: "middle", halo: 5 });
      return true;
    }
    return false;
  };
  if (q.state === "ok" || (q.state === "oneway" && t === null)) {
    const g = busy[0], b = busy[1], sides = (n) => (phone && t !== null ? [b[0] - 4 - n, b[1] + 4] : [b[1] + 4, b[0] - 4 - n]);
    if (t === null) label(fmt(q.main[0]), GO, (n) => [g[0] - 4 - n, g[1] + 4]);
    else if (q.long) {
      // スマホは決めた時刻の左（右に朱の時刻の場所を残すため、縮めてでも左）。PC は着いた所の右
      const words = `${fmt(q.main[1])} 着`, before = (n) => X(t) - 6 - n, after = () => X(q.main[1]) + 8;
      if (!phone || !label(words, GO, (n) => [before(n)])) label(words, GO, (n) => [after(), before(n)]);
    }
    if (q.state === "ok" && (t === null || q.long)) label(fmt(q.last[0]), BACK, sides);      // 時刻を決めて往復できない院は、行の文に理由と時刻がある
  }
  if (word) label(word, INK, (n) => [15.5, 12, 18, 9].map((h) => X(h * 3600) - n / 2));
  if (t !== null && !phone) s += `<path d="M${f1(X(t))} 0V${height + 2 * pad}" stroke="${INK}" stroke-width="2"/>`;
  return `<svg width="${width}" height="${height + 2 * pad}" viewBox="0 0 ${width} ${height + 2 * pad}" aria-hidden="true" style="display:block;overflow:visible;font-family:inherit;forced-color-adjust:none">${s}</svg>`;
}
