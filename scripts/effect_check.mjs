// 受付時間と帰りの便を入れると答えがどれだけ変わるか（11/22 深夜。式は数える前に決めた、docs/地区の見方.md の 8）。使い方: node scripts/effect_check.mjs
import { readFileSync } from "node:fs";
const R = new URL("..", import.meta.url).pathname;
const { compose, homeStops, hospitalVerdict, hospitalVerdictAt, windowsFor } = await import(R + "site/calc.js");
const { prepTT, nowArrivals } = await import(R + "site/now.js");
const base = JSON.parse(readFileSync(R + "site/data/base.json", "utf8"));
const area = JSON.parse(readFileSync(R + "site/data/area.json", "utf8"));
const T = prepTT(JSON.parse(readFileSync(R + "site/data/tt.json", "utf8")));
const asm = base.assumptions;
const DAY = "水", DEPT = "内科";
const H = base.hospitals.map((h, k) => ({ h, k })).filter(({ h }) => windowsFor(h, DAY, DEPT).length > 0 && h.near.length > 0);
const GOOD = new Set(["乗り換えなしで往復", "乗り換えれば往復", "歩いて行ける"]);

function run(t) {
  let w65 = 0, wNoStop = 0, sumN0 = 0, sumN1 = 0, wLess = 0, wLess5 = 0, wZero = 0;
  let pairW = 0, lostW = 0;
  const lostBy = {};
  for (const c of area.cells) {
    const [, lat, lon, , noStop, , , , , p65] = c;
    if (!p65) continue;
    const hs = homeStops(base, lat, lon);
    if (hs.length === 0) { wNoStop += p65; continue; }
    const comp = compose(base, lat, lon);
    let arr = null;
    if (t !== null) arr = nowArrivals(T, base, hs, t);
    let n0 = 0, n1 = 0;
    for (const { h, k } of H) {
      const r0 = comp.hospitals[k];
      const r = t === null ? r0 : { ...r0, a: arr.a[k], a1: arr.a1[k] };
      const j = t === null ? hospitalVerdict(asm, h, r, DAY, DEPT) : hospitalVerdictAt(asm, h, r, DAY, DEPT, t);
      const reach = r.walkable || r.a !== null;
      const good = GOOD.has(j.kind);
      if (reach) { n0++; pairW += p65; }
      if (good) n1++;
      if (reach && !good) { lostW += p65; lostBy[j.kind] = (lostBy[j.kind] || 0) + p65; }
    }
    w65 += p65; sumN0 += n0 * p65; sumN1 += n1 * p65;
    if (n1 < n0) wLess += p65;
    if (n0 - n1 >= 5) wLess5 += p65;
    if (n0 >= 1 && n1 === 0) wZero += p65;
  }
  const pc = (x, y) => `${(100 * x / y).toFixed(1)}%`;
  return [
    `65 歳以上：停留所がある地区 ${Math.round(w65).toLocaleString()} 人（停留所が無い地区 ${Math.round(wNoStop).toLocaleString()} 人は外した）・病院 ${H.length} 院`,
    `1. 平均 N0（バスが着くかだけ）${(sumN0 / w65).toFixed(1)} 院・N1（判定の ◎・乗・歩）${(sumN1 / w65).toFixed(1)} 院`,
    `2. N1 < N0 の地区に 65 歳以上の ${pc(wLess, w65)}・N0 − N1 ≥ 5 の地区に ${pc(wLess5, w65)}`,
    `3. N0 に入る（家, 病院）の組のうち N1 に入らない ${pc(lostW, pairW)}（内訳 ${Object.entries(lostBy).map(([k, v]) => `${k} ${pc(v, pairW)}`).join("・")}）`,
    `4. N0 ≥ 1 なのに N1 = 0 の地区に 65 歳以上の ${pc(wZero, w65)}`,
  ].join("\n");
}
const t0 = performance.now();
console.log("## 一次：一日で見る（水曜・内科）\n" + run(null));
console.log("\n## 二次：家を 13:00 に出る（水曜・内科）\n" + run(13 * 3600));
console.log(`\n（${((performance.now() - t0) / 1000).toFixed(0)} 秒）`);
