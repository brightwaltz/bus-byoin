// 全国の町名（町・大字と丁目）まで候補を出す（11/23）。データは scripts/jp_towns_export.py が作る site/data/jp/。
// バスの判定は高知市だけなので、ここで返す候補は「高知市の外」（out: true）。高知市の住所は addr.js（番地まで）で引く。
// 入力した文字は外に送らない。都道府県・市区町村の名前があれば外して絞る。候補は names.json の 1 本だけで出す（町字ごとの位置は読まない。
// 高知市の外の候補では地図を動かさないので要らない）

import { parseAddr } from "./find.js";

const PREFS = ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
  "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県",
  "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"];
const MAX = 8;
const fold = (s) => String(s).normalize("NFKC").replace(/[\s　]+/g, "").replace(/ヶ/g, "ケ");

// names.json：{"13": "町名:市区町村の番号.丁目,…|…"}。丁目は「6」（1〜6 丁目）・「0」（丁目なし）・「1/2/4」（とびとび）
const cache = { cities: null, names: null };
const chomeList = (code) => code === "0" ? [] : code.includes("/") ? code.split("/").map(Number) : Array.from({ length: Number(code) }, (_, k) => k + 1);
async function prep(load) {
  if (!cache.cities) {
    const [cities, names] = await Promise.all([load("cities.json"), load("names.json")]);
    // 市区町村の名前の書き方（郡・区の有る無し）→ lg_code。長い書き方から合わせる
    const forms = [];
    for (const [lg, pref, county, city, ward] of cities) {
      const set = new Set([county + city + ward, city + ward, county + city, city, ward].filter(Boolean));
      for (const f of set) forms.push([f, lg, pref]);
    }
    forms.sort((a, b) => b[0].length - a[0].length);
    cache.cities = { list: cities, forms };
    cache.names = Object.fromEntries(Object.entries(names).map(([pc, str]) => [pc, new Map(str.split("|").map((e) => {
      const [name, rest] = e.split(":");
      return [name, rest.split(",").map((x) => { const [ci, code] = x.split("."); return [Number(ci), code]; })];
    }))]));
  }
  return cache;
}

const label = (c, oaza, chome) => `${c[1]}${c[2]}${c[3]}${c[4]}${oaza}${chome ? `${chome}丁目` : ""}`;

// q：入力。load(path)：site/data/jp/ の下のファイルを読む非同期の関数。返すのは { items: 候補（最大 8）, total: 合う町字の数 }
export async function jpFind(q, load) {
  let s = fold(q);
  if (!s) return { items: [], total: 0 };
  const { cities } = await prep(load);
  let prefCode = null;
  const pi = PREFS.findIndex((p) => s.startsWith(p));
  if (pi >= 0) { prefCode = String(pi + 1).padStart(2, "0"); s = s.slice(PREFS[pi].length); }
  // 市区町村：いちばん長く合う書き方。同じ書き方の市区町村が複数あれば（府中市・中央区など）全部
  let lgs = null;
  for (const [f, lg] of cities.forms) {
    if (lgs && f.length < lgs.len) break;
    if (!s.startsWith(f) || (prefCode && lg.slice(0, 2) !== prefCode)) continue;
    if (!lgs) lgs = { len: f.length, set: new Set() };
    lgs.set.add(lg);
  }
  // 市区町村の名前で始まる町名もある（「栄町1丁目」と千葉県の栄町）。市区町村として読んで合わなければ、町名として読み直す
  let r = lgs ? search(s.slice(lgs.len), prefCode, lgs.set) : null;
  if (!r || !r.hits.length) r = search(s, prefCode, null);
  return finish(r, cities.list);
}

function search(s, prefCode, lgs) {
  const p = parseAddr(s);
  const key = p.town;
  const num = p.nums.length ? p.nums[0] : null;
  const chomeSaid = p.chome;   // 「1丁目」と書いてある（丁目の無い大字の数＝番地とは読まない）
  if (!key) return { hits: [], num, chomeSaid };
  const { names, cities } = cache;
  const scope = prefCode ? [prefCode] : lgs ? [...new Set([...lgs].map((lg) => lg.slice(0, 2)))] : Object.keys(names);
  // 町名がそのまま合うもの → 無ければ、頭が合う町名（多すぎるときは 200 で打ち切る）
  for (const exact of [true, false]) {
    const towns = [];
    for (const pc of scope) {
      const m = names[pc];
      if (!m) continue;
      if (exact) { if (m.has(key)) towns.push([key, m.get(key)]); }
      else for (const [name, v] of m) { if (name.startsWith(key)) towns.push([name, v]); if (towns.length > 200) break; }
    }
    const hits = [];
    for (const [oaza, v] of towns) for (const [ci, code] of v) {
      if (lgs && !lgs.has(cities.list[ci][0])) continue;
      hits.push({ ci, oaza, chomes: chomeList(code) });
    }
    if (hits.length) return { hits, num, chomeSaid };
  }
  return { hits: [], num, chomeSaid };
}

function finish({ hits: towns, num, chomeSaid }, cities) {
  // 丁目：数があって、その丁目がある町名はその丁目。丁目の無い町名（大字）は、「丁目」と書いていなければ数を番地とみて残す
  let hits = [];
  if (num !== null) for (const t of towns) {
    if (t.chomes.includes(num)) hits.push({ ci: t.ci, oaza: t.oaza, chome: num });
    else if (!t.chomes.length && !chomeSaid) hits.push({ ci: t.ci, oaza: t.oaza, chome: 0 });
  }
  if (!hits.length) {   // 数が無いか、その丁目が無いとき（「原町田7丁目」など）は、丁目を並べる
    for (const t of towns) {
      if (t.chomes.length) for (const c of t.chomes) hits.push({ ci: t.ci, oaza: t.oaza, chome: c });
      else hits.push({ ci: t.ci, oaza: t.oaza, chome: 0 });
    }
  }
  hits.sort((a, b) => a.ci - b.ci || a.oaza.localeCompare(b.oaza, "ja") || a.chome - b.chome);
  // 同じ町名が多くの市区町村にあるとき（「栄町1丁目」など）は、市区町村が重ならないように先に 1 つずつ
  let items = hits;
  if (new Set(hits.map((h) => h.ci)).size > 1 && hits.length > MAX) {
    const seen = new Set();
    items = [...hits.filter((h) => !seen.has(h.ci) && seen.add(h.ci)), ...hits];
  }
  items = [...new Set(items)].slice(0, MAX).map((h) => {
    const c = cities[h.ci];
    return { label: label(c, h.oaza, h.chome), lg: c[0], lat: c[5], lon: c[6], out: true };
  });
  return { items, total: hits.length };
}
