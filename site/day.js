// 試し A（11/23）：時刻表（data/tt.json を now.js の prepTT で整えた T）だけから、家 1 軒の一日の値を出す。
// 出すのは calc.js の compose と同じ a・d・go（受付の終わりごと）・a1・d1・go1・歩いて行けるか。data/h/*.json も、
// base.json の表の値（hospitals[].a・d・go・a1・d1・go1）も読まない。base から読むのは前提・停留所・家の側の標柱・
// 病院の位置・near・受付の枠だけ。確かめは tests/js_day_check.mjs（compose と家 150 × 67 院で比べる）。ブラウザでもノードでも動く。
//
// 決まりは scripts/home_tables.py と同じ（家の側も病院の側も隣の停留所へ歩かない・乗り物どうしの間の歩きは 1 回・
// 乗り換えの余裕は T.slack、乗り換えなしは NO_TRANSFER・帰りの締め切りは END_OF_DAY）。表は標柱 s ごとに流して
// 家の標柱で合わせるが、ここでは家の標柱をまとめて 1 回で流す。CSA は出発地・行き先を増やすと標柱ごとの答えの
// min（前向き）・max（逆向き）になるので、合わせた値は同じになる。違うのは次の 2 か所で、その分だけ流し直す。
//   a・a1：標柱 s から流すとき、s に乗り物で戻って着くのは数えない（csa.Forward.direct の "src"）。まとめて流すと
//          別の標柱 s の値と区別がつかないので、着いた時刻を決めた出発地の標柱（vlab）を持ち、病院の近くの停留所 x が
//          家の標柱で、その時刻を決めたのが x 自身なら、x を除いた家の標柱から流し直す。
//   go・go1：家の標柱 s が病院の近くの停留所でもあるときは、行き先から s を抜いて流し直す（home_tables の own）。

import { INF, NO_TRANSFER } from "./now.js";
import { distM, homeStops, hm } from "./calc.js";

const NEG = -INF;          // csa.py の -INF と同じ値
const WEEKDAYS = ["月", "火", "水", "木", "金"];

function upperBound(a, x) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}

// 逆向きの走査で使い回す配列と、時刻表の性質（全区間で着 ≥ 発なら、行き先の締め切りより後に出る区間は飛ばせる）
const WS = new WeakMap();
function workspace(T) {
  let W = WS.get(T);
  if (!W) {
    let arrGeDep = true;
    for (let i = 0; i < T.n; i++) if (T.arr[i] < T.dep[i]) { arrGeDep = false; break; }
    W = {
      arrGeDep,
      need: new Float64Array(T.ns), board: new Float64Array(T.ns), ok: new Uint8Array(T.ntrips),
      watchW: new Float64Array(T.ns).fill(-1),
    };
    WS.set(T, W);
  }
  return W;
}

// 前向き：srcs の標柱に t0 に立っていて、その標柱で直接乗る（csa.forward の walk_from_sources=False）。
// veh[x] は乗り物で x に着く最も早い時刻、vlab[x] はその時刻を決めた出発地の標柱（その標柱から流しても同じ時刻に着ける）
function forwardLabeled(T, srcs, t0, slack) {
  const { n, ns, dep, arr, from, to, trip, flags, footStart, footTo, footW } = T;
  const ready = new Float64Array(ns).fill(INF), veh = new Float64Array(ns).fill(INF);
  const rlab = new Int32Array(ns).fill(-1), vlab = new Int32Array(ns).fill(-1), tlab = new Int32Array(T.ntrips).fill(-1);
  for (const s of srcs) if (t0 < ready[s]) { ready[s] = t0; rlab[s] = s; }
  for (let i = 0; i < n; i++) {
    const tr = trip[i];
    if (tlab[tr] < 0) {
      if (!((flags[i] & 1) && ready[from[i]] <= dep[i])) continue;
      tlab[tr] = rlab[from[i]];
    }
    const c = to[i], a = arr[i];
    if ((flags[i] & 2) && a < veh[c]) {
      const L = tlab[tr];
      veh[c] = a; vlab[c] = L;
      if (a + slack < ready[c]) { ready[c] = a + slack; rlab[c] = L; }
      for (let k = footStart[c]; k < footStart[c + 1]; k++) {
        const y = footTo[k], v = a + footW[k] + slack;
        if (v < ready[y]) { ready[y] = v; rlab[y] = L; }
      }
    }
  }
  return { veh, vlab };
}

// 逆向き：csa.latest（walk_from_targets=False・walk_to_board=False・walk_only=False）と同じ。tgt は [[停留所, 締め切り], ...]。
// watch が null なら、各停留所で乗る便の最も遅い出発（board、無ければ NEG。使い回しの配列なので次に流す前に読む）を返す。
// watch が [[停留所, 歩く秒], ...] なら max(board[s] − 歩く秒)（無ければ null）を返し、それ以上よくならない所で打ち切る
// （降順の走査で board[s] は最初に決まった値から変わらず、後に決まる値は今の区間の発車時刻以下のため）
function latestScan(T, W, tgt, slack, watch, cnt) {
  const { dep, arr, from, to, trip, flags, footStart, footTo, footW } = T;
  const { need, board, ok, watchW } = W;
  cnt.rev++;
  need.fill(NEG); board.fill(NEG); ok.fill(0);
  let hi = NEG;
  for (const [s, t] of tgt) { if (t > need[s]) need[s] = t; if (t > hi) hi = t; }
  let left = 0, minW = INF, best = NEG;
  if (watch) {
    for (const [s, w] of watch) { watchW[s] = w; left++; if (w < minW) minW = w; }
    if (!left) return null;
  }
  let i = W.arrGeDep ? upperBound(dep, hi) - 1 : T.n - 1;
  for (; i >= 0; i--) {
    if (watch && best > NEG && dep[i] - minW <= best) break;
    const tr = trip[i];
    if (!ok[tr]) {
      if (!((flags[i] & 2) && arr[i] <= need[to[i]])) continue;
      ok[tr] = 1;
    }
    const f = from[i], d = dep[i];
    if (!(flags[i] & 1) || d <= board[f]) continue;
    board[f] = d;
    const t = d - slack;
    if (t > need[f]) need[f] = t;
    for (let k = footStart[f]; k < footStart[f + 1]; k++) {
      const y = footTo[k], v = t - footW[k];
      if (v > need[y]) need[y] = v;
    }
    if (watch && watchW[f] >= 0) {
      if (d - watchW[f] > best) best = d - watchW[f];
      if (--left === 0) break;
    }
  }
  if (!watch) return board;
  for (const [s] of watch) watchW[s] = -1;
  return best > NEG ? best : null;
}

// 病院ごとの受付の終わり（月〜金の枠の終わりの集合、昇順）。停留所が無い病院は空（home_tables と同じ）
export function windowEnds(h, days = WEEKDAYS) {
  if (!h.near.length) return [];
  return [...new Set(days.flatMap((d) => (h.windows[d] || []).map((w) => w[1])))].sort();
}

// a（a1）：家の標柱に 0 時に立って、病院の近くの停留所 x で乗り物から降りて歩く最も早い時刻（x が乗った標柱そのものなら数えない）
function arrivals(T, base, hs, slack, cnt) {
  const srcs = hs.map(([, s]) => s);
  const home = new Set(srcs);
  cnt.fwd++;
  const fw = forwardLabeled(T, srcs, 0, slack);
  const redo = new Map();
  const vehNotFrom = (x) => {   // x 以外の家の標柱から流したときの、x に乗り物で着く最も早い時刻
    if (!home.has(x) || fw.vlab[x] !== x) return fw.veh[x];
    if (!redo.has(x)) {
      const others = srcs.filter((s) => s !== x);
      if (others.length) cnt.fwdRedo++;
      redo.set(x, others.length ? forwardLabeled(T, others, 0, slack).veh[x] : INF);
    }
    return redo.get(x);
  };
  return base.hospitals.map((h) => {
    let best = INF;
    for (const [x, w] of h.near) {
      if (fw.veh[x] >= INF) continue;
      const v = vehNotFrom(x);
      if (v < INF && v + w < best) best = v + w;
    }
    return best < INF ? best : null;
  });
}

// d（d1）：病院の近くの停留所 x で直接乗り、家の標柱で直接降りて END_OF_DAY までに着く、x を出る最も遅い時刻 − 病院から x まで歩く秒
function departures(T, W, base, hs, slack, endOfDay, cnt) {
  if (!hs.length) return base.hospitals.map(() => null);
  const board = latestScan(T, W, hs.map(([, s]) => [s, endOfDay]), slack, null, cnt);
  return base.hospitals.map((h) => {
    let best = null;
    for (const [x, w] of h.near) if (board[x] > NEG && (best === null || board[x] - w > best)) best = board[x] - w;
    return best;
  });
}

// go（go1）：受付の終わり E に間に合う（病院の近くの停留所 x に E − 歩く秒 までに直接降りる）、家を出る最も遅い時刻
function leaveBy(T, W, h, hs, E, slack, cnt) {
  const nearSet = new Set(h.near.map(([x]) => x));
  const tg = h.near.map(([x, w]) => [x, E - w]);
  const main = hs.filter(([, s]) => !nearSet.has(s)).map(([, s, w]) => [s, w]);
  let v = main.length ? latestScan(T, W, tg, slack, main, cnt) : null;
  for (const [, s, w] of hs) {
    if (!nearSet.has(s)) continue;
    const t2 = tg.filter(([x]) => x !== s);   // 行き先から s を抜いて流し直す（s で乗って一周し s に戻る便を数えない）
    if (!t2.length) continue;
    cnt.revRedo++;
    const b = latestScan(T, W, t2, slack, [[s, w]], cnt);
    if (b !== null && (v === null || b > v)) v = b;
  }
  return v;
}

// 家の標柱 hs（calc.homeStops）と家の位置から、病院ごとに compose と同じ値を出す。passes は流した CSA の回数
export function dayValues(T, base, hs, lat, lon) {
  const asm = base.assumptions;
  const endOfDay = asm.end_of_day_s ?? 108000;
  const days = base.weekdays || WEEKDAYS;
  const W = workspace(T);
  const cnt = { fwd: 0, fwdRedo: 0, rev: 0, revRedo: 0 };
  const A = arrivals(T, base, hs, T.slack, cnt), A1 = arrivals(T, base, hs, NO_TRANSFER, cnt);
  const D = departures(T, W, base, hs, T.slack, endOfDay, cnt), D1 = departures(T, W, base, hs, NO_TRANSFER, endOfDay, cnt);
  const hospitals = base.hospitals.map((h, k) => {
    const m = distM(lat, lon, h.lat, h.lon);
    const go = {}, go1 = {};
    for (const end of windowEnds(h, days)) {
      const E = hm(end);
      go[end] = leaveBy(T, W, h, hs, E, T.slack, cnt);
      go1[end] = leaveBy(T, W, h, hs, E, NO_TRANSFER, cnt);
    }
    return { m, walkable: m <= asm.home_m, no_stop: h.near.length === 0, a: A[k], d: D[k], go, a1: A1[k], d1: D1[k], go1 };
  });
  return { stops: hs, hospitals, passes: cnt };
}

// compose(base, lat, lon) と同じ形で返す（表の代わりに時刻表から）
export function composeTT(T, base, lat, lon) {
  return dayValues(T, base, homeStops(base, lat, lon), lat, lon);
}
