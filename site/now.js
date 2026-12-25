// 「家を出る時刻」を決めたときの計算（11/20）。家の位置と時刻から、前向きの CSA で病院に最も早く着く時刻を出す。
// 決まりは scripts/csa.py の forward と同じ（家の側は標柱ごとに別に流し、その標柱で直接乗る。隣の標柱へは歩かない）。
// 病院の側も、病院から 500m 以内の停留所で直接降りる（降りてから隣の停留所へ歩いて病院へ向かうのは数えない。csa.Forward.direct、11/22）。
// 確かめは scripts/now_check.py（Python の forward・latest と比べる）と tests/js_now_check.mjs。ブラウザでもノードでも動く。

export const INF = 1e9;
export const NO_TRANSFER = INF; // csa.NO_TRANSFER と同じ：乗り換えの余裕を無限にすると、乗る回数 1 回だけになる

// tt.json（scripts/tt_export.py）を、走査しやすい形にする
export function prepTT(tt) {
  const n = tt.conns.length / 6;
  const dep = new Int32Array(n), arr = new Int32Array(n), from = new Int32Array(n), to = new Int32Array(n);
  const trip = new Int32Array(n), flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = i * 6;
    dep[i] = tt.conns[k]; arr[i] = tt.conns[k + 1]; from[i] = tt.conns[k + 2]; to[i] = tt.conns[k + 3];
    trip[i] = tt.conns[k + 4]; flags[i] = tt.conns[k + 5];
  }
  const ns = tt.stops.length;
  // 徒歩の乗り換え：Python の load と同じ順（transfers の順に a→b、b→a を足す）で、標柱ごとに並べる
  const cnt = new Int32Array(ns + 1);
  for (const [a, b] of tt.foot) { cnt[a + 1]++; cnt[b + 1]++; }
  for (let i = 0; i < ns; i++) cnt[i + 1] += cnt[i];
  const footStart = Int32Array.from(cnt), cur = Int32Array.from(cnt);
  const footTo = new Int32Array(cnt[ns]), footW = new Int32Array(cnt[ns]);
  for (const [a, b, w] of tt.foot) {
    footTo[cur[a]] = b; footW[cur[a]++] = w;
    footTo[cur[b]] = a; footW[cur[b]++] = w;
  }
  // 標柱ごとの、乗れる区間の発車時刻（昇順・重なりなし）。最も遅く出られる時刻を探すのに使う
  const depsAt = new Map();
  for (let i = 0; i < n; i++) {
    if (!(flags[i] & 1)) continue;
    const s = from[i];
    if (!depsAt.has(s)) depsAt.set(s, []);
    const l = depsAt.get(s);
    if (l[l.length - 1] !== dep[i]) l.push(dep[i]);
  }
  return {
    n, ns, dep, arr, from, to, trip, flags, footStart, footTo, footW, depsAt,
    ntrips: tt.trips.length, stops: tt.stops, trips: tt.trips, slack: tt.slack, dates: tt.dates, day: tt.day,
  };
}

function lowerBound(a, x) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

// csa.forward（walk_from_sources=False）と同じ。出発地は 1 つの標柱 src、その時刻 t0 に立っている。
// until を渡すと、それより後に出る区間は見ない（until までに着く時刻だけが要るとき。着く時刻は出る時刻より後なので、until までの答えは変わらない）
export function forward(T, src, t0, slack, until = INF) {
  const { ns, n, dep, arr, from, to, trip, flags, footStart, footTo, footW } = T;
  const arrive = new Float64Array(ns).fill(INF), ready = new Float64Array(ns).fill(INF), veh = new Float64Array(ns).fill(INF);
  // 着いた時刻を決めたもの：0 なし・1 出発地・2 乗り物（parA 乗った区間・parB 降りた区間）・3 歩き（parA 元の標柱・parB 秒）
  const parKind = new Uint8Array(ns), parA = new Int32Array(ns), parB = new Int32Array(ns);
  const pfA = new Int32Array(ns).fill(-1), pfB = new Int32Array(ns).fill(-1); // 歩いて着いた標柱の、歩き出した所に着いた区間
  const pvA = new Int32Array(ns).fill(-1), pvB = new Int32Array(ns).fill(-1); // veh（乗り物で着いた最も早い時刻）を決めた区間（乗った・降りた）
  const boarded = new Int32Array(T.ntrips).fill(-1);
  arrive[src] = t0; ready[src] = t0; parKind[src] = 1;
  // t0 より前に出る区間には乗れない（どの標柱も ready ≥ t0）ので、そこから走査する
  for (let i = lowerBound(dep, t0); i < n; i++) {
    if (dep[i] > until) break;
    const tr = trip[i];
    if (boarded[tr] < 0) {
      if (!((flags[i] & 1) && ready[from[i]] <= dep[i])) continue;
      boarded[tr] = i;
    }
    const c = to[i], a = arr[i];
    if ((flags[i] & 2) && a < veh[c]) {
      veh[c] = a; pvA[c] = boarded[tr]; pvB[c] = i;
      if (a < arrive[c]) { arrive[c] = a; parKind[c] = 2; parA[c] = boarded[tr]; parB[c] = i; }
      if (a + slack < ready[c]) ready[c] = a + slack;
      for (let k = footStart[c]; k < footStart[c + 1]; k++) {
        const y = footTo[k], w = footW[k];
        if (a + w < arrive[y]) { arrive[y] = a + w; parKind[y] = 3; parA[y] = c; parB[y] = w; pfA[y] = boarded[tr]; pfB[y] = i; }
        if (a + w + slack < ready[y]) ready[y] = a + w + slack;
      }
    }
  }
  return { src, arrive, veh, parKind, parA, parB, pfA, pfB, pvA, pvB };
}

// 病院に着く時刻：病院の近くの停留所 x で乗り物を降りて歩く（x で直接降りる。降りてから歩いて x に着いたのは数えない＝
// csa.Forward.direct、11/22）。出発地そのもの（乗らずに立っている所）は数えない（home_tables と同じ）
function hospitalArrival(fw, near) {
  let best = INF, at = -1;
  for (const [x, w] of near) {
    if (x === fw.src || fw.veh[x] >= INF) continue;
    if (fw.veh[x] + w < best) { best = fw.veh[x] + w; at = x; }
  }
  return [best, at];
}

// 家を t に出たときの、病院ごとの最も早く着く時刻（a）と、乗り換えなしで最も早く着く時刻（a1）。
// hs は calc.homeStops の [位置, 標柱, 歩く秒]。標柱 s には t + 歩く秒 に着く
export function nowArrivals(T, base, hs, t) {
  const H = base.hospitals.length;
  const a = new Array(H).fill(null), a1 = new Array(H).fill(null);
  for (const [, s, w] of hs) {
    for (const [slack, A] of [[T.slack, a], [NO_TRANSFER, a1]]) {
      const fw = forward(T, s, t + w, slack);
      base.hospitals.forEach((h, k) => {
        const [x] = hospitalArrival(fw, h.near);
        if (x < INF && (A[k] === null || x < A[k])) A[k] = x;
      });
    }
  }
  return { a, a1 };
}

// 病院に A までに着ける、家を出る最も遅い時刻と、その道のり。家を t より前には出ない。
// 標柱ごとに、そこで乗れる発車時刻を二分探索する（遅く立つほど着くのも遅いか同じなので、二分探索でよい）
export function latestLeave(T, h, hs, t, A, slack) {
  if (A === null) return null;
  let best = null;
  const memo = new Map();
  const arrFrom = (s, c) => {
    const key = s * 200000 + c;
    if (!memo.has(key)) memo.set(key, hospitalArrival(forward(T, s, c, slack, A), h.near)[0]);
    return memo.get(key);
  };
  for (const [, s, w] of hs) {
    const all = T.depsAt.get(s) || [];
    const lo0 = lowerBound(all, t + w), hi0 = lowerBound(all, A + 1) - 1;
    if (lo0 > hi0 || arrFrom(s, all[lo0]) > A) continue;
    let lo = lo0, hi = hi0, ok = lo0;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (arrFrom(s, all[m]) <= A) { ok = m; lo = m + 1; } else hi = m - 1;
    }
    const leave = all[ok] - w;
    if (best === null || leave > best.leave || (leave === best.leave && w < best.walk)) best = { leave, stop: s, walk: w, dep: all[ok] };
  }
  if (best === null) return null;
  const fw = forward(T, best.stop, best.dep, slack, A);
  const [arrive, x] = hospitalArrival(fw, h.near);
  const legs = journey(T, fw, x, true);
  return { ...best, arrive, x, legs, rides: legs.filter((l) => l.length === 5).length };
}

// 帰り：病院を X 以後に出て、家に最も早く着く便と、同じ時刻に着ける中で病院を最も遅く出る便（11/22 深夜）。
// 決まりは home_tables の d（帰りの最終）と同じ：病院から 500m 以内の停留所 x まで歩いて x で直接乗る（csa.latest の walk_to_board=False）、
// 家の標柱で乗り物から直接降りる（walk_from_targets=False）、着くのは END_OF_DAY まで。家の標柱 s が x と同じでも、乗り物で s に戻るなら数える
// （csa.latest と同じ）。X に d を渡すと便があり、d＋1 秒を渡すと無い（tests/js_return_check.mjs で確かめる）
export function earliestReturn(T, h, hs, X, slack, endOfDay = 108000) {
  const homeArr = (fw) => {
    let best = INF, at = -1;
    for (const [, s, w] of hs) {
      const v = fw.veh[s];
      if (v <= endOfDay && v + w < best) { best = v + w; at = s; }
    }
    return [best, at];
  };
  // 1. 家に最も早く着く時刻 E（それまでに見つかった E より後に出る区間は見ない）
  let E = INF;
  for (const [x, w] of h.near) {
    const [e] = homeArr(forward(T, x, X + w, slack, E));
    if (e < E) E = e;
  }
  if (E >= INF) return null;
  const memo = new Map();
  const run = (x, c) => {
    const key = x * 200000 + c;
    if (!memo.has(key)) memo.set(key, forward(T, x, c, slack, E));
    return memo.get(key);
  };
  // 家に E に着ける、病院を出る最も遅い時刻（停留所ごとに、そこで乗れる発車時刻を二分探索）
  let best = null;
  for (const [x, w] of h.near) {
    const all = T.depsAt.get(x) || [];
    const lo0 = lowerBound(all, X + w), hi0 = lowerBound(all, E + 1) - 1;
    if (lo0 > hi0 || homeArr(run(x, all[lo0]))[0] > E) continue;
    let lo = lo0, hi = hi0, ok = lo0;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (homeArr(run(x, all[m]))[0] <= E) { ok = m; lo = m + 1; } else hi = m - 1;
    }
    const leave = all[ok] - w;
    if (best === null || leave > best.t || (leave === best.t && w < best.walk)) best = { t: leave, x, walk: w, dep: all[ok] };
  }
  const fw = run(best.x, best.dep);
  const [home, s] = homeArr(fw);
  const legs = journey(T, fw, s, true);
  return { ...best, home, homeStop: s, legs, rides: legs.filter((l) => l.length === 5).length, src: "tt" };
}

// 乗る回数を K 回までに数える前向きの CSA（11/23。csa.latest_rounds の前向き版）。round r（1 始まり）では、round r−1 までに
// 立てた標柱からだけ乗る。R[r−1].veh[x] は「最後の乗り物を round r で降りて x に着く」最も早い時刻で、r 本以下の乗り物で着く。
// 決まりは forward と同じ（出発地 src で直接乗る、乗り換えの余裕 slack、乗り物どうしの間の歩き）
export function forwardK(T, src, t0, slack, K, until = INF) {
  const { ns, n, dep, arr, from, to, trip, flags, footStart, footTo, footW } = T;
  const i0 = lowerBound(dep, t0);
  const ready = new Float64Array(ns).fill(INF);
  ready[src] = t0;
  const R = [];
  for (let r = 1; r <= K; r++) {
    const prev = Float64Array.from(ready);
    const veh = new Float64Array(ns).fill(INF), pvA = new Int32Array(ns).fill(-1), pvB = new Int32Array(ns).fill(-1);
    const boarded = new Int32Array(T.ntrips).fill(-1);
    for (let i = i0; i < n; i++) {
      if (dep[i] > until) break;
      const tr = trip[i];
      if (boarded[tr] < 0) {
        if (!((flags[i] & 1) && prev[from[i]] <= dep[i])) continue;
        boarded[tr] = i;
      }
      const c = to[i], a = arr[i];
      if ((flags[i] & 2) && a < veh[c]) {
        veh[c] = a; pvA[c] = boarded[tr]; pvB[c] = i;
        if (a + slack < ready[c]) ready[c] = a + slack;
        for (let k = footStart[c]; k < footStart[c + 1]; k++) {
          const y = footTo[k], w = footW[k];
          if (a + w + slack < ready[y]) ready[y] = a + w + slack;
        }
      }
    }
    R.push({ veh, pvA, pvB });
  }
  return { src, t0, slack, R };
}

// forwardK で、病院に k 本以下の乗り物で着く最も早い時刻と、その round・停留所（病院の側は直接降りる。出発地そのものは数えない）
function hospitalArrivalK(fk, near, k) {
  let best = INF, at = -1, rr = -1;
  for (let r = 1; r <= k; r++) {
    const V = fk.R[r - 1].veh;
    for (const [x, w] of near) {
      if (x === fk.src || V[x] >= INF) continue;
      if (V[x] + w < best) { best = V[x] + w; at = x; rr = r; }
    }
  }
  return [best, at, rr];
}

// forwardK の道のり：round r で x に着いた乗り物から、前の round で乗った所をたどる（どの前の round でも、乗れる組なら決まりに合う）
export function journeyK(T, fk, r, x) {
  const legs = [];
  let s = x, rr = r;
  for (let guard = 0; guard < 20; guard++) {
    const { pvA, pvB } = fk.R[rr - 1];
    const b = pvA[s], e = pvB[s];
    legs.push([T.from[b], T.to[e], T.dep[b], T.arr[e], T.trip[b]]);
    const sb = T.from[b], need = T.dep[b];
    if (sb === fk.src) break;
    let next = null;
    for (let q = rr - 1; q >= 1 && !next; q--) {
      const V = fk.R[q - 1].veh;
      if (V[sb] + fk.slack <= need) { next = [sb, q, null]; break; }
      for (let k = T.footStart[sb]; k < T.footStart[sb + 1]; k++) {
        const y = T.footTo[k], w = T.footW[k];
        if (V[y] + w + fk.slack <= need) { next = [y, q, [y, sb, w]]; break; }
      }
    }
    if (!next) throw new Error("journeyK：前の乗り物が見つからない");
    if (next[2]) legs.push(next[2]);
    [s, rr] = next;
  }
  return legs.reverse();
}

// latestLeave の乗る回数 k 回まで版：病院に A までに k 本以下の乗り物で着ける、家を出る最も遅い時刻と道のり
export function latestLeaveK(T, h, hs, t, A, slack, k) {
  if (A === null) return null;
  let best = null;
  const memo = new Map();
  const arrFrom = (s, c) => {
    const key = s * 200000 + c;
    if (!memo.has(key)) memo.set(key, hospitalArrivalK(forwardK(T, s, c, slack, k, A), h.near, k)[0]);
    return memo.get(key);
  };
  for (const [, s, w] of hs) {
    const all = T.depsAt.get(s) || [];
    const lo0 = lowerBound(all, t + w), hi0 = lowerBound(all, A + 1) - 1;
    if (lo0 > hi0 || arrFrom(s, all[lo0]) > A) continue;
    let lo = lo0, hi = hi0, ok = lo0;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (arrFrom(s, all[m]) <= A) { ok = m; lo = m + 1; } else hi = m - 1;
    }
    const leave = all[ok] - w;
    if (best === null || leave > best.leave || (leave === best.leave && w < best.walk)) best = { leave, stop: s, walk: w, dep: all[ok] };
  }
  if (best === null) return null;
  const fk = forwardK(T, best.stop, best.dep, slack, k, A);
  const [arrive, x, r] = hospitalArrivalK(fk, h.near, k);
  const legs = journeyK(T, fk, r, x);
  return { ...best, arrive, x, legs, rides: legs.filter((l) => l.length === 5).length };
}

// 表の道のり（data/h の go・back を bestByRides で選んだ案 o）と同じ時刻に出たまま、同じ乗る回数までで最も早く着く道のり（12/24）。
// 表は「出るのが最も遅い」ように後ろから組むので、乗り換えの後も間に合う中で最も遅い便に乗る形になり、帰りの最終で「約 2 時間待ちます」と
// 出る例があった（長浜の家と高知医療センター：18:32 に出て 21:23 着。同じ 18:32 の便から 19:24 に着ける）。出る時刻と判定は変わらない。
// 確かめは tests/js_sooner_check.mjs
export function soonerGo(T, h, o, slack) {
  const fk = forwardK(T, o.stop, o.t + o.walk, slack, o.rides);
  const [arrive, x, r] = hospitalArrivalK(fk, h.near, o.rides);
  if (r < 0) return null;
  const legs = journeyK(T, fk, r, x);
  return { ...o, legs, arrive, rides: legs.filter((l) => l.length === 5).length, src: "tt" };
}
export function soonerBack(T, h, hs, o, slack, endOfDay = 108000) {
  const x = o.legs[0][0], near = h.near.find(([s]) => s === x);
  if (!near) return null;
  const fk = forwardK(T, x, o.t + near[1], slack, o.rides);
  let best = null;
  fk.R.forEach(({ veh }, i) => {
    for (const [, s, w] of hs) if (veh[s] <= endOfDay && (best === null || veh[s] + w < best.home)) best = { home: veh[s] + w, stop: s, walk: w, r: i + 1 };
  });
  if (best === null) return null;
  const legs = journeyK(T, fk, best.r, best.stop);
  return { ...o, stop: best.stop, walk: best.walk, legs, home: best.home, rides: legs.filter((l) => l.length === 5).length, src: "tt" };
}

// 家を t 以後に出て、k 本以下の乗り物で病院に最も早く着く時刻（家の標柱ごとに歩く秒の後に立つ）
function earliestK(T, h, hs, slack, k, t = 0) {
  let best = INF;
  for (const [, s, w] of hs) {
    const [x] = hospitalArrivalK(forwardK(T, s, t + w, slack, k), h.near, k);
    if (x < best) best = x;
  }
  return best >= INF ? null : best;
}

// 受付の終わり E までに病院に着ける便の、最も少ない乗る回数（K 回まで。無ければ null）。11/23、試し B の B4。
// 高知では表（data/h の go[受付の終わり] を bestByRides で合わせた最初の案の乗る回数）から出す値を、時刻表だけから出す
// （表の無い市で通院の例の kMin に使う。確かめは tests/js_kmin_check.mjs、高知の表と家 150 の全組で比べる）。
// 家の標柱 s ごとに、家を 0 時に出て s に歩いて着く時刻から forwardK を流し、k 本以下の乗り物で病院の近くの停留所 x に
// E − 病院まで歩く秒 までに直接降りられる最も小さい k（x が s 自身なら数えない。表の own の流し直しと同じ）。
// runs（Map）を渡すと、家の標柱ごとの forwardK（K 回まで、締め切りなし）を使い回す（家を変えたら新しい Map にする）
export function fewestRides(T, h, hs, E, slack, K, runs = null) {
  let best = null;
  for (const [, s, w] of hs) {
    let fk;
    if (runs) {
      const key = `${s}|${w}|${slack}|${K}`;
      fk = runs.get(key);
      if (!fk) { fk = forwardK(T, s, w, slack, K); runs.set(key, fk); }
    } else fk = forwardK(T, s, w, slack, K, E);
    const lim = best === null ? K : best - 1;
    for (let k = 1; k <= lim; k++) {
      if (hospitalArrivalK(fk, h.near, k)[0] <= E) { best = k; break; }
    }
    if (best === 1) break;
  }
  return best;
}

// 通院の例（11/22 深夜）：示す行き方・帰り方を「受付の締めに間に合う最も遅い便」と「帰りの最終」から、実際の通院に近い形に替えた
// （回 3 の見直し役 4 本がそろって「着いてから最終まで 10 時間」「締めの 3 分前に着く」を挙げた）。判定は変えない。
//   行き：受付の始まりまでに着く便（始まりまでに着けなければ最も早く着く便）のうち、家を最も遅く出る便。
//   帰り：病院にいる時間（◎・乗 は 3 時間、○ は 1 時間。判定と同じ）を、着いた時刻か受付の始まりの遅い方から数え、その後に家に最も早く着く便。
// one（乗り換えなしで往復）なら、行きも帰りも乗り換えなし。t（家を出る時刻）を決めたときの行きは、t に出て最も早く着く便（呼ぶ側で出す）。
// a は判定に使った最も早く着く時刻（時刻を決めたときは t からの値）。返すのは { target, go, X, back, k }（go は t を決めたときは null）
// kMin（11/23）：受付の終わりまでに着ける便の最も少ない乗る回数（data/h の go[受付の終わり] の最少）。渡すと、行きをその回数までの便に限る
// （回数を限らないと、受付の始まりに 2 分間に合わせるために 3 本乗る例が 11,800 組中 14.1% あった）。
// その便では判定と同じ時間いて帰れないときは、回数を限らない決まりに戻す
// 受付の始まりの EARLY_S 以上前に着く例は、それより後に家を出て最も早く着く便に替える（受付の締めの TIGHT_S 前までに着くもの。11/23、
// 一日で見る例の 7.2% が 60 分以上待っていた。S4_決め事.md 追記 5）。替えたときは late: true
const EARLY_S = 3600, TIGHT_S = 600;
export function exampleVisit(T, asm, h, hs, kind, w, a, t, one, kMin = null) {
  const slack = one ? NO_TRANSFER : T.slack;
  const start = hmSec(w[0]), end = hmSec(w[1]);
  const stay = kind === "滞在が短ければ" ? asm.stay_short_s : kind === "片道だけ" ? null : asm.stay_long_s;
  const visit = (go, target, k) => {
    const arrive = t === null ? (go ? go.arrive : null) : a;
    if (arrive === null || stay === null) return { target, go, X: null, back: null, k };
    const X = Math.max(arrive, start) + stay;
    return { target, go, X, back: earliestReturn(T, h, hs, X, slack, asm.end_of_day_s), k };
  };
  const k = one ? 1 : kMin;   // ◎ は乗り換えなし（NO_TRANSFER で 1 本）
  if (t === null && k !== null) {
    const ak = earliestK(T, h, hs, slack, k);
    if (ak !== null) {
      const target = Math.max(start, ak);
      const go = latestLeaveK(T, h, hs, 0, target, slack, k);
      if (go && start - go.arrive >= EARLY_S) {
        const a2 = earliestK(T, h, hs, slack, k, go.leave + 1);
        if (a2 !== null && a2 <= end - TIGHT_S) {
          const v2 = visit(latestLeaveK(T, h, hs, 0, a2, slack, k), a2, k);
          if (v2.go && v2.back) return { ...v2, late: true };
        }
      }
      const v = visit(go, target, k);
      if (v.go && v.back) return v;
    }
  }
  const target = Math.max(start, a);
  return visit(t === null ? latestLeave(T, h, hs, 0, target, slack) : null, target, null);
}
const hmSec = (s) => { const [H, M] = s.split(":").map(Number); return H * 3600 + M * 60; };

// csa.journey と同じ。区間は h/<ID>.json と同じ形（乗る [乗る標柱, 降りる標柱, 発, 着, 便]・歩く [元, 先, 秒]）。
// direct なら stop に乗り物で着いた道のり（csa.journey の direct=True。出発地は 1 つで、そこから歩かないので乗り物だけ）
export function journey(T, fw, stop, direct = false) {
  const legs = [];
  let s = stop;
  if (direct) {
    if (fw.pvB[s] < 0) return legs;
    const b = fw.pvA[s], e = fw.pvB[s];
    legs.push([T.from[b], T.to[e], T.dep[b], T.arr[e], T.trip[b]]);
    s = T.from[b];
  }
  for (let guard = 0; guard < 100; guard++) {
    const k = fw.parKind[s];
    if (k === 0 || k === 1) break;
    if (k === 3) {
      legs.push([fw.parA[s], s, fw.parB[s]]);
      if (fw.pfB[s] >= 0) {
        const b = fw.pfA[s], e = fw.pfB[s];
        legs.push([T.from[b], T.to[e], T.dep[b], T.arr[e], T.trip[b]]);
        s = T.from[b];
      } else s = fw.parA[s];
    } else {
      const b = fw.parA[s], e = fw.parB[s];
      legs.push([T.from[b], T.to[e], T.dep[b], T.arr[e], T.trip[b]]);
      s = T.from[b];
    }
  }
  return legs.reverse();
}

// ---------- 日付と時刻（日本の時刻で決める。端末の時間帯の設定に左右されない） ----------
const JST = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
export function jstNow(d = new Date()) {
  const p = Object.fromEntries(JST.formatToParts(d).map((x) => [x.type, x.value]));
  return { ymd: p.year + p.month + p.day, sec: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) };
}
export function weekdayOf(ymd) {
  return "日月火水木金土"[new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))).getUTCDay()];
}
export const mdw = (ymd) => `${Number(ymd.slice(4, 6))}/${Number(ymd.slice(6, 8))}（${weekdayOf(ymd)}）`;
