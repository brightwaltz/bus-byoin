// 地図の線の形（11/22）。乗る区間を、時刻表データの経路の形（shapes.txt を間引いた data/shapes.json、作るのは scripts/shapes.py）の
// 乗る所から降りる所までで描く。形が無い・停留所が形から 150m より遠いときと、切り出した道のりが、途中の停留所を順に直線で
// 結んだ長さ（chain）の 3 倍＋1km より長いとき（形の別の所を拾ったとき）は null（直線で描く）。
// 乗る所と降りる所の直線（straight）でなく chain と比べるのは、遠回りする便（イオンモール高知線が比島・高知駅を回るなど）の
// 正しい形まで直線にしないため（11/22）
import { distM } from "./calc.js";

export const FAR_RATIO = 3, FAR_PLUS_M = 1000;

// shapes.json を画面で使う形に（差で書いた点を戻し、点ごとの始まりからの道のり m を足す）
export function prepShapes(raw) {
  const shapes = raw.shapes.map((f) => {
    const pts = [];
    let la = 0, lo = 0;
    for (let i = 0; i < f.length; i += 2) { la += f[i]; lo += f[i + 1]; pts.push([la / 1e5, lo / 1e5]); }
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distM(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
    return { pts, cum };
  });
  return { shapes, pats: raw.pats, tt: raw.tt, base: raw.base };
}

// 便 trip（src が "tt" なら tt.json の、そうでなければ base.json の番号）で from から to まで乗る区間の線。
// from の最初の停まりの後で、最初に to に停まる所まで。S は tt.json の stops。返すのは { pts, len, straight, chain }（m）か、直線にするとき null
export function cutLeg(P, S, from, to, trip, src) {
  const p = (src === "tt" ? P.tt : P.base)[trip];
  if (p === undefined || p < 0) return null;
  const [si, seq, pos] = P.pats[p];
  const i = seq.indexOf(from);
  const j = i < 0 ? -1 : seq.indexOf(to, i + 1);
  if (j < 0 || pos[i] < 0 || pos[j] < 0 || pos[j] < pos[i]) return null;
  const { pts, cum } = P.shapes[si];
  const at = (d) => {
    let k = 1;
    while (k < cum.length - 1 && cum[k] < d) k++;
    const t = cum[k] === cum[k - 1] ? 0 : Math.min(1, Math.max(0, (d - cum[k - 1]) / (cum[k] - cum[k - 1])));
    return { k, p: [pts[k - 1][0] + t * (pts[k][0] - pts[k - 1][0]), pts[k - 1][1] + t * (pts[k][1] - pts[k - 1][1])] };
  };
  const a = at(pos[i]), b = at(pos[j]);
  const line = [a.p, ...pts.slice(a.k, b.k), b.p];
  const len = pos[j] - pos[i];
  const straight = distM(S[from][1], S[from][2], S[to][1], S[to][2]);
  let chain = 0;
  for (let k = i; k < j; k++) chain += distM(S[seq[k]][1], S[seq[k]][2], S[seq[k + 1]][1], S[seq[k + 1]][2]);
  if (len > FAR_RATIO * chain + FAR_PLUS_M) return null;
  return { pts: line, len, straight, chain };
}

// 画面では線を描くときに初めて読む（読めなければ null で、線は全部直線）
let loading = null;
export function loadShapes() {
  if (!loading) loading = fetch("data/shapes.json").then((r) => (r.ok ? r.json() : null)).then((x) => x && prepShapes(x)).catch(() => null);
  return loading;
}
