// 地図の線の形（site/shape.js、11/22）：画面に出しうる乗る区間のうち、経路の形で描けるものと直線にするものの数、
// 形で描いた道のりが直線の何倍か。病院ごとの道のり（h/<ID>.json の全部の案）と、「家を出る時刻」を決めたときの案の抜き取り。
// 使い方: node tests/js_shape_check.mjs [日 YYYYMMDD] [今の案の抜き取り数]   （tt_export.py・now_check.py の後）
// 形で描けるのが 9 割に満たないか、形で描いた区間に直線の 3 倍＋1km を超えるもの・端が停留所から 150m より遠いものがあれば失敗にする
import { readFileSync, readdirSync } from "node:fs";
import { homeStops } from "../site/calc.js";
import { prepTT, nowArrivals, latestLeave, NO_TRANSFER } from "../site/now.js";
import { prepShapes, cutLeg, FAR_RATIO, FAR_PLUS_M } from "../site/shape.js";
import { distM } from "../site/calc.js";

const ymd = process.argv[2] || "20261209";
const nNow = Number(process.argv[3] || 40);
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(root + "site/data/base.json", "utf8"));
const tt = JSON.parse(readFileSync(root + "site/data/tt.json", "utf8"));
const P = prepShapes(JSON.parse(readFileSync(root + "site/data/shapes.json", "utf8")));
const T = prepTT(tt);
const S = tt.stops;

// 区間ごとに 1 度だけ数える（同じ便・同じ乗り降りは同じ線）
function tally(legs) {
  const st = { n: 0, shape: 0, why: { "形なし": 0, "停留所が形から遠い": 0, "途中の停留所を結んだ長さの3倍+1kmより長い": 0 },
    ratios: [], chainRatios: [], longVsStraight: 0, endOff: 0, longEx: [] };
  for (const [from, to, trip, src] of legs.values()) {
    st.n++;
    const c = cutLeg(P, S, from, to, trip, src);
    if (c) {
      st.shape++;
      st.ratios.push(c.len / Math.max(c.straight, 1));
      st.chainRatios.push(c.len / Math.max(c.chain, 1));
      // 乗る所と降りる所の直線と比べたら直線にしていた区間（遠回りする便）
      if (c.len > FAR_RATIO * c.straight + FAR_PLUS_M) {
        st.longVsStraight++;
        if (st.longEx.length < 4) st.longEx.push(`${S[from][0]}→${S[to][0]}（${(src === "tt" ? tt.trips[trip] : base.trips[trip]).slice(0, 2).join(" ")}、形 ${Math.round(c.len)}m・直線 ${Math.round(c.straight)}m・停留所を結んだ長さ ${Math.round(c.chain)}m）`);
      }
      const off = Math.max(distM(S[from][1], S[from][2], c.pts[0][0], c.pts[0][1]), distM(S[to][1], S[to][2], c.pts.at(-1)[0], c.pts.at(-1)[1]));
      if (off > 150 || c.len > FAR_RATIO * c.chain + FAR_PLUS_M) st.endOff++;
      continue;
    }
    const p = (src === "tt" ? P.tt : P.base)[trip];
    if (p === undefined || p < 0) { st.why["形なし"]++; continue; }
    const [, seq, pos] = P.pats[p];
    const i = seq.indexOf(from), j = i < 0 ? -1 : seq.indexOf(to, i + 1);
    if (j < 0 || pos[i] < 0 || pos[j] < 0 || pos[j] < pos[i]) st.why["停留所が形から遠い"]++;
    else st.why["途中の停留所を結んだ長さの3倍+1kmより長い"]++;
  }
  st.ratios.sort((a, b) => a - b);
  st.chainRatios.sort((a, b) => a - b);
  return st;
}
const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(2) : "—";
const dist = (r) => `中央 ${q(r, 0.5)}・90% ${q(r, 0.9)}・99% ${q(r, 0.99)}・最大 ${q(r, 1 - 1e-9)}`;
function report(name, st) {
  const r = st.ratios;
  const bins = [[0, 1], [1, 1.1], [1.1, 1.25], [1.25, 1.5], [1.5, 2], [2, 3], [3, Infinity]]
    .map(([lo, hi]) => `${lo === 0 ? "1 倍未満" : `${lo}〜${hi === Infinity ? "" : hi}倍`} ${r.filter((x) => x >= lo && x < hi).length}`);
  console.log(`${name}：乗る区間 ${st.n} 中 形で描く ${st.shape}（${(100 * st.shape / st.n).toFixed(1)}%）・直線 ${st.n - st.shape}（` +
    Object.entries(st.why).map(([k, v]) => `${k} ${v}`).join("・") + "）");
  console.log(`  形の道のり／乗る所と降りる所の直線：${dist(r)}（1 倍未満は、形の上の位置が停留所の真横で、直線より少し短く切るもの）`);
  console.log(`  内訳：` + bins.join("・"));
  console.log(`  形の道のり／途中の停留所を順に結んだ長さ：${dist(st.chainRatios)}`);
  console.log(`  直線の 3 倍＋1km より長いが形で描く（遠回りする便）：${st.longVsStraight}` + (st.longEx.length ? `　例 ${st.longEx.join(" ／ ")}` : ""));
  console.log(`  形で描いた区間の端が停留所から 150m より遠い・決まりを超える：${st.endOff}`);
  return st.shape / st.n >= 0.9 && st.endOff === 0;
}

// 1. 病院ごとの道のり（h/<ID>.json の全部の案）
const hLegs = new Map();
let routes = 0;
for (const f of readdirSync(root + "site/data/h")) {
  const det = JSON.parse(readFileSync(`${root}site/data/h/${f}`, "utf8"));
  const parts = [...Object.values(det.go), det.back];
  for (const per of parts) for (const opts of Object.values(per)) for (const [, , legs] of opts) {
    routes++;
    for (const l of legs) if (l.length === 5) hLegs.set(`${l[0]},${l[1]},${l[4]}`, [l[0], l[1], l[4], "base"]);
  }
}
console.log(`道のり ${routes} 本（h/ の全部の案）`);
let ok = report("1. 病院ごとの道のり", tally(hLegs));

// 2. 「家を出る時刻」を決めたときの行きの案（now_samples.json の先頭から抜き取り）
const samples = JSON.parse(readFileSync(`${root}data/work/${ymd}/now_samples.json`, "utf8")).slice(0, nNow);
const nowLegs = new Map();
let nRoutes = 0;
for (const s of samples) {
  const hs = homeStops(base, s.lat, s.lon);
  const r = nowArrivals(T, base, hs, s.t);
  for (const ks of Object.keys(s.leave)) {
    const k = Number(ks), h = base.hospitals[k];
    for (const [slack, A] of [[T.slack, r.a[k]], [NO_TRANSFER, r.a1[k]]]) {
      const o = latestLeave(T, h, hs, s.t, A, slack);
      if (!o) continue;
      nRoutes++;
      for (const l of o.legs) if (l.length === 5) nowLegs.set(`${l[0]},${l[1]},${l[4]}`, [l[0], l[1], l[4], "tt"]);
    }
  }
}
console.log(`今の案 ${nRoutes} 本（家と時刻 ${samples.length} 組）`);
ok = report("2. 家を出る時刻を決めたときの案", tally(nowLegs)) && ok;
console.log(ok ? "通った" : "通らなかった");
process.exit(ok ? 0 : 1);
