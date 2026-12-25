// 判定の印。色を外しても形で見分けられるようにする：塗った緑の円＝往復できる（白い輪＝1 本で行ける、白い段＝途中で乗り換える。
// 段は 1 日の図の乗り換えと同じ形）、緑の輪＝短ければ往復できる、三角＝片道だけ、バツ＝行けない、四角に「終」＝受付は終わり、
// 黒い輪に「歩」＝歩いて行ける、横棒＝停留所なし、小さい点＝受付の情報なし、破線の輪に「?」＝データに便が見つからない
const GREEN = "#0B7A4B", DARK = "#4A5666", INK = "#121C2B", NAVY = "#14305C", DOT = "#7D8998", WHITE = "#fff";
const f2 = (v) => +v.toFixed(2);

// 半径 11 の目盛りで描く（白い縁を含む）
const circle = (r, fill, line = "none", w = 0, more = "") => `<circle r="${r}" fill="${fill}" stroke="${line}" stroke-width="${w}"${more}/>`;
const path = (d, line, w, fill = "none") => `<path d="${d}" fill="${fill}" stroke="${line}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const edged = (d, w, fill) => path(d, WHITE, w + 3.8, fill) + path(d, DARK, w, fill);
const letter = (s, size, c) => `<text y="${f2(size * 0.365)}" font-size="${size}" font-weight="700" fill="${c}" text-anchor="middle">${s}</text>`;
const disc = circle(11, WHITE) + circle(9.4, GREEN);
const SHAPES = {
  "乗り換えなしで往復": disc + circle(4.6, "none", WHITE, 2.4),
  "乗り換えれば往復": disc + path("M-4.9 4.7L-2.4 0H2.4L4.9 -4.7", WHITE, 2.6),
  "滞在が短ければ": circle(11, WHITE) + circle(7.7, WHITE, GREEN, 3.2),
  "片道だけ": edged("M0 -7.6L8.2 6.6H-8.2z", 2.8, WHITE),
  "行けない": edged("M-5.6 -5.6L5.6 5.6M5.6 -5.6L-5.6 5.6", 3.6),
  "受付は終わり": `<rect x="-9" y="-9" width="18" height="18" rx="2.5" fill="${DARK}" stroke="${WHITE}" stroke-width="2"/>` + letter("終", 13, WHITE),
  "歩いて行ける": circle(11, WHITE) + circle(8.8, WHITE, INK, 1.8) + letter("歩", 12, INK),
  "停留所が遠い": edged("M-5 0H5", 3.6),
  "受付なし": circle(5.4, WHITE) + circle(4, DOT),
  "見つからない": circle(11, WHITE) + circle(8.8, WHITE, DARK, 1.8, ' stroke-dasharray="3.4 2.13"') + letter("?", 13.5, DARK),
  "未設定": circle(8, WHITE) + circle(6.6, NAVY) + path("M-3 0H3M0 -3V3", WHITE, 2),
};

// 地図の SVG に置く印。r は白い縁までの半径。sel＝開いた病院（r は黒い輪の半径で、中の印はその 8 割）。印の無い判定（位置の情報なし）は空
export function markG(kind, x, y, r, sel = false) {
  const shape = SHAPES[kind];
  if (!shape) return "";
  const at = `translate(${f2(x)} ${f2(y)})`, g = `<g transform="${at} scale(${f2((sel ? r * 0.8 : r) / 11)})">${shape}</g>`;
  return sel ? `<circle cx="${f2(x)}" cy="${f2(y)}" r="${f2(r)}" fill="${INK}" stroke="${WHITE}" stroke-width="3"/>${g}` : g;
}

// 一覧と凡例の印（判定の言葉は、となりの文が持つ）
export function mark(kind, size, sel = false) {
  const c = size / 2;
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true" style="flex:none;display:block;forced-color-adjust:none">${markG(kind, c, c, sel ? c - 1.5 : c, sel)}</svg>`;
}
