// 地図の上に描く物（つなぎの線・行きと帰りの経路・名前）と、地図の合わせ方。DOM と Leaflet には触らず、渡した値から文字列か数を返す。
// 座標はどれも、地図の入れ物の左上を 0 とした px（latLngToContainerPoint の答え）。合わせ方の 3 つだけは [緯度, 経度] を受け取り、
// setView に渡す { lat, lon, zoom } を返す（zoomSnap: 0 が前提）。phone は、図を地図の下に置く縦の並びのとき。
// 重ねる順（下から）：つなぎの線・経路・病院の印・乗り換えの長円・names.map・右端の白いぼかし・names.leaders・家と開いた病院の印・names.top
import { distM } from "./calc.js";
import { split2 } from "./words.js";

const INK = "#121C2B", TOWN = "#4F6380", ROUTE = { go: "#1660C4", back: "#C2410C", miss: "#7A879B" };
const ROUND = ["乗り換えなしで往復", "乗り換えれば往復"], RARE = ["滞在が短ければ", "片道だけ", "行けない", "見つからない", "受付は終わり"];
// 印の重なりは、往復できるほうを上にする
const STACK = ["位置の情報なし", "受付なし", "停留所が遠い", "受付は終わり", "見つからない", "行けない", "片道だけ", "滞在が短ければ", "乗り換えれば往復", "乗り換えなしで往復", "歩いて行ける"];
const HOUSE_H = 43, PIN_R = 19, EDGE_X = 13;   // 家の印の高さ・開いた病院の印の半径（PC）と、スマホで線が下りる縁の幅

const f1 = (v) => String(+v.toFixed(1));
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const poly = (p) => "M" + p.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L");
const stroke = (d, c, w) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${f1(w)}" stroke-linejoin="round" stroke-linecap="round"/>`;
const text = (x, y, s, size, c, anchor, weight, halo) => `<text x="${f1(x)}" y="${f1(y)}" font-size="${size}" fill="${c}" text-anchor="${anchor}" font-weight="${weight}" stroke="#fff" stroke-width="${halo}" stroke-linejoin="round" paint-order="stroke">${esc(s)}</text>`;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

// 縮尺ごとの寸法（px）：印の半径・経路の太さ・開いた病院の印の半径・乗り換えの長円の半径・家の印の倍率
export function sizes(zoom, phone, first = false) {
  if (first) return phone ? { mark: 6.5, route: 5.5, pin: 13 } : { mark: 8.5, route: 8, pin: 17 };   // 最初の画面の見本（家の印はボタンの中）
  const far = zoom < 11.4;   // 広い範囲を小さく見せるスマホでは、印と線が地図を埋めないように細くする
  return phone ? { mark: far ? 6 : 8, route: far ? 4.6 : 6, pin: 14, transfer: 5, house: 0.95 } : { mark: 11, route: 8.5, pin: PIN_R, transfer: 6.5, house: 1.3 };
}

// 家の印。底の真ん中が本当の場所
export function house([x, y], k) {
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${k})"><path d="M0 -33L20 -15H14V2H-14V-15H-20z" fill="${INK}" stroke="#fff" stroke-width="3.4" stroke-linejoin="round" paint-order="stroke"/><path d="M-4.5 2V-9H4.5V2z" fill="#fff"/></g>`;
}

// ---------- 地図の合わせ方 ----------
const WORLD = 256 * 2 ** 13;   // ズーム 13 の地球 1 周の px。倍率 k は、ズーム 13 を 1 とする
const toPx = ([la, lo]) => [(lo + 180) / 360 * WORLD, (1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) / 2 * WORLD];
const span = (v) => [Math.min(...v), Math.max(...v)];
function viewAt(x, y, k) {   // 窓の真ん中（ズーム 13 の px）と倍率から
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / WORLD))) * 180 / Math.PI, lon: x / WORLD * 360 - 180, zoom: 13 + Math.log2(k) };
}

// 病院を開いた PC。病院が家より北なら、2 つの印の縦の差が図の高さ（yHosp〜yHome）と同じになる縮尺にする（つなぎの線がまっすぐになる）。
// その縮尺で経路が入らないか、病院が南なら、経路が全部入る縮尺で、2 つの印の真ん中を図の真ん中へ寄せる。右は線の曲がる場所として空ける
// foot＝家の線の下に空けておく高さ
export function fitOpen({ home, hosp, pts, width: w, height: h, yHosp, yHome, foot = 8 }) {
  const left = 90, right = 190, P = [...pts, home, hosp].map(toPx), hy = toPx(home)[1], sy = toPx(hosp)[1];
  const [x0, x1] = span(P.map((p) => p[0])), [y0, y1] = span(P.map((p) => p[1]));
  const cx = (k) => (x0 + x1) / 2 + (w - left - (w - right)) / 2 / k;
  const k1 = (yHome - yHosp) / (hy - sy);
  if (hy > sy && k1 >= 0.36 && k1 <= 2 && (y0 - hy) * k1 + yHome >= 46 && (y1 - hy) * k1 + yHome <= h - foot && (x1 - x0) * k1 <= w - left - right) {
    return viewAt(cx(k1), hy + (h / 2 - yHome) / k1, k1);
  }
  // 家が北のときは、家の印を拡大・縮小のボタンより下に、経路の全部を家の線より上に置く
  const top = hy > sy ? 46 : 150, low = hy > sy ? h - 46 : yHome - 50;
  const k = Math.min(2, (w - left - right) / (x1 - x0), (low - top) / (y1 - y0 + 1));
  let vy = Math.min(Math.max((hy + sy) / 2 - (yHosp + yHome) / 2 / k, y1 - low / k), y0 - top / k);
  // 印と図の線の高さがわずかに違うと、つなぐ線に小さな段ができる。6px までなら窓のほうを動かしてそろえる
  const off = [(hy - vy) * k - yHome, (sy - vy) * k - yHosp].find((v) => Math.abs(v) <= 6);
  if (off) vy += off / k;
  return viewAt(cx(k), vy + h / 2 / k, k);
}

// 最初の画面の PC。開いた病院の窓を、ほかの見本の家（homes）も入る所まで右へずらす（経路の右の空きは残す）
export function fitStart({ homes, ...o }) {
  const v = fitOpen({ ...o, foot: -14 }), k = 2 ** (v.zoom - 13), [cx, cy] = toPx([v.lat, v.lon]), at = (p) => { const [x, y] = toPx(p); return [(x - cx) * k + o.width / 2, (y - cy) * k + o.height / 2]; };   // 家は地図の下の端。家のすぐ南の停留所は切れてよい
  const room = o.width - 190 - Math.max(...[...o.pts, o.home, o.hosp].map((p) => at(p)[0]));
  const need = homes.map(at).filter(([, y]) => y > 20 && y <= o.height).map(([x]) => 70 - x).filter((d) => d <= room);
  return viewAt(cx - Math.max(0, ...need) / k, cy, k);
}
// 最初の画面の PC の、図の高さの上限。図の高さで縮尺が決まるので、北にあるほかの見本の家が地図（高さ height）に入る高さにする。
// 図が 130px より低くなるほど遠い家は入れない（縁に向きを出す）
export function startHeight({ home, hosp, homes, height }) {
  const north = (p) => toPx(home)[1] - toPx(p)[1];
  return Math.min(200, ...homes.map((p) => (height - 38) * north(hosp) / north(p)).filter((v) => v >= 130));
}

// 病院を開いたスマホ。家・病院・経路の全部を入れる。線は左右の縁を回るので、まっすぐにする条件は無い
export function fitPhone({ home, hosp, pts, width: w, height: h }) {
  const side = 34, top = 40, bottom = 26, P = [...pts, home, hosp].map(toPx);
  const [x0, x1] = span(P.map((p) => p[0])), [y0, y1] = span(P.map((p) => p[1]));
  const k = Math.min(1, (w - 2 * side) / (x1 - x0 + 0.01), (h - top - bottom) / (y1 - y0 + 0.01));
  return viewAt((x0 + x1) / 2, (y0 + y1) / 2 + (bottom - top) / 2 / k, k);
}

// 家を決めた後の一覧。家と往復できる病院を近い順に入れ、倍率が下限を割る手前で止める（近い 5 院だけは割っても入れる）。
// hs は [{ lat, lon, kind }]。kind は 1 日のうちの判定（時刻を決めた後の判定を渡すと、つまみを動かすたびに地図が動く）
export function fitList({ home, hs, width: w, height, phone }) {
  const byNear = hs.filter((q) => q.lat && q.lon).map((q) => ({ ...q, m: distM(...home, q.lat, q.lon) })).sort((a, b) => a.m - b.m);
  const ok = byNear.filter((q) => ROUND.includes(q.kind)), use = ok.length ? ok : byNear.slice(0, 20);
  const P = use.length ? use.map((q) => toPx([q.lat, q.lon])) : [toPx(home)], [hx, hy] = toPx(home);
  const [lonMin, lonMax] = span(use.map((q) => q.lon)), side = lonMin < home[1] && home[1] < lonMax ? 5 : 14;   // 家がいちばん端なら、家の印が切れない余白
  const [r, kmin, step, left, right, top, h] = phone ? [8, 0.33, 0, side, side, 4, height - 10] : [11, 0.62, 40, 24, 24, 6, height];
  const boxes = phone ? [] : [[24, 18, 70, 110], [w - 236, h - 54, w, h]];   // 拡大・縮小のボタンと「家を出る時刻を決める」
  const x0 = left + r, x1 = w - right - r, y0 = top + r, y1 = h - r - 6;     // 印の中心を置ける範囲
  const per = (a, b) => (b > 0 ? a / b : Infinity);
  const lim = (n) => {
    const S = P.slice(0, n), xs = span([hx, ...S.map((p) => p[0])]), ys = span(S.map((p) => p[1]));
    return { S, xs, ys, k: Math.min(1.1, per(x1 - x0, xs[1] - xs[0]), per(y1 - y0, ys[1] - ys[0]), per(h - y0, hy - ys[0]), per(y1 - top - 44, ys[1] - hy)) };
  };
  let n = Math.min(5, P.length);
  while (n < P.length && lim(n + 1).k >= kmin) n++;
  const { S, xs, ys, k: k0 } = lim(n);
  let best = null;
  for (let i = 0, k = k0; i < 14 && !(best && best.bad === 0); i++, k *= 0.98) {
    const ax = x0 - xs[0] * k, bx = x1 - xs[1] * k, ay = y0 - ys[0] * k, by = Math.min(y1 - ys[1] * k, h - hy * k), cx = (ax + bx) / 2;
    for (let a = 0; a < (by > ay ? 7 : 1); a++) {
      const oy = by - a * (by - ay) / 6, gap = h - hy * k - oy;
      for (let b = 0; b < 17; b++) {
        const ox = cx + ((b + 1) >> 1) * (b % 2 ? 1 : -1) * (bx - ax) / 16;
        let bad = gap > 0.6 && gap < step ? 1 : 0;   // 家から線までの短い段は作らない
        for (const p of S) for (const q of boxes) bad += gapTo(q, p[0] * k + ox, p[1] * k + oy) < r + 3;
        const far = Math.abs(ox - cx) + 0.5 * (by - oy);
        if (!best || bad < best.bad || (bad === best.bad && far < best.far)) best = { bad, far, ox, oy, k };
      }
    }
  }
  return viewAt((w / 2 - best.ox) / best.k, (height / 2 - best.oy) / best.k, best.k);
}

// ---------- 家と病院から図へ出る線 ----------
// 戻り値の home・hosp は path の d、pts は同じ道すじの点の列（placeNames が避ける）。利用者が地図を動かして印が窓の外へ出たら、
// 線は窓のいちばん近い縁から出す
const inside = ([x, y], w, h) => [clamp(x, 0, w), clamp(y, 0, h)];

// 縦と横だけの折れ線を、角の丸み 12px でつなぐ（短い区間では丸みを半分まで小さくする）
function rounded(points) {
  const P = points.filter((q, i) => !i || Math.hypot(q[0] - points[i - 1][0], q[1] - points[i - 1][1]) > 0.6);
  const len = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  const go = (a, b, k) => [a[0] + (b[0] - a[0]) * k / len(a, b), a[1] + (b[1] - a[1]) * k / len(a, b)];
  let o = `M${f1(P[0][0])} ${f1(P[0][1])}`;
  for (let i = 1; i < P.length - 1; i++) {
    const [a, b, c] = [P[i - 1], P[i], P[i + 1]];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) continue;
    const q = Math.min(12, len(a, b) / 2, len(b, c) / 2);
    o += `L${go(b, a, q).map(f1).join(" ")}Q${b.map(f1).join(" ")} ${go(b, c, q).map(f1).join(" ")}`;
  }
  return o + `L${P.at(-1).map(f1).join(" ")}`;
}

const STRAIGHT = 1.5;   // 印と図の線の高さの差がこれ未満なら、まっすぐ引く（Leaflet は印の位置を px の整数に丸めるので、合わせても 1px ずれる）

// PC。印から横へ出て、病院は図の 60px 左、家は 214px 左で図の高さへ移る。家が北なら、家の線は左の縁を下りて地図の下を通る。
// 家と病院がほぼ同じ高さで線が相手の印に当たるときは、病院の線は家の屋根の上を、家の線は病院の印の下を通す。chart は図の線の左の端
export function link({ home, hosp, chart: { xHome, yHome, xHosp, yHosp }, width, height }) {
  const [hx, hy] = inside(home, width, height), [sx, sy] = inside(hosp, width, height);
  const xs = clamp(sx, xHosp - 60, xHosp), xh = clamp(hx + 60, xHome - 214, xHome), level = Math.abs(sy - hy) < PIN_R + 9;
  const S = sx < hx && sy > hy - HOUSE_H - 8 && sy < hy + 12 ? [[sx, sy], [sx, hy - HOUSE_H - 16], [xs, hy - HOUSE_H - 16], [xs, yHosp], [xHosp, yHosp]]
    : Math.abs(sy - yHosp) < STRAIGHT ? [[sx, yHosp], [xHosp, yHosp]] : [[sx, sy], [xs, sy], [xs, yHosp], [xHosp, yHosp]];
  const H = hy < sy && !(sx < hx && level) ? [[hx, hy], [12, hy], [12, yHome], [xHome, yHome]]
    : Math.abs(hy - yHome) < STRAIGHT ? [[hx, yHome], [xHome, yHome]]
      : sx > hx && level ? [[hx, hy], [hx, sy + PIN_R + 16], [xh, sy + PIN_R + 16], [xh, yHome], [xHome, yHome]]
        : [[hx, hy], [xh, hy], [xh, yHome], [xHome, yHome]];
  return { home: rounded(H), hosp: rounded(S), pts: [H, S] };
}

// スマホ。家の線は左の縁、病院の線は右の縁を下りて、地図の下の図へ
export function drops({ home, hosp, chart: { xHome, yHome, xHosp, yHosp }, width, height }) {
  const [hx, hy] = inside(home, width, height), [sx, sy] = inside(hosp, width, height), right = width - EDGE_X;
  const H = [[hx, hy]], S = [[sx, sy]];
  if (sx < hx && sy > hy - 44 && sy < hy + 20) { S.push([sx, hy - 42]); H.push([hx, Math.max(hy, sy) + 24]); }
  S.push([right, S.at(-1)[1]], [right, yHosp], [xHosp, yHosp]);
  H.push([EDGE_X, H.at(-1)[1]], [EDGE_X, yHome], [xHome, yHome]);
  return { home: rounded(H), hosp: rounded(S), pts: [H, S] };
}

// 一覧の画面の、家からつまみの段の線（高さ y、右の端 x1）まで。スマホは左の縁を下りる。PC は、病院の印（marks）にいちばん掛からない所を下りる
export function listDrop({ home, y, x1, width, height, marks, phone }) {
  const [hx, hy] = inside(home, width, height), at = (m) => [[hx, hy], [m, hy], [m, y], [x1, y]];
  if (y - hy < STRAIGHT) return { home: rounded([[hx, y], [x1, y]]), pts: [[[hx, y], [x1, y]]] };
  let best = { c: Infinity, m: EDGE_X };
  const tryAt = (m) => {
    const q = at(m).slice(0, 3).concat([[width, y]]);
    let c = Math.abs(m - hx) + (m === hx ? 0 : 30);
    for (const { x, y: my, r } of marks) {
      if (q.some((a, i) => i && hits([Math.min(a[0], q[i - 1][0]), Math.min(a[1], q[i - 1][1]), Math.max(a[0], q[i - 1][0]), Math.max(a[1], q[i - 1][1])], [x - r - 4, my - r - 4, x + r + 4, my + r + 4]))) c += 40;
    }
    if (c < best.c) best = { c, m };
  };
  if (!phone) {
    tryAt(hx);
    for (let v = 48; v < 260; v += 6) for (const m of [hx + v, hx - v]) if (m > 20 && m < width - 40) tryAt(m);
  }
  return { home: rounded(at(best.m)), pts: [at(best.m)] };
}

// ---------- 行きと帰りの経路 ----------
// 点を間引く（tol px より離れない）
function thin(p, tol) {
  const keep = new Uint8Array(p.length), stack = [[0, p.length - 1]];
  keep[0] = keep[p.length - 1] = 1;
  while (stack.length) {
    const [i, j] = stack.pop(), [ax, ay] = p[i], dx = p[j][0] - ax, dy = p[j][1] - ay, L = dx * dx + dy * dy;
    let far = tol, k = -1;
    for (let m = i + 1; m < j; m++) {
      const x = p[m][0] - ax, y = p[m][1] - ay, u = L ? clamp((x * dx + y * dy) / L, 0, 1) : 0, e = Math.hypot(x - u * dx, y - u * dy);
      if (e > far) { far = e; k = m; }
    }
    if (k > 0) { keep[k] = 1; stack.push([i, k], [k, j]); }
  }
  return p.filter((_, i) => keep[i]);
}

// 始まりか終わりが印の中（c から r 以内）なら、印の中を回る分を切り、印の中心へまっすぐつなぐ
function trim(p, [c, r]) {
  const near = (q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < r, half = p.length >> 1;
  if (near(p[0])) return [c, ...p.slice(p.slice(0, half + 1).findLastIndex(near) + 1)];
  if (near(p.at(-1))) return [...p.slice(0, half + p.slice(half).findIndex(near)), c];
  return p;
}

// 進む向きの左へ w px ずらす（車は左側を走る。行きと帰りが同じ道でも並んで見える）
function shift(p, w) {
  const q = p.filter((a, i) => !i || Math.hypot(a[0] - p[i - 1][0], a[1] - p[i - 1][1]) > 0.5);
  if (q.length < 2) return q;
  const n = q.slice(1).map((b, i) => { const a = q[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[1] - a[1]) / L, -(b[0] - a[0]) / L]; });
  const by = (a, [x, y], k) => [a[0] + x * k, a[1] + y * k], out = [by(q[0], n[0], w)];
  for (let i = 1; i < q.length - 1; i++) {
    const m = [n[i - 1][0] + n[i][0], n[i - 1][1] + n[i][1]], L = Math.hypot(...m);
    if (L < 0.5) out.push(by(q[i], n[i - 1], w), by(q[i], n[i], w));   // 折り返し
    else out.push(by(q[i], m, Math.min(2, 2 / (L * L)) * w));
  }
  return [...out, by(q.at(-1), n.at(-1), w)];
}

// 線の中の、進む向きの印
function chevrons(p, step, r) {
  let o = "", run = 0, next = step * 0.6;
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), deg = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI);
    for (; L && run + L >= next; next += step) {
      const t = (next - run) / L;
      o += `<path transform="translate(${f1(a[0] + (b[0] - a[0]) * t)} ${f1(a[1] + (b[1] - a[1]) * t)}) rotate(${deg})" d="M${f1(-r / 2)} ${f1(-r)}L${f1(r * 0.6)} 0L${f1(-r / 2)} ${f1(r)}"/>`;
    }
    run += L;
  }
  return `<g fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${o}</g>`;
}

// ways＝[{ dir: "back" | "go" | "miss", rides: [{ from, to, pts }] }]（乗る区間だけ、乗る順。from・to は停留所の名、pts は px の点の列。後の物ほど上）。
// 戻り値は { svg, lines（placeNames が避ける点の列）, transfers（[{ a, b, name }]：降りる所・乗る所・降りる停留所の名） }
export function routeLines(ways, { home, hosp, width }) {
  const lines = [], transfers = [];
  for (const { dir, rides } of ways) {
    const own = rides.slice(1).map((r, i) => ({ a: rides[i].pts.at(-1), b: r.pts[0], name: rides[i].to }));
    const ends = [[home, width * 2.6], [hosp, width * 2.6], ...own.flatMap((t) => [[t.a, width * 1.6], [t.b, width * 1.6]])];
    for (const r of rides) lines.push({ dir, p: shift(ends.reduce(trim, thin(r.pts, width / 6)), width * 0.65) });
    transfers.unshift(...own);   // 後の道のり（行き）の名を先に置く
  }
  const svg = lines.map(({ p }) => stroke(poly(p), "#fff", width * 1.7)).join("") + lines.map(({ dir, p }) => stroke(poly(p), ROUTE[dir], width)).join("") +
    lines.map(({ p }) => chevrons(p, width * 7.4, width * 0.36)).join("");
  return { svg, lines: lines.map((l) => l.p), transfers };
}

// 乗り換え：降りる停留所と乗る停留所を結ぶ白い長円
export function transfers(ts, r) {
  const d = ts.map(({ a, b }) => poly([a, [b[0] + 0.1, b[1]]]));
  return d.map((x) => stroke(x, INK, 2 * r + 5)).join("") + d.map((x) => stroke(x, "#fff", 2 * r)).join("");
}

// ---------- 地図に出す印と、窓の外の院 ----------
// hs＝[{ x, y, m（家からの直線 m）, kind, name, … }]。shown は描く順（後の物ほど上）で半径 r が付く。
// open（病院を開いた画面。開いた院は hs に入れない）では縁で切れる印を出さず、fade は右端の白いぼかしの幅（いちばん右の印に掛からない所まで）。
// 一覧では、窓に全体が入らない院を out に向きごとに分ける。数えるのは便で判定した院だけ
export function edges(hs, { width: w, height: h, r, phone, open }) {
  const out = { 東: [], 西: [], 南: [], 北: [] }, shown = [], margin = phone ? 0 : 20;
  for (const q of [...hs].sort((a, b) => STACK.indexOf(a.kind) - STACK.indexOf(b.kind))) {
    if (q.kind === "歩いて行ける" && q.m < 150) continue;   // 家の印の下に隠れる
    if (phone && (q.kind === "停留所が遠い" || q.kind === "受付なし")) continue;
    if (open) {
      if (phone ? q.x > -r && q.x < w + r && q.y > -r && q.y < h + r : q.x > -r && q.x + r <= w - 28 && q.y > r - 3 && q.y < h - r + 3) shown.push({ ...q, r });
      continue;
    }
    const over = [["東", q.x - (w - margin - r)], ["西", r - q.x], ["南", q.y - (h - r)], ["北", r - q.y]].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (over[1] <= 0) shown.push({ ...q, r });
    else if (ROUND.includes(q.kind) || RARE.includes(q.kind)) out[over[0]].push(q);
  }
  return { shown, out, fade: !open ? margin : phone ? 0 : Math.max(24, Math.min(110, ...shown.map((q) => w - q.x - r - 4))) };
}

// 押した点から 22px 以内の印（近い順）。2 つ以上なら、名前を並べて選ばせる
export function nearby(marks, [x, y]) {
  return marks.map((q) => ({ q, d: Math.hypot(q.x - x, q.y - y) })).filter((e) => e.d <= 22).sort((a, b) => a.d - b.d).map((e) => e.q);
}

// ---------- 名前 ----------
const hits = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const gapTo = (b, x, y) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));   // 点から四角までの距離
const textW = (s, size) => [...s].reduce((n, c) => n + size * (c.codePointAt(0) < 0x250 ? 0.6 : 1), 0);    // 文字の幅の推定
const LEFT = { start: 0, middle: 0.5, end: 1 };   // 寄せごとの、文字の左の端までの幅の割合

// 置いた物の場所。名前は、空いている所にだけ置く
class Space {
  constructor(w, h) { this.w = w; this.h = h; this.box = []; }
  block(...b) { this.box.push(b); }
  along(p, r) {
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]], n = Math.max(1, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
      for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n; this.block(x - r, y - r, x + r, y + r); }
    }
  }
  free(b) { return b[0] > 6 && b[1] > 4 && b[2] < this.w - 6 && b[3] < this.h - 4 && !this.box.some((q) => hits(b, q)); }
  // (x, y) から r0〜r1 px の、いちばん近い空き。無ければ null
  near(x, y, w, h, r0, r1) {
    let best = null, d = r1;
    for (let dy = -r1; dy <= r1; dy += 4) for (let dx = -r1 - 60; dx <= r1 + 60; dx += 4) {
      const e = Math.hypot(Math.max(Math.abs(dx) - w / 2, 0), Math.max(Math.abs(dy) - h / 2, 0));
      if (e < r0 || e >= d) continue;
      const b = [x + dx - w / 2, y + dy - h / 2, x + dx + w / 2, y + dy + h / 2];
      if (this.free(b)) { d = e; best = b; }
    }
    return best;
  }
}

const bold = (x, y, s, size, anchor) => text(x, y, s, size, INK, anchor, 700, 5);

// 家と開いた病院の名札。印のまわりの決まった所（tries＝[横, 文字の下端の縦, 寄せ]）→ 2 行に折って印のそば（スマホ）→ 近い空き（1 行、2 行の順）。
// 1 行の幅が max を超える名は、いつも 2 行に折る。
// どこも空いていなければ出さない（印の形と、画面の上の見出しで分かる）。離して置いたら、印から線を引く。戻り値は [線, 文字]
function plate(LB, [x, y], s, size, tries, two, phone, eye, max) {
  const L = textW(s, size), w2 = two && Math.max(...two.map((t) => textW(t, size)));
  const box = ([dx, dy, a]) => [x + dx - L * LEFT[a] - 3, y + dy - size, x + dx + L * (1 - LEFT[a]) + 3, y + dy + 4];
  const fold = (b) => { LB.block(...b); return two.map((t, i) => bold((b[0] + b[2]) / 2, b[1] + size - 1 + (size + 3) * i, t, size, "middle")).join(""); };
  const whole = !two || L <= max, q = whole && tries.find((t) => LB.free(box(t)));
  if (q) { LB.block(...box(q)); return ["", bold(x + q[0], y + q[1], s, size, q[2])]; }
  if (two && (phone || !whole)) {
    const r = phone ? 20 : 28, H = 2 * size + 6;
    const at = [2 - H, 1 - H / 2, 0, -8 - H, 6].flatMap((dy) => [[r, dy], [-r - w2, dy]]).concat([[-w2 / 2, r], [-w2 / 2, 2 - r - H]])
      .map(([dx, dy]) => [x + dx - 3, y + dy, x + dx + w2 + 3, y + dy + H]).find((b) => LB.free(b));
    if (at) return ["", fold(at)];
  }
  const one = whole && LB.near(x, y - 8, L + 4, size * 1.25, 26, 100), g = one || (two && LB.near(x, y - 8, w2 + 4, size * 2.4, 26, 160));
  if (!g) return ["", ""];
  const ey = y - eye, ex = clamp(x, g[0] + 8, g[2] - 8), to = g[3] < ey ? g[3] : g[1], start = (phone ? 18 : 26) / Math.hypot(ex - x, to - ey);
  const d = poly([[x + (ex - x) * start, ey + (to - ey) * start], [ex, to]]);
  const line = gapTo(g, x, ey) > (phone ? 30 : 34) ? stroke(d, "#fff", 5) + stroke(d, INK, 1.7) : "";
  if (!one) return [line, fold(g)];
  LB.block(...g);
  return [line, bold((g[0] + g[2]) / 2, g[1] + size, s, size, "middle")];
}

// 見本の家の名札の場所。homes＝[{ at, w, h, own, small }]（w・h は名札の大きさ、own は結果を出している家、small は own を 2 行にしたときの [幅, 高さ]）、hosp＝見本の病院の印。
// own は家の印のすぐ右（経路や印に掛かれば、左・上・下の順に、掛からない所。どこも掛かれば、2 行の小さい札にして探し直す）、ほかは病院の印・経路・つなぐ線・ほかの名札に重ならない、いちばん近い所。20px より離れたら線でつなぐ。
// 窓の外の家は、その向きの縁に置く。戻り値は [{ left, top, dir（窓の外の向き）, line, boxes（名札と家の印の四角）, two（2 行の小さい札にする） }]
export function samplePlates({ homes, hosp, width: w, height: h, phone, marks, lines, ties, boxes }) {
  const LB = new Space(w, h), hard = new Space(w, h), thin = new Space(w, h), k = phone ? 0.62 : 0.82, block = (b) => { LB.box.push(b); hard.box.push(b); };
  const seen = homes.map(({ at: [x, y] }) => x > 12 && x < w - 12 && y > 24 && y <= h + 1);
  for (const b of boxes) block(b);
  if (hosp) block([hosp[0] - 18, hosp[1] - (phone ? 44 : 34), phone ? w : hosp[0] + 170, hosp[1] + 18]);
  const spot = homes.map(({ at: [x, y], own: o }) => { const r = 20 * (o ? 1.2 : k); return [x - r - 3, y - 1.65 * r - 3, x + r + 3, y + 4]; });
  spot.forEach((b, i) => { if (seen[i]) block(b); });
  for (const { x, y, r } of marks) LB.block(x - r - 1, y - r - 1, x + r + 1, y + r + 1);
  const out = [], put = (i, [left, top], dir = "", line = "") => { const { w: L, h: H } = homes[i], box = [left, top, left + L, top + H]; block([left - 8, top - 8, box[2] + 8, box[3] + 8]); out[i] = { left, top, dir, line, boxes: [box, spot[i]] }; };
  for (const p of lines) LB.along(p, phone ? 7 : 10);
  for (const p of ties) LB.along(p, 6);
  for (const p of [...lines, ...ties]) thin.along(p, 3);   // 線の太さだけ
  const nearby = (i) => {
    const { at, w: L, h: H } = homes[i], x = clamp(at[0], 0, w), y = clamp(at[1], 0, h), [cx, cy, r0] = seen[i] ? [x, y - 14 * k, 21 * k] : [x, y, 0];
    const b = LB.near(cx, cy, L, H, r0, 150) ?? LB.near(cx, cy, L, H, r0, 400) ?? hard.near(cx, cy, L, H, r0, 400) ?? [clamp(cx, 6, w - L - 6), clamp(cy, 4, h - H - 4)];
    if (!seen[i]) return put(i, b, [["東", at[0] - w], ["西", -at[0]], ["南", at[1] - h], ["北", 24 - at[1]]].reduce((p, q) => (q[1] > p[1] ? q : p))[0]);
    const d = poly([[cx, cy], [clamp(cx, b[0] + 8, b[0] + L - 8), clamp(cy, b[1] + 4, b[1] + H - 4)]]), gap = Math.hypot(Math.max(b[0] - cx - 20 * k, cx - 20 * k - b[0] - L, 0), Math.max(b[1] - y, y - 33 * k - b[1] - H, 0));
    put(i, b, "", gap > 20 ? stroke(d, "#fff", 5) + stroke(d, INK, 1.8) : "");
  };
  homes.forEach(({ at: [x, y], own, small }, i) => {
    if (!own || !seen[i]) return;
    const beside = (top, bottom) => {   // top・bottom＝名札の上と下の、字の無い高さ。字が線にも印にも掛からない所だけ
      const { w: L, h: H } = homes[i], d = phone ? 18 : 26, side = Math.max(2, y - H - 1), mid = clamp(x - L / 2, 6, w - L - 6);
      const pins = marks.map((m) => [m.x - m.r, m.y - m.r, m.x + m.r, m.y + m.r]), clear = (list, [p, q]) => !list.some((o) => o !== spot[i] && hits([p, q + top, p + L, q + H - bottom], o));
      return [[x + d, side], [x - d - L, side], [mid, y - (phone ? 34 : 44) - H], [mid, y + 10]].find((b) => b[0] > 4 && b[0] + L < w - 4 && b[1] > 0 && b[1] + H < h && [hard.box, thin.box, pins].every((list) => clear(list, b)));
    };
    const one = beside(7, phone ? 14 : 6);
    if (one) return put(i, one);
    homes[i] = { ...homes[i], w: small[0], h: small[1] };
    const two = beside(0, 4);
    if (two) put(i, two); else nearby(i);
    out[i].two = true;
  });
  homes.forEach((_, i) => { if (!out[i]) nearby(i); });
  return out;
}

// 窓の外の院。その向きの縁に「東の外に 5 院」と三角を、外の院の位置の平均にいちばん近い空きへ置く
const ARROW = { 東: "M0 -5.5l7 5.5l-7 5.5z", 西: "M7 -5.5l-7 5.5l7 5.5z", 南: "M0 -4h11l-5.5 8z", 北: "M0 4h11l-5.5 -8z" };
function outside(LB, dir, list, w, h) {
  const s = `${dir}の外に ${list.length} 院`, L = textW(s, 14), B = [L + 22, 20], side = dir === "東" || dir === "西";
  const mx = list.reduce((a, q) => a + q.x, 0) / list.length, my = list.reduce((a, q) => a + q.y, 0) / list.length;
  let best = null;
  for (const pad of [12, 4, 0, null]) {   // 印から左右 12px・上下 6px 離す。どこも空いていなければ、すき間を詰める
    const tryAt = (x, y, c) => { if ((!best || c < best.c) && (pad === null || LB.free([x - pad, y - pad / 2, x + B[0] + pad, y + B[1] + pad / 2]))) best = { c, x, y }; };
    for (let d = 0; d <= 120; d += 6) {
      if (side) for (let y = 10; y < h - B[1] - 8; y += 4) tryAt(dir === "東" ? w - B[0] - 5 - d : 11 + d, y, Math.abs(y + B[1] / 2 - my) + 2 * d);
      else for (let x = 12; x < w - B[0] - 12; x += 4) tryAt(x, dir === "北" ? 9 + d : h - B[1] - 9 - d, Math.abs(x + B[0] / 2 - mx) + 1e4 * d);
    }
    if (best) break;
  }
  if (!best) return "";   // 地図の入れ物がまだ小さい間
  const { x, y } = best;
  LB.block(x - 2, y, x + B[0] + 2, y + B[1]);
  return `${text(x + (dir === "西" ? 13 : 3), y + 14, s, 14, INK, "start", 700, 5)}<path transform="translate(${f1(x + (dir === "西" ? 0 : L + 10))} ${f1(y + 9)})" d="${ARROW[dir]}" fill="${INK}" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke"/>`;
}

// 地図の名前を全部置く。印・経路・つなぐ線・先に置いた名前に重ならない所にだけ出す。
//   marks・out・fade＝edges() の答え（名を出さない院は name を空に）、lines・transfers＝routeLines()、ties＝link()・drops()・listDrop() の pts
//   home・hosp＝{ at: [x, y], name }（hosp は病院を開いたときだけ）、towns＝[{ x, y, name }]（townNames() の順）、boxes＝ボタンや出典の四角 [左, 上, 右, 下]
//   ask＝「家を出る時刻を決める」を置きたい四角。空いていれば答えの ask が true。timed＝時刻を決めたとき（数の少ない、往復できない院の名を先に置く）
export function placeNames({ width: w, height: h, phone, marks, out, fade, lines = [], transfers = [], ties, home, hosp, towns = [], boxes, ask, timed }) {
  const LB = new Space(w, h), top = [], leaders = [], map = [];
  const shows = ([x, y]) => x > 0 && y > 0 && x <= w && y <= h;
  for (const b of boxes) LB.block(...b);
  for (const { x, y, r, kind } of marks) { const q = kind === "受付なし" ? r / 2 : r - 1; LB.block(x - q, y - q, x + q, y + q); }   // 受付の情報なしは小さい点
  for (const p of lines) LB.along(p, phone ? 6 : 9);
  for (const p of ties) LB.along(p.map(([x, y]) => [Math.min(x, w), Math.min(y, h)]), phone ? 5 : 6);   // 地図の外の分は、縁に寄せて捨てる
  for (const t of transfers) LB.along([t.a, t.b], phone ? 9 : 11);
  const [hx, hy] = home.at, a = phone ? 23 : 32, b = phone ? 20 : 28;
  LB.block(...(phone ? [hx - 20, hy - 32, hx + 20, hy + 8] : [hx - 28, hy - HOUSE_H - 1, hx + 28, hy + 8]));
  if (hosp) { const [sx, sy] = hosp.at, r = phone ? 16 : 22; LB.block(sx - r, sy - r, sx + r, sy + r); }
  const put = (it, size, tries, two, eye) => {
    if (!shows(it.at)) return;
    const [line, words] = plate(LB, it.at, it.name, size, tries, two, phone, eye, phone ? w * 0.56 : 270);
    leaders.push(line); top.push(words);
  };
  if (home.name) put(home, phone ? 16 : 18, phone
    ? [[a, -10, "start"], [a, -2, "start"], [a, 3, "start"], [-a, -10, "end"], [a, 24, "start"], [-a, 24, "end"], [-a, 5, "end"], [0, -40, "middle"], [0, 34, "middle"], [a, -29, "start"], [-a, -29, "end"]]
    : [[a, -12, "start"], [-a, -12, "end"], [a, 28, "start"], [0, 28, "middle"], [-a, 28, "end"], [0, -52, "middle"], [a, -48, "start"]], null, phone ? 12 : 16);
  if (hosp) {
    put(hosp, phone ? 15 : 18, phone
      ? [[b, -9, "start"], [-b, -9, "end"], [b, 24, "start"], [-b, 24, "end"], [b, 5, "start"], [-b, 5, "end"], [0, -24, "middle"], [0, 34, "middle"], [b, -28, "start"], [-b, -28, "end"]]
      : [[b, -12, "start"], [-b, -12, "end"], [b, 28, "start"], [-b, 28, "end"], [0, -28, "middle"], [0, 42, "middle"], [b, -34, "start"], [-b, -34, "end"], [40, 50, "start"], [-40, 50, "end"], [0, -50, "middle"], [0, 66, "middle"]],
    split2(hosp.name), 0);
  }
  const asked = !!ask && LB.free(ask);
  if (asked) LB.block(...ask);
  // 乗り換えの文字は、行きと帰りの場所が 40px 以内なら 1 つ。置く所が無ければ出さない（乗り方の欄にある）
  const done = [], [ts, r0, r1] = phone ? [14, 10, 80] : [15, 14, 90];
  for (const { a: p, name } of transfers) {
    if (!shows(p) || done.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 40)) continue;
    done.push(p);
    const rows = [name, "で乗り換え"], g = LB.near(...p, Math.max(...rows.map((t) => textW(t, ts))) + 4, ts * 2.4, r0, r1);
    if (g) { LB.block(...g); map.push(...rows.map((t, i) => bold((g[0] + g[2]) / 2, g[1] + ts - 1 + i * (ts + 3), t, ts, "middle"))); }
  }
  for (const [dir, list] of Object.entries(out)) if (list.length) map.push(outside(LB, dir, list, w - fade, h));
  // 病院の名：右・左・下・上の順、1 行で入らなければ 2 行
  const rank = (q) => (timed && RARE.includes(q.kind) ? 0 : 1);
  for (const { x, y, r, name } of marks.filter((q) => q.name && q.kind !== "受付なし").reverse().sort((p, q) => rank(p) - rank(q))) {
    row: for (const rows of [[name], split2(name)]) {
      if (!rows) continue;
      const L = Math.max(...rows.map((t) => textW(t, 14))), H = 16.1 * rows.length;
      for (const [bx, by, anchor] of [[x + r + 3, y - H / 2, "start"], [x - r - 3 - L, y - H / 2, "end"], [x - L / 2, y + r + 1, "middle"], [x - L / 2, y - r - 1 - H, "middle"]]) {
        const g = [bx - 2, by, bx + L + 2, by + H];
        if (!LB.free(g)) continue;
        LB.block(...g);
        map.push(...rows.map((t, i) => text(bx + L * LEFT[anchor], by + 13.3 + i * 16.1, t, 14, INK, anchor, 400, 3.6)));
        break row;
      }
    }
  }
  LB.block(w - fade, 0, w, h);
  const seen = [];
  for (const { x, y, name } of towns) {
    const L = textW(name, 14), g = [x - L / 2 - 2, y - 8, x + L / 2 + 2, y + 8];
    if (seen.some((q) => Math.hypot(x - q[0], y - q[1]) < (phone ? 90 : 100)) || !LB.free(g)) continue;
    seen.push([x, y]); LB.block(...g);
    map.push(text(x, y + 5.3, name, 14, TOWN, "middle", 400, 3.6));
  }
  return { top: top.join(""), leaders: leaders.join(""), map: map.join(""), ask: asked };
}

// 町の名（data/addr/towns.json の行 [番号, 名, 読み, 緯度, 経度, 大字, 丁目, 小字, …]）。丁目を 1 つにまとめ、丁目の多い順
export function townNames(rows) {
  const by = new Map();
  for (const [, name, , lat, lon, oaza, , koaza] of rows) {
    if (lat === null) continue;
    const k = oaza + koaza || name, q = by.get(k) || { name: k, lat: 0, lon: 0, n: 0 };
    q.lat += lat; q.lon += lon; q.n++;
    by.set(k, q);
  }
  return [...by.values()].map((q) => ({ ...q, lat: q.lat / q.n, lon: q.lon / q.n })).sort((a, b) => b.n - a.n || a.name.length - b.name.length);
}
