// 路線網：その日に走る便を道ごとに足し、本数の段ごとの折れ線にする（太い道ほどバスが多い）。DOM には触らない。
// 道の目印は約 50m の升。上りと下りのように形が少しずれて通る同じ道を 1 本に数えるため、太さは隣の升までのいちばん多い本数で決め、
// 同じ升を通る線は、点の多い形から 1 回だけ描く
import { distM } from "./calc.js";

const TOP = [10, 30, 80, 200, Infinity];   // 段ごとの、1 日の便の数の上限

// 折れ線に step m ごとの点を足す
function dense(line, step) {
  const out = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], n = Math.max(1, Math.floor(distM(a[0], a[1], b[0], b[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
const ROW = 1e6;
const cell = (lat, lon) => Math.round(lat / 0.00045) * ROW + Math.round(lon / 0.00054);
const NEAR = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => i * ROW + j));

// 停留所 near（番号の Set）を 1 日に出る便：便ごとの、最初に出る時刻（秒）。降りるだけで乗れない停車は数えない
export function departures(T, near) {
  const trips = new Map();
  for (let i = 0; i < T.n; i++) if (near.has(T.from[i]) && T.flags[i] & 1) trips.set(T.trip[i], Math.min(trips.get(T.trip[i]) ?? Infinity, T.dep[i]));
  return [...trips.values()];
}

// 渡すのは shape.js の prepShapes の答え（tt はその日の全部の便の、pats の番号）。返すのは段ごとの折れ線 [[緯度, 経度], …] の並び
export function network({ shapes, pats, tt }) {
  const runs = shapes.map(() => 0);
  for (const p of tt) if (p >= 0) runs[pats[p][0]]++;
  const lines = shapes.map(({ pts }, i) => ({ pts, n: runs[i] })).filter((q) => q.n);
  const load = new Map();
  for (const { pts, n } of lines) for (const c of new Set(dense(pts, 25).map((p) => cell(p[0], p[1])))) load.set(c, (load.get(c) || 0) + n);
  const out = TOP.map(() => []), seen = new Set();
  for (const { pts } of lines.sort((a, b) => b.pts.length - a.pts.length)) {
    const d = dense(pts, 60), mine = [];
    let last = -1;   // 直前の区間を描いた段。もう描いた道に入ったら切る。寄せたときに切れ目が見えないように、切る所では前後 1 点ずつ重ねる
    for (let i = 1; i < d.length; i++) {
      const c = cell((d[i - 1][0] + d[i][0]) / 2, (d[i - 1][1] + d[i][1]) / 2);
      mine.push(c);
      if (seen.has(c)) {
        if (last >= 0) out[last].at(-1).push(d[i]);
        last = -1;
        continue;
      }
      let n = 0;
      for (const e of NEAR) n = Math.max(n, load.get(c + e) || 0);
      const k = TOP.findIndex((v) => n <= v);
      if (k === last) out[k].at(-1).push(d[i]);
      else out[k].push(d.slice(last < 0 ? Math.max(i - 2, 0) : i - 1, i + 1));
      last = k;
    }
    for (const c of mine) seen.add(c);
  }
  return out;
}
