// 全国の町名の候補（site/addr_jp.js）の確かめ（11/23）。使い方: node tests/jp_find_check.mjs
// 期待は実装の前に書いた（スマホで「原町田4丁目」と入れて「高知市の中では見つかりませんでした」になった件）。
//  T1 「原町田4丁目」→ 1 位が「東京都町田市原町田4丁目」で、高知市の外（out）
//  T2 書き方の揺れ（四・全角・市名つき・都名つき・番地つき・空白入り）でも 1 位が同じ
//  T3 「原町田」→ 町田市の原町田 1〜6 丁目の 6 件
//  T4 「栄町1丁目」（高知市に無く、75 の市区町村にある）→ 8 件を出し、全部で 75 件と分かる。8 件の市区町村はどれも違う
//  T5 「旭ヶ丘1丁目」（ABR は「旭ケ丘」）→ 候補が出る
//  T6 「ああああ」→ 0 件
//  T7 高知市の町字は全国の候補に出さない（高知市は番地まで引く今の道で探す）
import { readFileSync } from "node:fs";
const R = new URL("../site/", import.meta.url);
const { jpFind } = await import(new URL("addr_jp.js", R));
const load = async (p) => JSON.parse(readFileSync(new URL(`data/jp/${p}`, R), "utf8"));
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("NG", m); } else console.log("ok", m); };

const A = "東京都町田市原町田4丁目";
const r1 = await jpFind("原町田4丁目", load);
ok(r1.items[0]?.label === A && r1.items[0].out === true, `T1 原町田4丁目 → ${r1.items[0]?.label}`);
for (const q of ["原町田四丁目", "原町田４丁目", "町田市原町田4丁目", "東京都町田市原町田4丁目", "東京都町田市原町田4-1-1", "東京都 町田市 原町田 4丁目"]) {
  const r = await jpFind(q, load);
  ok(r.items[0]?.label === A, `T2 ${q} → ${r.items[0]?.label}`);
}
const r3 = await jpFind("原町田", load);
ok(r3.items.length === 6 && r3.items.every((x) => x.label.startsWith("東京都町田市原町田")), `T3 原町田 → ${r3.items.length} 件 ${r3.items.map((x) => x.label).join("・")}`);
const r4 = await jpFind("栄町1丁目", load);
const cities = new Set(r4.items.map((x) => x.lg));
ok(r4.items.length === 8 && r4.total === 75 && cities.size === 8, `T4 栄町1丁目 → ${r4.items.length} 件・全部で ${r4.total} 件・市区町村 ${cities.size}`);
const r5 = await jpFind("旭ヶ丘1丁目", load);
ok(r5.items.length > 0 && r5.items.every((x) => x.label.includes("旭ケ丘")), `T5 旭ヶ丘1丁目 → ${r5.items.length} 件（${r5.items[0]?.label}）`);
const r6 = await jpFind("ああああ", load);
ok(r6.items.length === 0, `T6 ああああ → ${r6.items.length} 件`);
const r7 = await jpFind("比島町2丁目", load);
ok(r7.items.every((x) => x.lg !== "392014"), `T7 比島町2丁目 → 高知市を含まない（${r7.items.length} 件）`);
console.log(bad ? `食い違い ${bad}` : "通った");
process.exit(bad ? 1 : 0);
