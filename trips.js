import { VERDICTS5, hm, hospitalVerdictAt, windowsFor } from "./calc.js";

// 1 日の図（家から病院への全部の行きと、病院からの全部の帰り）と一覧の元になる計算。時刻表（now.js の prepTT の T）を
// 行きで 1 回、帰りで 1 回流すだけで、全病院ぶんが出る。K は乗る回数の上限で、1 なら乗り換えなし、書かなければ上限なし。
//
// 決まりは now.js と同じ：家の側も病院の側も、停留所で直接乗り降りする（隣の停留所へは歩かない）。乗り物どうしの間の
// 歩きは 1 回、乗り換えの余裕は T.slack。行きは、家の停留所に乗り物で戻って降りるのを数えない（csa.Forward.direct の "src"）。
// 帰りは、家の停留所に乗り物で着くのが endOfDay まで。
const NONE = -1e9, FAR = 1e9;

function walkOf(T, hs) {
  const walk = new Float64Array(T.ns).fill(-1);
  for (const [, s, w] of hs) if (walk[s] < 0 || w < walk[s]) walk[s] = w;
  return walk;
}

// 行き：停留所ごとに「乗り物で着く時刻 → 家をいちばん遅く出られる時刻」。keep は記録する停留所（どれかの病院の近く）。
// 家のどの停留所から出たかを区別するため、いちばん遅い出発と、別の停留所から出る中でいちばん遅い出発の 2 つを持って流す。
// 段 k は「k＋1 本目に乗る人」。上限が無いときは段を分けず、乗り換えても同じ段に戻す
function goTable(T, hs, keep, K) {
  const { n, ns, dep, arr, from, to, trip, flags, footStart, footTo, footW, slack } = T, walk = walkOf(T, hs), free = K === Infinity, levels = free ? 1 : K;
  const two = (k) => ({ l1: new Float64Array(k).fill(NONE), s1: new Int32Array(k).fill(-1), l2: new Float64Array(k).fill(NONE), s2: new Int32Array(k).fill(-1) });
  const put = (O, i, l, s) => {
    if (l <= O.l2[i] && !(s === O.s1[i] && l > O.l1[i])) return;
    if (s === O.s1[i]) { if (l > O.l1[i]) O.l1[i] = l; return; }
    if (l > O.l1[i]) { O.l2[i] = O.l1[i]; O.s2[i] = O.s1[i]; O.l1[i] = l; O.s1[i] = s; } else if (l > O.l2[i]) { O.l2[i] = l; O.s2[i] = s; }
  };
  // 段ごとに、停留所に立っている人 S・乗り物に乗っている人 R・まだ乗れない人の列 wait（乗れる時刻の昇順。走査は発車の順なので、
  // 時刻が来たものから S に移す）
  const at = Array.from({ length: levels }, () => ({ S: two(ns), R: two(T.ntrips), wait: Array.from({ length: ns }, () => []), head: new Int32Array(ns) }));
  const stand = ({ S, wait, head }, y, t, l1, s1, l2, s2) => {
    if (l1 <= S.l2[y]) return;              // 先に立っている 2 人より早く出る人は要らない
    const q = wait[y];
    let k = q.length;
    while (k > head[y] && q[k - 1][0] > t) k--;
    if (k > head[y]) { const p = q[k - 1]; if (p[1] >= l1 && p[3] >= l2 && p[2] === s1) return; }
    q.splice(k, 0, [t, l1, s1, l2, s2]);
  };
  const out = new Map();
  for (const x of keep) out.set(x, []);
  for (let i = 0; i < n; i++) {
    const tr = trip[i], f = from[i], c = to[i], d = dep[i], a = arr[i];
    for (let k = 0; k < levels; k++) {
      const { S, R, wait, head } = at[k];
      if (flags[i] & 1) {
        const q = wait[f];
        while (head[f] < q.length && q[head[f]][0] <= d) { const p = q[head[f]++]; put(S, f, p[1], p[2]); if (p[4] >= 0) put(S, f, p[3], p[4]); }
        if (head[f] > 64) { q.splice(0, head[f]); head[f] = 0; }
        if (S.s1[f] >= 0) put(R, tr, S.l1[f], S.s1[f]);
        if (S.s2[f] >= 0) put(R, tr, S.l2[f], S.s2[f]);
        if (!k && walk[f] >= 0) put(R, tr, d - walk[f], f);
      }
      if (!(flags[i] & 2) || R.s1[tr] < 0) continue;
      const l1 = R.l1[tr], s1 = R.s1[tr], l2 = R.l2[tr], s2 = R.s2[tr], o = out.get(c);
      if (o) { const l = s1 === c ? l2 : l1; if (l > NONE) o.push([a, l]); }
      const next = at[free ? 0 : k + 1];
      if (!next) continue;
      stand(next, c, a + slack, l1, s1, l2, s2);
      for (let j = footStart[c]; j < footStart[c + 1]; j++) stand(next, footTo[j], a + footW[j] + slack, l1, s1, l2, s2);
    }
  }
  return out;
}

// 帰り：停留所ごとに「そこで乗る発車時刻 → 家にいちばん早く着く時刻」（発車の遅い順。着く時刻は、後のものほど早い）。
// 段 k は「あと k＋1 本までで家に着く」。少ない段で行ける道は多い段にも入るので、返すのはいちばん上の段だけ
function backTable(T, hs, endOfDay, K) {
  const { n, ns, dep, arr, from, to, trip, flags, footStart, footTo, footW, slack } = T, walk = walkOf(T, hs), free = K === Infinity, levels = free ? 1 : K;
  const lists = () => Array.from({ length: ns }, () => []);
  const at = Array.from({ length: levels }, () => ({ D: lists(), E: lists(), best: new Float64Array(T.ntrips).fill(FAR) }));
  const home = ({ D, E }, y, t) => { const q = D[y]; let j = q.length - 1; while (j >= 0 && q[j] < t) j--; return j < 0 ? FAR : E[y][j]; };
  for (let i = n - 1; i >= 0; i--) {
    const tr = trip[i], f = from[i], c = to[i], a = arr[i];
    for (let k = 0; k < levels; k++) {
      const { D, E, best } = at[k];
      let e = best[tr];
      if (flags[i] & 2) {
        if (walk[c] >= 0 && a <= endOfDay && a + walk[c] < e) e = a + walk[c];
        const next = at[free ? 0 : k - 1];
        if (next) {
          e = Math.min(e, home(next, c, a + slack));
          for (let j = footStart[c]; j < footStart[c + 1]; j++) e = Math.min(e, home(next, footTo[j], a + footW[j] + slack));
        }
        best[tr] = e;
      }
      if (!(flags[i] & 1) || e >= FAR) continue;
      const q = E[f];
      if (q.length && e >= q[q.length - 1]) continue;
      if (D[f][q.length - 1] === dep[i]) q[q.length - 1] = e; else { D[f].push(dep[i]); q.push(e); }
    }
  }
  return at[levels - 1];
}

// 出る時刻が遅いほど着く時刻も遅い組だけを残す（同じ時刻に着くなら遅く出るほう、同じ時刻に出るなら早く着くほう）。出る時刻の昇順
function front(pairs) {
  pairs.sort((p, q) => q[0] - p[0] || p[1] - q[1]);
  const out = [];
  let best = FAR;
  for (const p of pairs) if (p[1] < best) { best = p[1]; out.push(p); }
  return out.reverse();
}

// 病院 1 院ぶん：行き [家を出る, 病院に着く]・帰り [病院を出る, 家に着く]（どちらも出る時刻の昇順、秒）
function dayTrips(h, G, B) {
  const go = [], back = [];
  for (const [x, w] of h.near) {
    for (const [a, l] of G.get(x) || []) go.push([l, a + w]);
    B.D[x].forEach((d, k) => back.push([d - w, B.E[x][k]]));
  }
  return { go: front(go), back: front(back) };
}

// 全病院ぶんの行きと帰り（base.hospitals と同じ並び）
export function allTrips(T, base, hs, K = Infinity) {
  if (!hs.length) return base.hospitals.map(() => ({ go: [], back: [] }));
  const G = goTable(T, hs, new Set(base.hospitals.flatMap((h) => h.near.map(([x]) => x))), K);
  const B = backTable(T, hs, base.assumptions.end_of_day_s ?? 108000, K);
  return base.hospitals.map((h) => dayTrips(h, G, B));
}
// 家を決めたときに作る 3 つの表：乗り換えなし・画面に出す回数まで・上限なし
export const dayTables = (T, base, hs) => ({ one: allTrips(T, base, hs, 1), few: allTrips(T, base, hs, base.assumptions.max_rides), any: allTrips(T, base, hs) });

// 1 院の便のうち、一覧の行と開いた図に使う物（i は base.hospitals の番号）。一覧と図で同じ便になるよう、どちらもここから取る。
// direct＝乗り換えなしで往復できる判定、ok＝往復できる判定（滞在が短ければを含む）、win＝判定に使った受付の枠 [始まり, 終わり]、
// stay＝病院にいる秒、t＝家を出る時刻（決めないときは null）。
// last＝帰りの最終。main＝太い行き：t が無ければ「受付に間に合い、stay だけいても帰りの最終に乗れる」最後の便（どちらも満たす便が
// 無ければ、受付に間に合う最後の便）、t があれば t より後に出て最も早く着く便。round＝往復できる行き、inTime＝受付に間に合う行き。
// 画面に出す道のりは max_rides 回までだが、判定は回数を限らないので、その回数では往復できない院だけ上限なしの便を使う（few が偽）
export function rowTrips({ one, few, any }, i, { direct, ok, win: [start, end], stay, t = null }) {
  const pick = ({ go, back }) => {
    const last = back.at(-1) ?? null, fits = ([, a]) => a <= end, stays = ([, a]) => !!last && Math.max(a, start) + stay <= last[0];
    const inTime = go.filter((x) => fits(x) && x[0] >= (t ?? 0)), round = inTime.filter(stays);
    const main = (t === null ? round.at(-1) ?? inTime.at(-1) : go.find(([l]) => l >= t)) ?? null;
    return { go, back, inTime, round, last, main, works: !!main && fits(main) && stays(main) };
  };
  if (direct) return { ...pick(one[i]), few: true };
  const r = pick(few[i]);
  return r.works || !ok ? { ...r, few: true } : { ...pick(any[i]), few: false };
}

// 受付の枠のまとめ：同じ枠・つながる枠（12:15 まで と 12:15 から）・重なる枠を 1 つにする（[始まり, 終わり] の秒、始まりの昇順）。
// 便を選ぶときと図にだけ使い、判定には元の枠を渡す（まとめても判定は変わらない）
export function mergeWindows(windows) {
  const out = [];
  for (const [start, end] of windows.filter(([a, e]) => a < e).sort((p, q) => p[0] - q[0])) {
    const last = out.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end); else out.push([start, end]);
  }
  return out;
}

// 1 院の、一覧の行と開いた図に渡す物を、判定の答え j（hospitalVerdictAt）から決める。day_model.js の dayModel にはそのまま渡せる。
// wins＝まとめた受付の枠、win＝判定に使った枠、direct・stay・row＝rowTrips の引数と答え。
// alts＝時刻を決めないとき、win より後の枠でも往復できて、もっと遅く家を出られる便 [{ win, direct, row }]（午後の受付など）。
// 便で判定していない院（歩いて行ける・停留所が遠い・受付なし・受付は終わり）は row が null
export function dayRow(base, tables, i, j, day, dept, t = null) {
  const { stay_short_s: short, stay_long_s: long } = base.assumptions, wins = mergeWindows(windowsFor(base.hospitals[i], day, dept).map((w) => [hm(w[0]), hm(w[1])]));
  const rank = VERDICTS5.indexOf(j.kind);
  if (rank < 0) return { wins, win: null, row: null, alts: [], t };
  const s = hm(j.best.w[0]), win = wins.find(([a, e]) => a <= s && s < e), direct = rank === 0, ok = rank < 3, stay = rank === 2 || rank === 3 ? short : long;
  const pick = (w, d, wide) => rowTrips(tables, i, { direct: d, ok: wide, win: w, stay, t });
  let row = pick(win, direct, ok);
  if (rank === 3 && !row.inTime.length) row = pick(win, direct, true);      // 片道だけ：受付に間に合う行きが、乗り換えの多い便にしか無い
  const alts = [];
  if (rank < 2 && t === null) for (const w of wins.filter((x) => x[0] > win[0])) {
    const one = direct && pick(w, true, true), d = !!one && one.round.length > 0, r = d ? one : pick(w, false, true);
    if (r.round.length && r.main[0] > (alts.at(-1)?.row ?? row).main[0]) alts.push({ win: w, direct: d, row: r });
  }
  return { wins, win, direct, stay, row, alts, t };
}

// 1 本前・1 本後に替えた行き [出る, 着く] が、どの受付に間に合うか（着いた後に受付がある最初の枠。無ければ null）と、いたあとに乗れる帰りの本数
export function tripFit({ wins, stay, row }, [, arrive]) {
  const win = wins.find(([, end]) => arrive <= end) ?? null;
  return { win, returns: win ? row.back.filter(([l]) => l >= Math.max(arrive, win[0]) + stay).length : 0 };
}

// 家を t に出たとき、病院に最も早く着く時刻（無ければ null）。allTrips の行きの表から引くので、つまみを動かしている間も計算し直さない
export function arriveFrom(go, t) {
  let lo = 0, hi = go.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (go[m][0] < t) lo = m + 1; else hi = m; }
  return lo < go.length ? go[lo][1] : null;
}

// 家を出る時刻ごとの、判定の内訳 { 判定: 院の数 }。表から着く時刻を引いて、1 院ずつの判定と同じ関数に渡す
export function kindsByTime(base, comp, { any, one }, day, dept, times) {
  return times.map((t) => {
    const n = {};
    base.hospitals.forEach((h, k) => {
      if (!h.lat || !h.lon) return;
      const { kind } = hospitalVerdictAt(base.assumptions, h, { ...comp.hospitals[k], a: arriveFrom(any[k].go, t), a1: arriveFrom(one[k].go, t) }, day, dept, t);
      n[kind] = (n[kind] || 0) + 1;
    });
    return n;
  });
}
