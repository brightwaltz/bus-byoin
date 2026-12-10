// 高知市のほかの市（今は熊本市、試し B・11/23）の住所を、町名・丁目まで（町字の代表点）で引く。番地の点は入れていない。
// データは scripts/city_towns.py が作る site/data/<市>/towns.json。候補はどれも町名まで（pt: "town"）なので、画面では高知市の
// 町名までの候補と同じく、地図を寄せて「ここを家にする」を出す（家にはしない）。入力した文字は外に送らない。

import { parseAddr } from "./find.js";

const hira = (s) => String(s).normalize("NFKC").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const isKana = (s) => /^[ぁ-ゖァ-ヶー]+$/.test(s);
const MAX = 8;

// towns.json → 引きやすい形
export function prepCityTowns(j) {
  return {
    city: j.city, pref: j.pref,
    wards: [...new Set(j.towns.map((t) => t[0]).filter(Boolean))].sort((a, b) => b.length - a.length),
    towns: j.towns.map(([ward, oaza, chome, kana, lat, lon]) => ({ ward, oaza, chome, kana, lat, lon, name: oaza + (chome ? `${chome}丁目` : "") })),
  };
}

// q：入力。返すのは町名・丁目までの候補（最大 8）
export function townFind(D, q) {
  let s = String(q).normalize("NFKC").replace(/[\s　]+/g, "");
  if (D.pref && s.startsWith(D.pref)) s = s.slice(D.pref.length);
  if (s.startsWith(D.city)) s = s.slice(D.city.length);
  const ward = D.wards.find((w) => s.startsWith(w)) || null;
  if (ward) s = s.slice(ward.length);
  if (!s) return [];
  const p = parseAddr(s);
  const key = p.town;
  if (!key) return [];
  const inWard = (t) => !ward || t.ward === ward;
  const out = (xs) => xs.slice(0, MAX).map((t) => ({ label: `${D.city}${t.ward}${t.name}`, lat: t.lat, lon: t.lon, level: "town", pt: "town", kind: "addr", src: "abr" }));
  // 町名（大字・町）がそのまま合うもの（漢字か、かなで）
  let hit = D.towns.filter((t) => inWard(t) && t.oaza === key);
  if (!hit.length && isKana(key)) hit = D.towns.filter((t) => inWard(t) && t.kana === hira(key));
  if (hit.length) {
    // 最初の数を丁目とみる（「水前寺6丁目」「水前寺6-1-1」）。その丁目が無いか、数が無いときは、丁目の無い町字と丁目を並べる
    if (p.nums.length) {
      const ch = hit.filter((t) => t.chome === p.nums[0]);
      if (ch.length) return out(ch);
    }
    return out([...hit].sort((a, b) => a.chome - b.chome || a.ward.localeCompare(b.ward, "ja")));
  }
  // 町名の一部だけ（「水前」→ 水前寺1丁目…）
  const k = hira(key);
  return out(D.towns
    .filter((t) => inWard(t) && (t.oaza.includes(key) || t.kana.startsWith(k)))
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name, "ja") || a.chome - b.chome));
}
