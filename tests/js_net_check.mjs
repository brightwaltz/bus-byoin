// 路線網（site/net.js）：太さの段ごとの折れ線の数と長さを、同じ数え方の別の実装（Python）の答えと比べる。使い方: node tests/js_net_check.mjs
// 比べる答えは、判定の表に出てくる 900 便（shapes.json の base）で数えたもの。画面では、その日の全部の便（tt）で数える。
// net.js は切れ目の前後を 1 点ずつ重ねるので、長さは 1 本につき 0〜130m だけ長くなってよい
import { readFileSync } from "node:fs";
import { distM } from "../site/calc.js";
import { prepShapes } from "../site/shape.js";
import { network } from "../site/net.js";

const REF = { runs: [183, 511, 269, 95, 108], km: [100.991, 207.833, 73.413, 20.014, 20.58] };
const P = prepShapes(JSON.parse(readFileSync(new URL("../site/data/shapes.json", import.meta.url), "utf8")));
const km = (lines) => lines.reduce((t, l) => t + l.slice(1).reduce((u, p, i) => u + distM(...l[i], ...p), 0), 0) / 1000;
const got = network({ ...P, tt: P.base }), day = network(P);
let ok = got.length === 5 && day.every((l) => l.length > 0);
got.forEach((lines, k) => {
  const over = km(lines) - REF.km[k], good = Math.abs(lines.length - REF.runs[k]) <= 1 && over > -0.1 && over < 0.13 * lines.length;
  console.log(`段 ${k + 1}：折れ線 ${lines.length}（比べる答え ${REF.runs[k]}）・${km(lines).toFixed(1)}km（${REF.km[k].toFixed(1)}km、重ねた分 1 本あたり ${Math.round(over * 1000 / lines.length)}m）${good ? "" : "　違う"}`);
  ok &&= good;
});
console.log(`その日の全部の便 ${P.tt.length}：${day.map((l) => `${l.length} 本 ${km(l).toFixed(1)}km`).join("・")}`);
console.log(ok ? "通った" : "通らなかった");
process.exit(ok ? 0 : 1);
