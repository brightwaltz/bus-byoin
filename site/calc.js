// 家の位置から、標柱ごとの表（data/base.json）を合わせて、病院ごとの値と判定を出す。
// scripts/home_compose.py と同じ計算（確かめは tests/js_check.mjs）。ブラウザでもノードでも動く。

export const VERDICTS = ["往復できる", "滞在が短ければ", "片道だけ", "行けない"]; // よい順（roundtrip.py・T3・T4 と同じ 4 段）
// 地図の 5 段（11/20）：「往復できる」を、行きも帰りも 1 本だけ乗る（乗り換えなし）で往復できるかで 2 つに分ける
export const VERDICTS5 = ["乗り換えなしで往復", "乗り換えれば往復", "滞在が短ければ", "片道だけ", "行けない"];

export function distM(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const la1 = lat1 * r, lo1 = lon1 * r, la2 = lat2 * r, lo2 = lon2 * r;
  const x = (lo2 - lo1) * Math.cos((la1 + la2) / 2);
  return 6371000 * Math.sqrt(x * x + (la2 - la1) * (la2 - la1));
}

export function walkSec(m, asm) {
  return Math.floor(m * asm.detour / asm.walk_m_per_min * 60 + 0.5);
}

export function hm(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 3600 + m * 60;
}

// 家から home_m 以内の標柱：[home_stops の中の位置, 停留所の番号, 歩く秒]
export function homeStops(base, lat, lon) {
  const asm = base.assumptions;
  const out = [];
  base.home_stops.forEach((i, j) => {
    const [, slat, slon] = base.stops[i];
    const m = distM(lat, lon, slat, slon);
    if (m <= asm.home_m) out.push([j, i, walkSec(m, asm)]);
  });
  return out;
}

// 病院ごとに a・d・go（受付の終わりごと）と、乗り換えなしの a1・d1・go1、歩いて行けるか
export function compose(base, lat, lon) {
  const asm = base.assumptions;
  const hs = homeStops(base, lat, lon);
  const hospitals = base.hospitals.map((h) => {
    const m = distM(lat, lon, h.lat, h.lon);
    const r = { m, walkable: m <= asm.home_m, no_stop: h.near.length === 0 };
    for (const sfx of ["", "1"]) {
      let a = null, d = null;
      for (const [j] of hs) {
        const x = h["a" + sfx][j];
        if (x !== null && (a === null || x < a)) a = x;
        const y = h["d" + sfx][j];
        if (y !== null && (d === null || y > d)) d = y;
      }
      const go = {};
      for (const [end, arr] of Object.entries(h["go" + sfx])) {
        let v = null;
        for (const [j, , w] of hs) {
          if (arr[j] !== null && (v === null || arr[j] - w > v)) v = arr[j] - w;
        }
        go[end] = v;
      }
      r["a" + sfx] = a;
      r["d" + sfx] = d;
      r["go" + sfx] = go;
    }
    return r;
  });
  return { stops: hs, hospitals };
}

// 受付の枠 1 つの判定（roundtrip.py と同じ式）。歩いて行ける・停留所なしは呼ぶ側で先に分ける
export function verdict(asm, r, start, end) {
  const rs = hm(start), re = hm(end);
  const { a, d } = r;
  if (a === null || a > re) return "行けない";
  const v = Math.max(a, rs);
  if (d !== null && v + asm.stay_long_s <= d) return "往復できる";
  if (d !== null && v + asm.stay_short_s <= d) return "滞在が短ければ";
  return "片道だけ";
}

// 地図の 5 段。4 段の判定が「往復できる」のときだけ、乗り換えなしの a1・d1 で同じ式をもう一度見る
export function verdict5(asm, r, start, end) {
  const v = verdict(asm, r, start, end);
  if (v !== "往復できる") return v;
  return verdict(asm, { a: r.a1, d: r.d1 }, start, end) === "往復できる" ? "乗り換えなしで往復" : "乗り換えれば往復";
}

// その曜日・診療科の受付の枠（dept が null ならどの科でも）
export function windowsFor(h, day, dept) {
  return (h.windows[day] || []).filter((w) => dept === null || w[2].includes(dept));
}

// 病院の判定：歩いて行ける・停留所なし・受付なし、それ以外は枠の中で最もよいもの
export function hospitalVerdict(asm, h, r, day, dept) {
  const ws = windowsFor(h, day, dept);
  if (ws.length === 0) return { kind: "受付なし", windows: [] };
  if (r.walkable) return { kind: "歩いて行ける", windows: ws.map((w) => ({ w, v: "歩いて行ける" })) };
  if (r.no_stop) return { kind: "停留所が遠い", windows: ws.map((w) => ({ w, v: "停留所が遠い" })) };
  const per = ws.map((w) => ({ w, v: verdict5(asm, r, w[0], w[1]) }));
  let best = per[0];
  for (const p of per) {
    const a = VERDICTS5.indexOf(p.v), b = VERDICTS5.indexOf(best.v);
    if (a < b || (a === b && hm(p.w[1]) < hm(best.w[1]))) best = p;   // 同じ判定なら早く終わる枠（11/22 まで遅く終わる枠）
  }
  return { kind: best.v, best, windows: per };
}

// 家を出る時刻 t（その日の 0 時からの秒）を決めたときの判定（11/20）。r の a・a1 は「t に家を出て最も早く着く時刻」
// （site/now.js の nowArrivals）に差し替えておく。d・d1（帰りの最終）は時刻を決めないときと同じ。
// 受付の終わりが t 以前の枠は「受付は終わり」とし、残りの枠のうち最もよい判定の枠をとる。同じ判定なら早く終わる枠
// （時刻を決めないときも同じ。11/22 まで時刻を決めないときは遅く終わる枠をとっていたが、一覧に午後の枠の「家を 16:00 までに出る」や
// 「13:00〜14:00 の枠に家を 7:33 までに出る」が出て、午前に行く人が読み違えた）。t が null なら hospitalVerdict
export function hospitalVerdictAt(asm, h, r, day, dept, t) {
  if (t === null || t === undefined) return hospitalVerdict(asm, h, r, day, dept);
  const ws = windowsFor(h, day, dept);
  if (ws.length === 0) return { kind: "受付なし", windows: [] };
  const open = ws.filter((w) => hm(w[1]) > t);
  const closed = ws.filter((w) => hm(w[1]) <= t).map((w) => ({ w, v: "受付は終わり" }));
  if (open.length === 0) return { kind: "受付は終わり", windows: closed };
  if (r.walkable) return { kind: "歩いて行ける", windows: [...closed, ...open.map((w) => ({ w, v: "歩いて行ける" }))] };
  if (r.no_stop) return { kind: "停留所が遠い", windows: [...closed, ...open.map((w) => ({ w, v: "停留所が遠い" }))] };
  const per = open.map((w) => ({ w, v: verdict5(asm, r, w[0], w[1]) }));
  let best = per[0];
  for (const p of per) {
    const a = VERDICTS5.indexOf(p.v), b = VERDICTS5.indexOf(best.v);
    if (a < b || (a === b && hm(p.w[1]) < hm(best.w[1]))) best = p;
  }
  return { kind: best.v, best, windows: [...closed, ...per] };
}

// 病院ごとの道のり（data/h/<ID>.json）から、家の標柱を合わせて乗る回数ごとの最もよい案を選ぶ。
// perStop は標柱ごとの [[乗る回数, 時刻, 区間], ...]（回数が増えると時刻が遅くなる組だけ）。
// walkCounts が true なら「家を出る時刻」（標柱の時刻 − 歩く秒、行き）、false なら標柱の値そのまま（帰りの「病院を出る時刻」）
export function bestByRides(perStop, hs, K, walkCounts) {
  const best = [];
  for (let k = 1; k <= K; k++) {
    let pick = null;
    for (const [, i, w] of hs) {
      const opts = perStop[String(i)];
      if (!opts) continue;
      let o = null;
      for (const x of opts) if (x[0] <= k) o = x;
      if (!o) continue;
      const t = walkCounts ? o[1] - w : o[1];
      // 同じ時刻なら、乗る回数が少ない・歩く秒が短い方
      if (pick === null || t > pick.t || (t === pick.t && (o[0] < pick.rides || (o[0] === pick.rides && w < pick.walk)))) {
        pick = { t, rides: o[0], stop: i, walk: w, legs: o[2] };
      }
    }
    if (pick && (best.length === 0 || pick.t > best[best.length - 1].t)) best.push(pick);
  }
  return best;
}

export function fmt(s) {
  if (s === null || s === undefined) return "—";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return (h >= 24 ? `翌${h - 24}` : `${h}`) + ":" + String(m).padStart(2, "0");
}

export function pointInRing(lon, lat, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
