// 試し B（11/23〜）：高知市のほかの市（今は熊本市）で、時刻表だけから出した一日の値（site/day.js）が Python の正解と同じか、と速さ。
// 使い方: node tests/js_day_check_city.mjs [市（既定 kumamoto）] [家の数（既定 150）] [--stops] [--browser]
//   読むもの：site/data/<市>/base.json・tt.json（scripts/city_bundle.py。表の値は入っていない）、
//             data/work/<市>/<日>/truth.json（scripts/city_truth.py、csa.py の決まりで出した家の側の標柱ごとの値。配らない）・home_samples.json（町字の代表点）
//   B1（--stops）：家の側の標柱 1 つずつを家の標柱（歩く 0 秒）にして day.js の dayValues を流し、truth の標柱ごとの a・d・go（受付の終わりごと）・a1・d1・go1 と比べる
//   家：home_samples の家ごとに composeTT（day.js）と、truth を calc.js の compose と同じ式で合わせた値を比べ、composeTT の時間（中央値・最大）を測る
//   --browser：site/ を 127.0.0.1:18822 で配り（終わったら止める）、Chromium で CPU を 4 倍遅くして家 20 軒の composeTT の時間を測る
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homeStops, distM } from "../site/calc.js";
import { prepTT } from "../site/now.js";
import { composeTT, dayValues } from "../site/day.js";

const args = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const perStop = process.argv.includes("--stops");
const browser = process.argv.includes("--browser");
const city = args[0] || "kumamoto";
const nHomes = Number(args[1] || 150);
const root = new URL("..", import.meta.url).pathname;
const base = JSON.parse(readFileSync(`${root}site/data/${city}/base.json`, "utf8"));
const work = `${root}data/work/${city}/${base.day}/`;
const truth = JSON.parse(readFileSync(work + "truth.json", "utf8"));
const samples = JSON.parse(readFileSync(work + "home_samples.json", "utf8")).slice(0, nHomes);
const t0 = performance.now();
const T = prepTT(JSON.parse(readFileSync(`${root}site/data/${city}/tt.json`, "utf8")));
const prepMs = performance.now() - t0;

const TABLE = ["a", "d", "go", "a1", "d1", "go1"];
const tableKeys = base.hospitals.filter((h) => TABLE.some((k) => k in h)).length;
const homeIds = base.home_stops.map((s) => base.stop_ids[s]);
const tcol = new Map(truth.stop_ids.map((id, i) => [id, i]));
const th = new Map(truth.hospitals.map((h) => [h.id, h]));
const setSame = homeIds.length === truth.stop_ids.length && homeIds.every((id) => tcol.has(id));
const hospSame = base.hospitals.length === truth.hospitals.length && base.hospitals.every((h) => th.has(h.id));
console.log(`${base.city_name}（${city}）${base.day}：時刻表 区間 ${T.n}・標柱 ${T.ns}・便 ${T.ntrips}・prepTT ${prepMs.toFixed(0)} ms／base の病院に表の値（a・d・go…）を持つもの ${tableKeys}`);
console.log(`  家の側の標柱が truth と同じ集合：${setSame ? "はい" : "いいえ"}（base ${homeIds.length}・truth ${truth.stop_ids.length}）・病院が同じ：${hospSame ? "はい" : "いいえ"}`);
let fail = tableKeys > 0 || !setSame || !hospSame;

const med = (a) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

// B1：標柱ごと
if (perStop) {
  const F4 = ["a", "d", "a1", "d1"];
  const bad = Object.fromEntries(TABLE.map((f) => [f, 0]));
  let n = 0, goCells = 0;
  const ex = [];
  const t1 = performance.now();
  base.home_stops.forEach((s, j) => {
    const [, lat, lon] = base.stops[s];
    const c = tcol.get(base.stop_ids[s]);
    const r = dayValues(T, base, [[j, s, 0]], lat, lon);
    base.hospitals.forEach((h, i) => {
      n++;
      const want = th.get(h.id), got = r.hospitals[i];
      for (const f of F4) if (got[f] !== want[f][c]) { bad[f]++; if (ex.length < 8) ex.push([base.stop_ids[s], h.name, f, want[f][c], got[f]]); }
      for (const f of ["go", "go1"]) {
        for (const e of new Set([...Object.keys(want[f]), ...Object.keys(got[f])])) {
          if (f === "go") goCells++;
          const w = want[f][e] ? want[f][e][c] : undefined;
          if (w !== got[f][e]) { bad[f]++; if (ex.length < 8) ex.push([base.stop_ids[s], h.name, f, e, w, got[f][e]]); }
        }
      }
    });
  });
  const sec = (performance.now() - t1) / 1000;
  console.log(`B1（--stops）家の側の標柱 ${base.home_stops.length} × 病院 ${base.hospitals.length}（${sec.toFixed(0)} 秒）`);
  for (const f of F4) console.log(`  ${f}：${n} 組中 食い違い ${bad[f]}`);
  for (const f of ["go", "go1"]) console.log(`  ${f}：${goCells} 枠（標柱 × 受付の終わり）中 食い違い ${bad[f]}`);
  for (const e of ex) console.log("  例 " + JSON.stringify(e));
  if (TABLE.some((f) => bad[f])) fail = true;
}

// 家：truth を calc.compose と同じ式で合わせた値と比べ、時間を測る
function composeTruth(hs, lat, lon) {
  const asm = base.assumptions;
  return base.hospitals.map((h) => {
    const t = th.get(h.id);
    const m = distM(lat, lon, h.lat, h.lon);
    const r = { walkable: m <= asm.home_m };
    for (const sfx of ["", "1"]) {
      let a = null, d = null;
      for (const [, s] of hs) {
        const c = tcol.get(base.stop_ids[s]);
        const x = t["a" + sfx][c], y = t["d" + sfx][c];
        if (x !== null && (a === null || x < a)) a = x;
        if (y !== null && (d === null || y > d)) d = y;
      }
      const go = {};
      for (const [end, arr] of Object.entries(t["go" + sfx])) {
        let v = null;
        for (const [, s, w] of hs) {
          const x = arr[tcol.get(base.stop_ids[s])];
          if (x !== null && (v === null || x - w > v)) v = x - w;
        }
        go[end] = v;
      }
      r["a" + sfx] = a; r["d" + sfx] = d; r["go" + sfx] = go;
    }
    return r;
  });
}
const FIELDS = ["a", "d", "go", "a1", "d1", "go1", "walkable"];
const eqGo = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort());
const same = (f, x, y) => (f === "go" || f === "go1" ? eqGo(x[f], y[f]) : x[f] === y[f]);
const badH = Object.fromEntries(FIELDS.map((f) => [f, 0]));
let pairs = 0;
const ms = [], nstops = [], results = [];
const exH = [];
for (const s of samples) {
  const hs = homeStops(base, s.lat, s.lon);
  const t1 = performance.now();
  const r = composeTT(T, base, s.lat, s.lon);
  ms.push(performance.now() - t1);
  nstops.push(hs.length);
  results.push(r.hospitals);
  const want = composeTruth(hs, s.lat, s.lon);
  r.hospitals.forEach((q, i) => {
    pairs++;
    for (const f of FIELDS) if (!same(f, q, want[i])) { badH[f]++; if (exH.length < 5) exH.push([s.lg_code + s.machiaza_id, base.hospitals[i].name, f]); }
  });
}
console.log(`家 ${samples.length}（町字の代表点、500m 以内の標柱 ${Math.min(...nstops)}〜${Math.max(...nstops)}・標柱なし ${nstops.filter((x) => !x).length} 軒）× 病院 ${base.hospitals.length}：truth を合わせた値と`);
for (const f of FIELDS) console.log(`  ${f}：${pairs} 組中 食い違い ${badH[f]}`);
for (const e of exH) console.log("  例 " + JSON.stringify(e));
if (FIELDS.some((f) => badH[f])) fail = true;
const worst = ms.indexOf(Math.max(...ms));
console.log(`B2 node ${process.version}（${process.arch}）：家 1 軒 ${samples.length} 軒 中央値 ${med(ms).toFixed(0)} ms・最大 ${ms[worst].toFixed(0)} ms（標柱 ${nstops[worst]}）・最初の 1 軒 ${ms[0].toFixed(0)} ms`);
const msS = ms.filter((_, k) => nstops[k] > 0);
console.log(`  うち 500m 以内に標柱のある家 ${msS.length} 軒：中央値 ${med(msS).toFixed(0)} ms・最大 ${Math.max(...msS).toFixed(0)} ms`);

if (browser) {
  // Playwright は --browser のときだけ読む。入っている場所は環境変数 PLAYWRIGHT_MODULE で渡す（無ければ "playwright"）
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
  const PORT = 18822, RATE = 4;
  const pick = Array.from({ length: 20 }, (_, i) => Math.round((i * (samples.length - 1)) / 19));
  const homes = pick.map((i) => ({ i, lat: samples[i].lat, lon: samples[i].lon }));
  const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", root + "site"], { stdio: "ignore" });
  const stop = () => { try { server.kill("SIGTERM"); } catch {} };
  process.on("exit", stop);
  try {
    let up = false;
    for (let k = 0; k < 100 && !up; k++) {
      try { up = (await fetch(`http://127.0.0.1:${PORT}/day.js`)).ok; } catch {}
      if (!up) await new Promise((r) => setTimeout(r, 100));
    }
    if (!up) throw new Error(`127.0.0.1:${PORT} が立ち上がらない`);
    const b = await chromium.launch({ headless: true });
    const page = await b.newPage();
    await page.route(`http://127.0.0.1:${PORT}/__bench.html`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>bench</title>" }));
    await page.goto(`http://127.0.0.1:${PORT}/__bench.html`);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: RATE });
    const res = await page.evaluate(async ({ homes, city }) => {
      const t0 = performance.now();
      const [now, day] = await Promise.all([import("/now.js"), import("/day.js")]);
      const [tt, base] = await Promise.all([fetch(`/data/${city}/tt.json`).then((r) => r.json()), fetch(`/data/${city}/base.json`).then((r) => r.json())]);
      const t1 = performance.now();
      const T = now.prepTT(tt);
      const t2 = performance.now();
      const ms = [], out = [];
      for (const h of homes) {
        const s = performance.now();
        const r = day.composeTT(T, base, h.lat, h.lon);
        ms.push(performance.now() - s);
        out.push(JSON.stringify(r.hospitals.map(({ m, ...x }) => x)));
      }
      return { load: t1 - t0, prep: t2 - t1, ms, out };
    }, { homes, city });
    // 病院までの距離 m（判定には m ≤ home_m の walkable だけを使う）は、node と Chromium で最後の桁が違うことがある（11/23 に見た）ので比べない
    const diff = res.out.filter((x, k) => x !== JSON.stringify(results[pick[k]].map(({ m, ...y }) => y))).length;
    console.log(`B2 Chromium ${b.version()}・CPU ${RATE} 倍遅く（家 ${homes.length}、home_samples の ${pick.join(",")} 番）：` +
      `読み込み（モジュール・tt.json・base.json）${res.load.toFixed(0)} ms・prepTT ${res.prep.toFixed(0)} ms（一度だけ）`);
    console.log(`  家 1 軒：中央値 ${med(res.ms).toFixed(0)} ms・最大 ${Math.max(...res.ms).toFixed(0)} ms・最初の 1 軒 ${res.ms[0].toFixed(0)} ms`);
    const bS = res.ms.filter((_, k) => nstops[pick[k]] > 0);
    console.log(`  うち 500m 以内に標柱のある家 ${bS.length} 軒：中央値 ${med(bS).toFixed(0)} ms・最大 ${Math.max(...bS).toFixed(0)} ms`);
    console.log(`  全回：${res.ms.map((x) => x.toFixed(0)).join(", ")}`);
    console.log(`  node の値（a・d・go・a1・d1・go1・walkable・no_stop）との食い違い：${homes.length} 軒中 ${diff}`);
    if (diff) fail = true;
    await b.close();
  } finally {
    stop();
  }
}
process.exit(fail ? 1 : 0);
