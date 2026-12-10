// 病院の一覧の「片道 最短 約 N 分」（11/22 夜）。地区ごとの表示（area.json の c30・c45・c60）と同じ数え方を、家の位置で引く。
// 表は data/burden.json（scripts/area_tables.py の burden_json）。式は area_tables.evaluate と同じ：
//   朝 8 時より後に家を出て、水曜の内科の最初の受付の終わり（12:00 で打ち切り、E）までに着く便の、片道の最短所要。
//   家から 500m 以内の標柱ごとに、τ ≥ 8:00＋歩く秒 の最初の組の所要＋歩く秒、の最小。歩いて行ける病院（直線 500m 以内）は 0。
//   最初の内科の枠が 12:00 以降に始まる病院（E が null）は数えない。
// 確かめは tests/js_burden_check.mjs（地区の真ん中 1,942 の c30・c45・c60 と、無作為の家 150 の病院ごとの値）。ブラウザでもノードでも動く。
import { distM } from "./calc.js";

// 差で詰めた並びを [τ（秒）の並び, 所要（秒）の並び] に戻す（標柱ごと・病院ごと）
export function prepBurden(bd) {
  const u = bd.tau_unit;
  const stops = bd.stops.map((row) => row.map((flat) => {
    const taus = [], durs = [];
    let t = bd.depart_after / u, d = 0;
    for (let k = 0; k < flat.length; k += 2) {
      t += flat[k];
      d += flat[k + 1];
      taus.push(t * u);
      durs.push(d);
    }
    return [taus, durs];
  }));
  return { ...bd, stops };
}

// 家（lat・lon、hs は calc.js の compose の stops＝[home_stops の中の位置, 停留所の番号, 歩く秒]）から、
// bd.hospitals の並びで病院ごとの最短所要（秒）。歩いて行ける＝0、便が無い・E が null＝null
export function burdenTimes(bd, base, lat, lon, hs) {
  const byId = new Map(base.hospitals.map((h) => [h.id, h]));
  const T8 = bd.depart_after;
  return bd.hospitals.map(([id, E], hi) => {
    if (E === null) return null;
    const h = byId.get(id);
    if (h && distM(lat, lon, h.lat, h.lon) <= base.assumptions.home_m) return 0;
    let best = null;
    for (const [j, , w] of hs) {
      const [taus, durs] = bd.stops[j][hi];
      // τ ≥ 8:00＋歩く秒 の最初の組（bisect_left）
      let lo = 0, up = taus.length;
      while (lo < up) {
        const mid = (lo + up) >> 1;
        if (taus[mid] < T8 + w) lo = mid + 1; else up = mid;
      }
      if (lo < taus.length) {
        const v = durs[lo] + w;
        if (best === null || v < best) best = v;
      }
    }
    return best;
  });
}

// 片道 L 分以内に着ける病院の数（area_tables.counts と同じ）
export function burdenCount(times, L) {
  return times.filter((d) => d !== null && d <= L * 60).length;
}
