// 1 日の図の中身（見た目に依らない計算）。横＝時刻、縦＝家からの道のりの割合（家 0・病院 1）。
// 便の表と太い 2 本は trips.js の dayRow（一覧の行と同じ物）。ここでは便ごとの道のりを now.js で戻し、[[秒, 高さ], …] の折れ線にする
import { distM } from "./calc.js";
import { forwardK, journeyK } from "./now.js";

const isRide = (l) => l.length === 5;

// 便ごとの区間の並び（tt.json の区間は時刻の順なので、便の番号で引けるように 1 回だけ並べ直す）
const byTrip = new WeakMap();
function connsOf(T, trip) {
  if (!byTrip.has(T)) {
    const start = new Int32Array(T.ntrips + 1), ids = new Int32Array(T.n);
    for (let i = 0; i < T.n; i++) start[T.trip[i] + 1]++;
    for (let k = 0; k < T.ntrips; k++) start[k + 1] += start[k];
    const at = start.slice();
    for (let i = 0; i < T.n; i++) ids[at[T.trip[i]]++] = i;
    byTrip.set(T, { start, ids });
  }
  const { start, ids } = byTrip.get(T);
  return ids.subarray(start[trip], start[trip + 1]);
}

// 乗る区間が通る停留所の並び（乗る所から降りる所まで）。たどれなければ両端だけ
export function rideStops(T, [from, to, dep, arr, trip]) {
  const out = [from];
  let at = from, t = dep;
  for (const i of connsOf(T, trip)) {
    if (T.from[i] !== at || T.dep[i] < t) continue;
    at = T.to[i]; t = T.arr[i];
    out.push(at);
    if (at === to && t >= arr) return out;
  }
  return [from, to];
}

// 乗る区間の道のり（m）。経路の形があればその長さ（shapeLen）、無ければ停留所を順に結んだ長さ
function rideM(T, leg, shapeLen) {
  const m = shapeLen?.(leg);
  if (m !== null && m !== undefined) return m;
  const s = rideStops(T, leg);
  let d = 0;
  for (let i = 1; i < s.length; i++) d += distM(T.stops[s[i - 1]][1], T.stops[s[i - 1]][2], T.stops[s[i]][1], T.stops[s[i]][2]);
  return d;
}

// [出る, 着く] の便を、K 回までで乗る区間に戻す。from＝乗る側・to＝降りる側の [停留所, 歩く秒]
export function legsK(T, from, to, [leave, arrive], K, slack, own) {
  let best = null;
  for (const [s, w] of from) {
    if (!T.depsAt.get(s)?.includes(leave + w)) continue;
    const fk = forwardK(T, s, leave + w, slack, K, arrive);
    for (let r = 1; r <= K && (!best || r <= best.rides); r++) {
      for (const [x, wx] of to) {
        if ((own && x === s) || fk.R[r - 1].veh[x] + wx !== arrive) continue;
        if (!best || r < best.rides || w + wx < best.walk + best.last) best = { rides: r, walk: w, last: wx, legs: journeyK(T, fk, r, x) };
      }
    }
  }
  return best;
}

// 便 1 本の点の列 [秒, 出発からの道のり m, 停留所の名前（両端は null）]
function points(T, asm, [leave], o, shapeLen) {
  const walkM = (s) => s / 60 * asm.walk_m_per_min, name = (i) => T.stops[i][0];
  let t = leave + o.walk, m = walkM(o.walk);
  const pts = [[leave, 0, null], [t, m, name(o.legs[0][0])]];
  for (const l of o.legs) {
    if (isRide(l)) {
      if (t !== l[2]) pts.push([l[2], m, name(l[0])]);
      t = l[3]; m += rideM(T, l, shapeLen);
    } else { t += l[2]; m += walkM(l[2]); }
    pts.push([t, m, name(l[1])]);
  }
  pts.push([t + o.last, m + walkM(o.last), null]);
  return pts;
}

// 開いた 1 院の図。渡すのは { ...dayRow の答え, shapeLen }。1 本前・1 本後に替えたときは、row の main か last と、win（tripFit の枠）を差し替える
// main＝太い行き、last＝太い帰り（帰りの最終）、fits＝main が受付に間に合う、returns＝いたあとに乗れる帰りの本数（0 なら往復できない）、
// alts＝別の受付の枠の最後の便 main と、その枠に間に合うほかの便 thin、
// miss＝main の次の便（t も alts も無いときだけ）と、それではだめな理由 why（"受付"＝間に合わない・"帰り"＝いると帰れない）、
// after＝いたあとの最初の帰り、thinGo・thinBack＝細い線
export function dayModel(T, base, h, hs, { row, direct, win: [start, end], stay, alts = [], t = null, shapeLen = null }) {
  const asm = base.assumptions, rides = (r, d) => (d ? 1 : r.few ? asm.max_rides : 4 * asm.max_rides), K = rides(row, direct), H = hs.map(([, s, w]) => [s, w]);
  const { main, last, round, inTime } = row, fits = !!main && main[1] <= end;
  const miss = t === null && !alts.length ? row.go.find(([l]) => !main || l > main[0]) ?? null : null;
  const homeward = fits ? row.back.filter(([l]) => l >= Math.max(main[1], start) + stay) : [];
  const line = (trip, dir, K) => {
    if (!trip) return null;
    const o = dir === "go" ? legsK(T, H, h.near, trip, K, T.slack, true) : legsK(T, h.near, H, trip, K, T.slack, false);
    const pts = points(T, asm, trip, o, shapeLen), total = pts.at(-1)[1];
    // どちらの向きも「家からの道のり」と「病院までの道のり」に直す
    return { dir, leave: trip[0], arrive: trip[1], rides: o.rides, legs: o.legs, walk: o.walk, lastWalk: o.last,
      pts: pts.map(([s, m, n], i) => ({ s, n: n ?? ((i === 0) === (dir === "go") ? "家" : "病院"), a: dir === "go" ? m : total - m, b: dir === "go" ? total - m : m })) };
  };
  const all = {
    main: line(main, "go", K), miss: line(miss, "go", K), last: line(last, "back", K), after: line(homeward[0] ?? null, "back", K),
    thinGo: (round.length ? round : inTime).filter((x) => x !== main).map((x) => line(x, "go", K)),
    thinBack: homeward.slice(1).filter((x) => x !== last).map((x) => line(x, "back", K)),
    alts: alts.map(({ win, direct, row: r }, k) => {
      const from = (alts[k - 1]?.row ?? row).main[0], K = rides(r, direct);      // これより早い便は、前の枠の線にもう入っている
      return { win, direct, main: line(r.main, "go", K), thin: r.round.filter((x) => x !== r.main && x[0] > from).map((x) => line(x, "go", K)) };
    }),
  };
  setLevels([all.main, all.miss, all.last, all.after, ...all.thinGo, ...all.thinBack, ...all.alts.flatMap((x) => [x.main, ...x.thin])].filter(Boolean));
  return { ...all, fits, returns: homeward.length, why: miss && (miss[1] <= end ? "帰り" : "受付"), start, end };
}

// 停留所の高さ：家からの道のり ÷（家から＋病院まで）。どの便でも同じ名前の停留所は同じ高さになるよう、いちばん短い道のりで決める
function setLevels(lines) {
  const a = new Map(), b = new Map(), low = (m, k, v) => { if (!(m.get(k) <= v)) m.set(k, v); };
  for (const l of lines) for (const p of l.pts) { low(a, p.n, p.a); low(b, p.n, p.b); }
  const y = (n) => (n === "家" ? 0 : n === "病院" ? 1 : a.get(n) / (a.get(n) + b.get(n)));
  for (const l of lines) l.xy = l.pts.map((p) => [p.s, y(p.n)]);
}
