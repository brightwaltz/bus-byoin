// 住所の入力を比べる形にそろえる（addr.js が使う）。郵便番号の見分け（11/20）。
// 11/20 夜：国土地理院の住所検索（外部向けに公開された API ではない）に送るのをやめ、その結果の一致の段を決める関数
// （withCity・matchLevel・rankResults）と tests/find_check.mjs を消した。住所は手元のデータ（addr.js）だけで引く。

const KANJI = { "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
function kanjiNum(k) {
  if (!k.includes("十")) return Number([...k].map((c) => KANJI[c]).join(""));
  const [a, b] = k.split("十");
  return (a ? KANJI[a] : 1) * 10 + (b ? KANJI[b] : 0);
}

// 住所を比べる形に：全角→半角、空白を消す、「高知県」を外す、漢数字の丁目を数字に、番地・番・号・の・ハイフンの類をそろえる。
// 返すのは { town: 町名までの文字（最初の数字の前まで）, nums: 数の並び, chome: 最初の数が丁目か }
export function parseAddr(s) {
  let x = String(s).normalize("NFKC").replace(/[\s　]+/g, "").replace(/^高知県/, "");
  x = x.replace(/([〇一二三四五六七八九十]+)丁目/g, (_, k) => `${kanjiNum(k)}丁目`);
  const chome = /^[^\d]*\d+丁目/.test(x);
  x = x.replace(/(\d)丁目/g, "$1-").replace(/(\d)番地?の?/g, "$1-").replace(/(\d)号/g, "$1")
    .replace(/(\d)の(?=\d)/g, "$1-").replace(/(\d)[ー‐－―−–—](?=\d)/g, "$1-");
  const m = x.match(/^([^\d]*)(.*)$/);
  const nums = (m[2].match(/\d+/g) || []).map(Number);
  return { town: m[1], nums, chome };
}

export const isPostal = (q) => /^〒?\d{3}-?\d{4}$/.test(String(q).normalize("NFKC").replace(/[\s　]+/g, ""));
