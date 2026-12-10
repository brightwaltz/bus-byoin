// 家の住所を、この画面の中の住所データ（デジタル庁のアドレス・ベース・レジストリ、scripts/addr_export.py）で位置に変える（11/20）。
// 外に住所を送らない。住居表示の区域は「○番○号」まで、地番の区域は点のある地番まで、どちらも無ければ町名（町字の代表点）まで。
// 段：exact（全部一致）・block（街区・地番の頭まで）・town（町名・丁目まで、または町名の候補）
// pt: "town" は町字の代表点（家にしない。地図を寄せるだけ）。町名だけを入れて町名が全部一致したときも、段は exact だが点は代表点（11/20 夜）

import { parseAddr } from "./find.js";

const hira = (s) => String(s).normalize("NFKC").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const isKana = (s) => /^[ぁ-ゖァ-ヶー]+$/.test(s);
const ROMAN = "甲乙丙丁戊己";

// towns：towns.json の行 → 引きやすい形
export function prepTowns(rows) {
  return rows.map(([id, name, kana, lat, lon, oaza, chome, koaza, rsdt, file]) => ({
    id, name, kana, lat, lon, oaza, chome, koaza, rsdt: !!rsdt, file: !!file,
    base: oaza + koaza,                                    // 丁目を除いた名前
    baseKana: kana.replace(/\d+ちょうめ/, ""),
  }));
}

const label = (t, rest, kind) => `高知市${t.name}` + (kind === "r"
  ? (rest[0] !== undefined ? `${rest[0]}番` : "") + (rest[1] !== undefined ? `${rest[1]}号` : "") + (rest[2] !== undefined ? `-${rest[2]}` : "")
  : (rest.length ? `${rest[0]}番地` + rest.slice(1).map((n) => `${n}`).join("-") : ""));

// q：入力。load(id)：町字ごとの番地の点（無ければ null）を返す非同期の関数。返すのは段のよい順の候補（最大 8）
export async function addrFind(towns, q, load) {
  const s = String(q).normalize("NFKC").replace(/[\s　]+/g, "").replace(/^高知県/, "").replace(/^高知市/, "");
  if (!s) return [];
  const p = parseAddr(s);
  const key = p.town;
  const preferParcel = /\d番地/.test(s);   // 「5番地3」は地番、「5番3号」は住居表示（両方ある町字で区別する）
  if (!key) return [];
  // 町名がそのまま一致するもの（漢字か、かなで）
  let hit = towns.filter((t) => t.base === key || t.name === key);
  if (!hit.length && isKana(key)) hit = towns.filter((t) => t.baseKana === hira(key) || t.kana === hira(key));
  // 「ひじま町」のように、かなに「町」を付けた入力（11/22、住民役が「見つかりませんでした」になった）
  if (!hit.length && /^[ぁ-ゖァ-ヶー]+町$/.test(key)) {
    const r = hira(key.slice(0, -1));
    hit = towns.filter((t) => t.baseKana === r + "ちょう" || t.baseKana === r + "まち");
  }
  if (hit.length) {
    const nums = [...p.nums];
    // 丁目のある町字は最初の数を丁目とみる。同じ名前で丁目の無い町字（「鴨部」と「鴨部1丁目」など）があれば、合わないときはそちら
    const plain = hit.find((x) => x.chome === 0);
    const ch = nums.length ? hit.find((x) => x.chome > 0 && x.chome === nums[0]) : null;
    // 「長浜4丁目」のように、丁目と書いたのに丁目の町字が無いときは、数を番地と読み替えない（町名までにする。11/20 夜）
    if (p.chome && !ch && plain) return plain.lat === null ? [] : [{ label: `高知市${plain.name}`, lat: plain.lat, lon: plain.lon, level: "town", pt: "town", kind: "addr", src: "abr" }];
    // 読み方が 2 つあるときは両方引いて、段のよい方。同じ段なら、丁目と書いてあれば丁目の町字、「番地」とだけ書いてあれば丁目の無い町字
    const tries = [];
    if (ch) tries.push([ch, nums.slice(1)]);
    if (plain) tries.push([plain, nums]);
    if (!tries.length) return hit.filter((x) => x.lat !== null).slice(0, 8).map((x) => ({ label: `高知市${x.name}`, lat: x.lat, lon: x.lon, level: "town", pt: "town", kind: "addr", src: "abr" }));
    if (tries.length === 2 && preferParcel && !p.chome) tries.reverse();
    const RANK = { exact: 0, block: 1, town: 2 };
    let best = null;
    for (const [t, rest] of tries) {
      const r = await lookup(towns, t, rest, load, preferParcel);
      if (r && (!best || RANK[r.level] < RANK[best.level])) best = r;
    }
    return best ? [best] : [];
  }
  // 町名の一部だけ（「朝倉」→ 朝倉横町・朝倉乙…）：町名の候補を出す
  const k = hira(key);
  return towns
    .filter((t) => t.lat !== null && (t.name.includes(key) || t.kana.startsWith(k)))
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name, "ja"))
    .slice(0, 8)
    .map((t) => ({ label: `高知市${t.name}`, lat: t.lat, lon: t.lon, level: "town", pt: "town", kind: "addr", src: "abr" }));
}

async function lookup(towns, t, nums, load, preferParcel) {
  const town = t.lat === null ? null : { label: `高知市${t.name}`, lat: t.lat, lon: t.lon, level: "town", pt: "town", kind: "addr", src: "abr" };
  if (!nums.length) return town ? { ...town, level: "exact" } : null;
  const d = t.file ? await load(t.id) : null;   // 番地の点が 1 つも無い町字（春野町など）は読まない
  if (d && preferParcel) {
    const hitP = parcel(d.p || {}, nums, "");
    if (hitP) return { label: label(t, hitP.nums, "p"), lat: hitP.pt[0], lon: hitP.pt[1], level: hitP.level, kind: "addr", src: "abr" };
  }
  if (d) {
    // 住居表示：街区・住居番号（・枝）
    const blk = d.r?.[String(nums[0])];
    if (blk && nums.length >= 2) {
      const pt = blk[`${nums[1]}-${nums[2]}`] || blk[String(nums[1])];
      if (pt) return { label: label(t, nums.slice(0, pt === blk[String(nums[1])] ? 2 : 3), "r"), lat: pt[0], lon: pt[1], level: "exact", kind: "addr", src: "abr" };
    }
    if (d.b?.[String(nums[0])]) {
      const pt = d.b[String(nums[0])];
      return { label: label(t, nums.slice(0, 1), "r"), lat: pt[0], lon: pt[1], level: nums.length === 1 ? "exact" : "block", kind: "addr", src: "abr" };
    }
    // 地番
    const hitP = parcel(d.p || {}, nums, "");
    if (hitP) return { label: label(t, hitP.nums, "p"), lat: hitP.pt[0], lon: hitP.pt[1], level: hitP.level, kind: "addr", src: "abr" };
  }
  // 「介良乙850」：地番は町字「介良」の下に「乙850」の形で入っている
  const last = t.name.slice(-1);
  if (ROMAN.includes(last)) {
    const parent = towns.find((x) => x.name === t.name.slice(0, -1));
    const dp = parent?.file ? await load(parent.id) : null;
    const hitP = dp && parcel(dp.p || {}, nums, last);
    if (hitP) return { label: label(t, hitP.nums, "p"), lat: hitP.pt[0], lon: hitP.pt[1], level: hitP.level, kind: "addr", src: "abr" };
  }
  return town;
}

function parcel(p, nums, pre) {
  for (let n = nums.length; n >= 1; n--) {
    const pt = p[pre + nums.slice(0, n).join("-")];
    if (pt) return { pt, nums: nums.slice(0, n), level: n === nums.length ? "exact" : "block" };
  }
  // 地番の頭（「340」）だけ合う枝番（「340-1」）
  const head = pre + nums[0] + "-";
  for (const [k, pt] of Object.entries(p)) if (k.startsWith(head)) return { pt, nums: nums.slice(0, 1), level: nums.length === 1 ? "exact" : "block" };
  return null;
}
