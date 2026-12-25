// バスで通える病院マップの画面（11/24 夜に作品名の（仮）と画面の「試作」を外した）。見本の家は停留所のまとまり（groups.json）の位置。計算は calc.js（Python の home_compose.py と同じ式）、表は data/。
import { VERDICTS5, compose, homeStops, hospitalVerdictAt, windowsFor, bestByRides, fmt, hm, pointInRing, distM, walkSec } from "./calc.js";
import { prepTT, nowArrivals, latestLeave, exampleVisit, fewestRides, earliestReturn, soonerGo, soonerBack, NO_TRANSFER, jstNow, weekdayOf, mdw } from "./now.js";
import { isPostal } from "./find.js";
import { prepTowns, addrFind } from "./addr.js";
import { jpFind } from "./addr_jp.js";
import { prepCityTowns, townFind } from "./addr_town.js";
import { composeTT } from "./day.js";
import { loadShapes, cutLeg } from "./shape.js";
import { network, departures } from "./net.js";
import { prepBurden, burdenTimes } from "./burden.js";
import { SAMPLES_BY_CITY } from "./samples.js";
import { dayTables, dayRow, rowTrips, tripFit, arriveFrom, kindsByTime } from "./trips.js";
import { dayModel, rideStops } from "./day_model.js";
import { mark, markG } from "./marks.js";
import { span, timeX, hourLabels, dayChart, miniChart } from "./day_view.js";
import { sizes, house, fitOpen, fitStart, startHeight, samplePlates, fitPhone, fitList, link, drops, listDrop, routeLines, transfers, edges, nearby, placeNames, townNames } from "./map_view.js";
import { place, kindWord, rowWord, owner, rideRows, arriveOf, offRow, moreTrips, goWords, soonerWords, deptWords, backWords, realHome, pastWords, split2, brief, why, stateWords, leaveWords, chartLabel, timeText, stepLabel, numbers, groups, farWords, foot } from "./words.js";

const L = window.L;
// 市（11/23、試し B）：# に「kumamoto」（#kumamoto だけでも、#kumamoto&lat=… でも）があれば熊本市（試し）。それ以外は高知市で、
// 今までと同じ道（表 data/base.json・data/h と calc.js の compose）。熊本市は表を持たず、時刻表から day.js の composeTT で出す。
// 市を替えるときは # を替えてページを読み直す（1 ページで読むのは 1 市だけ）
// 全国の市区町村（11/23 夜、scripts/nation_bundle.py の束）：# の最初の鍵が m<5 桁の市区町村コード>（#m23425 など）ならその市区町村。
// 束は熊本市と同じ形で、data/nation/index.json から引いたまとめのファイル（c<5 桁>.json・p<県 2 桁>.json）で読む。
// KUMA は「時刻表だけで計算する市」（熊本市と全国の束）、NATION は全国の束
const cityOf = (hash) => {
  const p = new URLSearchParams(hash.slice(1));
  const k = [...p.keys()][0] || "";
  if (k === "kumamoto" || /^m\d{5}$/.test(k)) return k;
  return p.has("kumamoto") ? "kumamoto" : "kochi";
};
const CITY = cityOf(location.hash);
const NATION = /^m\d{5}$/.test(CITY);
const KUMA = CITY !== "kochi";
const CODE = NATION ? CITY.slice(1) : null;   // 全国の束の市区町村コード（5 桁）
let CITY_NAME = CITY === "kumamoto" ? "熊本市" : NATION ? "この市区町村" : "高知市";   // 全国の束は読んだ後に base.city_name にする
if (CITY === "kumamoto") document.body.classList.add("city-kumamoto");
if (NATION) document.body.classList.add("city-nation");   // 高知市だけのもの（地区ごと・冒頭の数字）を隠すのは熊本市と同じ。見本の家は samples.js にある市だけ出す（12/10）
const SAMPLES = [
  { label: "はりまや橋（中心部）", lat: 33.559394, lon: 133.543262 },
  { label: "長浜（南）", lat: 33.502108, lon: 133.545079, to: "高知医療センター" },   // to＝最初の画面に結果を出す病院
  // t＝家を開いた後の知らせで勧める時刻：土佐山から 15 時に出ると、帰りのバスが早く終わるので内科の 22 院が「滞在が短ければ」になる
  // （ほかの見本では、滞在が短ければ・片道だけが一度も出ない）
  { label: "土佐山（北の山あい）", lat: 33.634663, lon: 133.528699, t: "15:00" },
  { label: "春野町西分（バス停が遠い）", lat: 33.5102, lon: 133.4955 },   // 町字の代表点。500m 以内に標柱が無い例（11/22、見直しで対比を求められた）
];
const samples = () => (CITY === "kochi" ? SAMPLES : SAMPLES_BY_CITY[CITY] || []);
const demoHome = () => samples().find((s) => s.to) ?? samples()[0];   // 最初の画面に結果を出す見本の家
const sampleName = (s) => ({ name: s.label.replace(/（.*$/, ""), sample: true, t: s.t });
// 位置の情報が無い病院（11/28 回 6 の F6）：全国の束で 4,251 院中 82 院、医療情報ネットに座標が無く (0, 0) になっている。
// 判定の前に「位置の情報なし」にし、地図に印を置かず、一覧の末尾に回す（計算は変えない。束の作り直しで住所から位置を出すのは次の周以降）
const noPos = (h) => !h.lat || !h.lon;
// 全国の一覧（data/nation/index.json、scripts/nation_index.py）。初めて要るときに 1 回だけ読む（読めなければ null）。
// cities[5 桁] = [都道府県, 市区町村, 状態, 鍵か null, 停留所の近い病院, 病院, そろい（0〜1 か null）, ファイル名か null]、alias は区→市
let nationP = null;
function loadNation() {
  nationP ??= fetch("data/nation/index.json").then((r) => (r.ok ? r.json() : null)).catch((err) => { console.warn("全国の一覧", err); return null; });
  return nationP;
}
// 全国の町名の候補（lg：6 桁の地方公共団体コード）の市区町村。政令市の区は市にまとめる
function nationOf(idx, lg) {
  const c5 = String(lg).slice(0, 5);
  const code = idx.alias?.[c5] || c5;
  const e = idx.cities[code];
  return e ? { code, e } : null;
}
// 判定を出していない理由（状態ごと）
function nationWhy(e) {
  const [, name, st, , , , ratio] = e;
  const r = ratio === null || ratio === undefined ? "" : `（国土数値情報のバス停のうち、近くに時刻表データの停留所があるのは ${Math.round(ratio * 100)}%）`;
  return {
    few: `${name}は、主なバス会社の時刻表データが、公開されている時刻表データ（GTFS データリポジトリほか）にそろっておらず${r}、外来の受付時間のある病院の 500m 以内に時刻表データの停留所が無いため、判定を出していません。`,
    nostop: `${name}は、外来の受付時間のある病院の 500m 以内に、時刻表データの停留所がありません。`,
    nobus: `${name}には、国土数値情報（2022 年）に路線バスの停留所がありません。`,
    nohosp: `${name}には、医療情報ネットに外来の受付時間が載っている病院がありません。`,
    fail: `${name}は、計算の確かめが通らなかったので、まだ出していません。`,
  }[st] || `${name}の判定はありません。`;
}
// 判定のある状態：ok（主なバス会社の時刻表データがそろう層）と part（一部の層。11/24 の決め事の追記 7）
const OKS = new Set(["ok", "part"]);
// 一部の層の画面か（initNation で決める）。一部の層では「無い」と言い切らない（便が増えても判定は悪くならないので、判定は下限）
let PART = false;
// 判定のある市区町村の数（高知市・熊本市を除く）。st を渡すとその層だけ
const nationOkCount = (idx, st) => Object.entries(idx.cities).filter(([c, e]) => (st ? e[2] === st : OKS.has(e[2])) && !["39201", "43100"].includes(c)).length;
// 中核市（11/25、決め事 追記 11）：総務省「中核市一覧」（令和5年4月1日現在、62 市）https://www.soumu.go.jp/main_content/000885088.pdf
// の市区町村コード（全国の一覧 index.json の名前で引いた）。一覧で状態が ok の市を「市区町村」の一覧の先頭の「主な市」に出す（ラジオに名前のある市は除く）。
// 並びと中身は tests/test_named_cities.py が照らす
const CHUKAKU = new Set([
  "01202", "01204", "02201", "02203", "03201", "05201", "06201", "07201", "07203", "07204", "08201", "09201", "10201", "10202",
  "11201", "11203", "11222", "12204", "12217", "13201", "14201", "16201", "17201", "18201", "19201", "20201", "20202", "21201",
  "23201", "23202", "23203", "23211", "25201", "27203", "27205", "27207", "27210", "27212", "27215", "27227", "28201", "28202",
  "28203", "28204", "29201", "30201", "31201", "32201", "33202", "34202", "34207", "35201", "37201", "38201", "39201", "40203",
  "42201", "42202", "44201", "45201", "46201", "47201",
]);
// 閉院などを地方厚生局の保険医療機関の一覧（2026 年 12 月 1 日時点）と照らした市（12/10、docs/閉院の照合.md）。
// 熊本市・全国の束の画面では、出典と受付時間の注意に「照らした」と書き、hospital_info.json の外した病院のうちその市の分だけを出す
const CLOSURE_CHECKED = new Set(["06201", "23100", "24201", "30201", "33100", "34100", "36201", "41201", "43100", "44201"]);
const CLOSURE_TEXT = "地方厚生局の保険医療機関の一覧（2026 年 12 月 1 日時点）";
const closureCode = () => (CITY === "kumamoto" ? "43100" : CODE);
// 時刻表の照合（12/10、docs/時刻表の照合_10市.md）：事業者の Web の時刻表と照らした市 {市区町村コード: [選んだ区間, 照らせた区間]}。
// 照らせた区間はすべて発の時刻が同じだった（食い違い 0）。照らせなかったのは、停留所の時刻が公表されていない区間
const TT_CHECKED = { "06201": [10, 10], "23100": [10, 10], "24201": [10, 10], "30201": [10, 10], "33100": [10, 8], "34100": [10, 10], "36201": [10, 10], "41201": [10, 10], "43100": [10, 10], "44201": [10, 10] };
const ttChecked = () => (KUMA ? TT_CHECKED[closureCode()] : null);   // 熊本市・全国の束の市区町村コード（高知市は使わない）
// 候補・選択に添える層の言葉
const layerText = (e) => (e[2] === "part" ? "判定あり（一部のデータ）" : "判定あり");   // 11/25 追記 12：「試し」を外す
const ORDER = ["歩いて行ける", ...VERDICTS5, "停留所が遠い", "未設定", "受付は終わり", "受付なし", "位置の情報なし"];   // 歩いて行ける病院を先頭に（11/22、56 番目に埋もれていた）

// day は曜日（受付の枠を引く）。date は日付（tt.json の同じ便の日のどれか、曜日だけで見るときは null）。
// t は家を出る時刻（その日の 0 時からの秒、決めないときは null）。nowArr は t に出たときの病院ごとの a・a1
const state = {
  base: null, ring: null, tt: null, home: null, homeName: null, nearFrom: null, comp: null, day: "水", dept: "内科", sel: null,
  date: null, t: null, reason: null, nowArr: null, nowKey: "",
  userWhen: false,   // 日付・曜日・時刻を自分で選んだとき true。そのときだけ # に残す（開き直すと今の時刻になるように）
  burden: null, burdenP: null, bt: null, btKey: "",   // 片道 最短（data/burden.json、家を置いて内科のときに初めて読む）と家ごとの値
  tables: null, dayKey: "", ends: [6, 22], rounds: null,   // 便の表（家ごと）と、軸の端（時）・時刻ごとの往復できる院の数（曜日・診療科ごと）
  edge: null,        // 市の境の線
  net: null,         // 路線網の、太さの段ごとの折れ線（高知市だけ）
  rows: [], names: [], towns: [], marks: [],   // 1 院ごとの判定と便・病院の呼び名・地図に置く町の名前・いま地図に出ている印
  listed: new Set(), more: new Set(), listAt: [0, 0],   // 一覧に出している院・「ほかの N 院」を開いた段・病院を開く前のスクロール位置
  demo: undefined, demoP: null,   // 最初の画面の見本（計算の前は undefined、出さない市は null）と、その計算
  seek: false, moved: false, chart: null, model: null, step: null,   // 探す欄に戻っている・地図を動かした・図の寸法・途中の停留所と経路・1本前と1本後で替えた便
};
const $ = (id) => document.getElementById(id);
// 出典の頁（12/9 夜に利用条件を読んだ。国土数値情報の P11 2022・N03 2025 は CC BY 4.0 で出典に当該ページの URL、ナビイは PDL1.0）
const SRC = {
  ksjN03: "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2025.html",
  ksjP11: "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P11-2022.html",
  navii: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html",
  pdl: "https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
  ccby: "https://creativecommons.org/licenses/by/4.0/deed.ja",
};
const extLink = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text ?? href)}</a>`;
const NAVII_CREDIT = () => `厚生労働省「医療情報ネット（ナビイ）」オープンデータ（2026 年 6 月 1 日時点。${extLink(SRC.navii)}、${extLink(SRC.pdl, "PDL1.0")}）を加工して作成`;
const N03_CREDIT = (detail) => `「国土数値情報（行政区域データ）」（国土交通省、${extLink(SRC.ksjN03)}、${extLink(SRC.ccby, "CC BY 4.0")}）${detail}を加工して作成`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const minutes = (sec) => Math.max(1, Math.round(sec / 60));
// ---------- 地図 ----------
// 指で触るだけの端末（スマホ・タブレット）では、1 本指でなぞるとページが動き、地図は 2 本指で動かす（11/23、住民役「1 本指でなぞると
// 地図が動いてページが動かない」）。Leaflet は dragging を切ると touch-action が pan-x pan-y になり、2 本指のつまみで寄せ・動かしができる
const TOUCH_ONLY = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
const map = L.map("map", { zoomControl: false, dragging: !TOUCH_ONLY, zoomSnap: 0, zoomAnimation: false });   // 縮尺は図に合わせて半端な値になる。上に描く線と一緒に動かすので、寄せる動きは付けない
L.control.zoom({ zoomInTitle: "拡大", zoomOutTitle: "縮小" }).addTo(map);
map.on("popupopen", ({ popup }) => popup.getElement().querySelector(".leaflet-popup-close-button")?.setAttribute("aria-label", "閉じる"));
// 全国の束は位置を読んでから境界に合わせる（それまで地図は空）
if (!NATION) map.setView(KUMA ? [32.8031, 130.7079] : [33.5597, 133.5311], KUMA ? 12 : 13);
const TILE_ATTR = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>';
// 外の画像を読めない非公開の確認用ページでは、同梱した淡色地図を使う（そのページの index.html だけに <meta name="tile-pack"> がある）。
// 公開する画面には同梱せず、地理院のサーバーからその場で読む（docs/規約.md「地理院タイル」）
const TILE_PACK = document.querySelector('meta[name="tile-pack"]')?.content;
if (TILE_PACK) packTiles(TILE_PACK).addTo(map);
else L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", { maxZoom: 18, minZoom: 9, attribution: TILE_ATTR }).addTo(map);

// 同梱のタイル：64 枚ずつ 1 枚の WebP（8×8）にまとめてあり、index.json の t が「z/x/y → [絵の番号, 何枚目]」。
// その縮尺のタイルが無ければ、上の縮尺のタイルを拡大して見せる（同梱は高知が 16 まで）
function packTiles(indexUrl) {
  const dir = indexUrl.replace(/[^/]*$/, "");
  const idx = fetch(indexUrl).then((r) => r.json());
  const Pack = L.GridLayer.extend({
    createTile(c, done) {
      const el = document.createElement("div");
      idx.then((ix) => {
        for (let k = 0; k <= c.z - 9; k++) {
          const x = c.x >> k, y = c.y >> k;
          const hit = ix.t[`${c.z - k}/${x}/${y}`];
          if (!hit) continue;
          const f = ix.files[hit[0]];
          const col = hit[1] % f.w, row = Math.floor(hit[1] / f.w);
          const s = 256 << k;   // 拡大したときの元のタイル 1 枚の大きさ
          el.style.backgroundImage = `url("${dir}${f.f}")`;
          el.style.backgroundSize = `${f.w * s}px ${f.h * s}px`;
          el.style.backgroundPosition = `${-(col * s + (c.x - (x << k)) * 256)}px ${-(row * s + (c.y - (y << k)) * 256)}px`;
          const im = new Image();   // 絵を読み終えてから出す（読み終える前に出すと白く光る）。同じ絵は 2 回目から手元にある
          im.onload = () => done(null, el);
          im.onerror = () => done(new Error(f.f), el);
          im.src = `${dir}${f.f}`;
          return;
        }
        done(null, el);
      }).catch((e) => done(e, el));
      return el;
    },
  });
  return new Pack({ maxZoom: 18, minZoom: 9, attribution: `${TILE_ATTR}（この写しに同梱）` });
}
// ---------- 淡い地図のすぐ上に敷く物（高知市だけ） ----------
// 経路と印の下の、路線網と地区の塗り。最初の画面のほかは、路線網を経路より目立たない淡い色にし、地区ごとの画面では塗りの上に白で描く
map.createPane("under").style.zIndex = 300;
const under = L.layerGroup().addTo(map), underCanvas = L.canvas({ pane: "under" });
const NET = {
  start: [["#B4C2D6", 1.4], ["#97ABC8", 2], ["#7390B8", 3], ["#4A6FA3", 4.6], ["#1F4A86", 7]],
  route: [["#CBD5E3", 1.2], ["#B9C6D9", 1.8], ["#9FB1CB", 2.8], ["#8199BC", 4.4], ["#6381AC", 6.6]],
  area: [["#fff", 0.7], ["#fff", 0.9], ["#fff", 1.3], ["#fff", 2], ["#fff", 3]],
};
const netLines = (name, k) => (state.net ?? []).map((lines, i) => L.polyline(lines, { renderer: underCanvas, interactive: false, color: NET[name][i][0], weight: NET[name][i][1] * k }));
let underNow = "";
function drawUnder() {
  const scr = screenNow(), phone = !PC.matches, name = scr === "start" || scr === "area" ? scr : "route";
  $("netleg").hidden = !state.net || scr !== "start";
  $("area-net").hidden = !state.net || scr !== "area";
  const key = [name, phone, !!state.net, scr === "area" && area.data && area.L].join();
  if (key === underNow) return;
  underNow = key;
  under.clearLayers();
  for (const q of scr === "area" ? areaLayers(phone) : netLines(name, !phone ? 1 : name === "start" ? 0.7 : 0.8)) q.addTo(under);
}
// 路線網は、画面が出てから読んで数える
async function addNet() {
  await painted();
  const P = await loadShapes();
  if (!P) return;
  await painted();
  state.net = network(P);
  drawUnder();
}

// ---------- 地図の上に描く物 ----------
// 印・経路・名前・つなぎの線は、地図と同じ大きさの SVG 1 枚（吹き出しより下）と、地図の外へ続く線の #ties に描く。
// 位置は画面の px なので、地図が動くか大きさが変わるたびに描き直す（requestAnimationFrame で 1 回にまとめる）
const over = map.createPane("over").appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
over.setAttribute("aria-hidden", "true");
let frame = 0;
const redraw = () => { frame ||= requestAnimationFrame(draw); };
map.on("move zoom", redraw);
// 見本の家の名札は地図の外に重ねたボタンなので、吹き出しが開いている間は出さない（吹き出しのボタンの上に載って、押し間違える）
const plateBox = document.querySelector(".samples");
map.on("popupopen popupclose", (e) => { plateBox.inert = e.type === "popupopen"; redraw(); });
// 押すと Leaflet が地図に focus を移すので、:focus-visible だけではキー操作と見分けられない（枠は style.css）
map.getContainer().addEventListener("pointerdown", (e) => e.currentTarget.classList.add("pressed"), true);
addEventListener("keydown", () => map.getContainer().classList.remove("pressed"), true);

const ink = (d, w) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${w + 5}"/><path d="${d}" fill="none" stroke="#121C2B" stroke-width="${w}"/>`;
const part = (x, y, w, h, s) => `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${s}</svg>`;   // はみ出す分を切る
const words = (x, y, s, size, { color = "#121C2B", anchor = "start", weight = 700, halo = 0 } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}"${halo ? ` stroke="#fff" stroke-width="${halo}" stroke-linejoin="round" paint-order="stroke"` : ""}>${s}</text>`;

function draw() {
  frame = 0;
  const a = app.getBoundingClientRect(), b = map.getContainer().getBoundingClientRect(), { width, height } = b, scr = screenNow();
  if (!state.rows.length || !width) { over.innerHTML = $("ties").innerHTML = ""; return; }
  const phone = !PC.matches, open = scr === "open", list = scr === "list", first = scr === "start", demo = first && state.demo, size = sizes(map.getZoom(), phone, first);
  const px = ([lat, lon]) => { const p = map.latLngToContainerPoint([lat, lon]); return [p.x, p.y]; };
  over.setAttribute("width", width);
  over.setAttribute("height", height);
  L.DomUtil.setPosition(over, map.containerPointToLayerPoint([0, 0]));
  if (scr === "area") { state.marks = []; $("ties").innerHTML = ""; over.innerHTML = areaOver(px, width, height); return; }
  const home = demo ? px([demo.home.lat, demo.home.lon]) : !first && state.comp && px([state.home.lat, state.home.lon]), sel = demo ? demo.q : open && rowOf(state.sel), hosp = sel && !noPos(sel.h) ? px([sel.h.lat, sel.h.lon]) : null;

  // 最初の画面の印は、見本の家から往復できる院だけ。見本を出さない市では全部の院、見本の計算が済むまでは無し
  const rows = demo ? demo.rows.filter((q) => ROUND.includes(q.kind)) : first && state.demo === undefined ? [] : state.rows;
  const hs = rows.filter((q) => q !== sel && !noPos(q.h)).map((q) => {
    const [x, y] = px([q.h.lat, q.h.lon]);
    return { x, y, m: state.comp ? q.dist : Infinity, kind: first && !demo && q.kind !== "受付なし" ? "未設定" : markOf(q.kind), id: q.h.id, title: q.name, name: first || (phone && (open || !state.listed.has(q.h.id))) ? "" : q.name };
  });
  const E = edges(hs, { width, height, r: size.mark, phone, open: !list });
  state.marks = E.shown;

  // つなぎの線：開いた画面は図の 2 本の線へ、一覧はつまみの段の線へ
  const c = chartOnMap();
  const T = c && home && hosp ? (phone ? drops : link)({ home, hosp, width, height, chart: c })
    : list && !noHomeStop() ? listDrop({ home, y: phone ? height + AXIS_Y : height, x1: (phone ? 0 : width) + axisX().b, width, height, marks: E.shown, phone }) : { pts: [] };
  const ties = (T.hosp ? ink(T.hosp, phone ? 2.6 : 3) : "") + (T.home ? ink(T.home, phone ? 4 : 5) : "");
  const ways = (demo ? demo.ways : open && home && hosp && state.model?.id === state.sel ? state.model.ways : []).map((w) => ({ dir: w.dir, rides: w.rides.map((r) => ({ ...r, pts: r.pts.map(px) })) }));
  const R = routeLines(ways, { home, hosp, width: size.route });
  if (first) R.transfers = [];   // 乗り換えは図の段で分かる（はりまや橋の家と同じ場所になる）

  // 家の近くに停留所が無いときは、いちばん近い停留所まで点線
  const stop = list && noHomeStop() ? nearestStopTo(state.home.lat, state.home.lon) : null, sp = stop && px([stop[2], stop[3]]);
  const boxes = [...document.querySelectorAll(".map .leaflet-bar, .src-map")].map((el) => el.getBoundingClientRect()).filter((q) => q.width).map((q) => [q.left - b.left, q.top - b.top, q.right - b.left, q.bottom - b.top]);
  // 「家を出る時刻を決める」（決めた後は「10:20 に家を出る」）は家の線のすぐ上。線の角が近ければ、角の左へ寄せる
  const corner = T.pts[0]?.at(-2)[0], askX = list && corner > width - 210 && corner < width ? corner - 12 : width - 20;
  if (list && !phone && !stop) boxes.push([askX - (state.nearFrom ? 270 : 216), height - 54, askX + 20, height]);
  const wait = state.t === null && !phone && !first && T.home, ry = open ? c?.yHome : height;
  const plates = first && state.demo !== undefined && !plateBox.inert ? placeSamples(px, { hosp, width, height, phone, marks: E.shown, lines: R.lines, ties: T.pts, boxes }) : [];
  boxes.push(...plates.flatMap((q) => q.boxes));
  const N = placeNames({
    width, height, phone, marks: E.shown, out: E.out, fade: E.fade, lines: R.lines, transfers: R.transfers, ties: sp ? [[home, sp]] : T.pts, boxes, timed: state.t !== null,
    home: home ? { at: home, name: first ? "" : homeNames().plate } : { at: [-999, -999], name: "" }, hosp: hosp ? { at: hosp, name: sel.name } : stop ? { at: sp, name: stop[0] } : null,
    towns: state.towns.map((q) => { const [x, y] = px([q.lat, q.lon]); return { x, y, name: q.name }; }).filter((q) => q.x > 0 && q.y > 0 && q.x < width && q.y < height),
    ask: wait && open ? [width - 175, ry - 27, width - 20, ry - 8] : null,
  });
  const ask = wait && (list || N.ask) ? words(askX, ry - 13, "家を出る時刻を決める", list ? 16 : 15, { anchor: "end", halo: 5 }) : "";

  over.innerHTML = ties + R.svg + E.shown.map((q) => markG(q.kind, q.x, q.y, q.r)).join("") + transfers(R.transfers, size.transfer) + N.map +
    // 2 列のときは、地図の右の端を白くぼかして図の線へつなぐ。つなぎの線と、右の端に寄せた名前はその上
    (phone ? "" : `<linearGradient id="fade"><stop stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient><rect x="${width - E.fade}" width="${E.fade}" height="${height}" fill="url(#fade)"/>${part(width - E.fade, 0, E.fade, height, ties)}`) + plates.map((q) => q.line).join("") + N.leaders + ask +
    (sp ? `<path d="M${home}L${sp}" stroke="#fff" stroke-width="7"/><path d="M${home}L${sp}" stroke="#121C2B" stroke-width="3" stroke-dasharray="1 8" stroke-linecap="round"/><circle cx="${sp[0]}" cy="${sp[1]}" r="8" fill="#fff" stroke="#121C2B" stroke-width="4"/>` : "") +
    (home && !first ? house([home[0], home[1] - 1], size.house) : "") + (hosp ? markG(markOf(sel.kind), ...hosp, size.pin, true) : "") + N.top;
  $("ties").innerHTML = ties && `<g transform="translate(${b.left - a.left} ${b.top - a.top})">${part(width, -60, 800, height + 460, ties)}${part(0, height, width, 400, ties)}</g>`;
}
// 図の 2 本の線の左の端。地図の入れ物の左上からの px
function chartOnMap() {
  if (!state.chart) return null;
  const c = state.chart, d = $("day-chart").firstElementChild.getBoundingClientRect(), b = map.getContainer().getBoundingClientRect(), dx = d.left - b.left, dy = d.top - b.top;
  return { xHome: c.xHome + dx, yHome: c.yHome + dy, xHosp: c.xHosp + dx, yHosp: c.yHosp + dy };
}

// 見本の家のボタンを置く。left・top は名札の左上、--x・--y はそこから見た家の印の場所
function placeSamples(px, env) {
  const els = [...document.querySelectorAll(".samples button")];
  const size = (el, bare) => { el.classList.toggle("bare", bare); return [el.offsetWidth, el.offsetHeight]; };
  const homes = samples().map((s, k) => {
    const own = s === state.demo?.home, small = own ? size(els[k], false) : null, [w, h] = size(els[k], els[k].matches(".own"));
    return { at: px([s.lat, s.lon]), w, h, own, small };
  }), P = samplePlates({ homes, ...env });
  els.forEach((el, k) => {
    const { left, top, dir, two } = P[k], [x, y] = homes[k].at;
    el.style.cssText = `left:${left}px;top:${top}px;--x:${x - left}px;--y:${y - top}px;visibility:visible`;
    el.dataset.dir = dir;
    if (homes[k].own) el.classList.toggle("bare", !two);
  });
  return P;
}

// 地図の窓を、いまの画面に合わせる。利用者が地図を動かした後は合わせ直さない（線だけ描き直す）
let fitting = false;
map.on("dragstart zoomstart", () => { if (!fitting) state.moved = true; });
function fitMap() {
  map.invalidateSize({ pan: false });
  const { x: width, y: height } = map.getSize(), scr = screenNow(), phone = !PC.matches;
  if (state.moved || Math.min(width, height) < 100 || !state.base || (scr === "start" && state.demo === undefined)) return;
  const at = ({ lat, lon }) => [lat, lon], home = state.comp && at(state.home), sel = scr === "open" && rowOf(state.sel).h, bounds = (pts, padding, maxZoom) => map.fitBounds(L.latLngBounds(pts), { padding: [padding, padding], maxZoom, animate: false });
  const view = (v) => map.setView([v.lat, v.lon], v.zoom, { animate: false });
  fitting = true;
  if (scr === "area") bounds(state.ring.map(([x, y]) => [y, x]), phone ? 8 : 16, 15);
  else if (scr === "start" && state.demo) {
    const { home: h, q, ways } = state.demo, o = { home: at(h), hosp: at(q.h), pts: ways.flatMap((w) => w.rides.flatMap((r) => r.pts)), width, height };
    view(phone ? fitPhone(o) : fitStart({ ...o, ...chartOnMap(), homes: samples().map(at) }));
  } else if (scr === "start") bounds(samples().length ? samples().map(at) : state.ring.map(([x, y]) => [y, x]), phone ? 30 : 90, 15);
  else if (scr === "list") {
    const hs = state.base.hospitals.map((h, i) => ({ ...h, kind: judge(h, i, null).kind }));
    if (noHomeStop()) { const [, , lat, lon] = nearestStopTo(...home); hs.push({ lat, lon }); }   // いちばん近い停留所も窓に入れる
    view(fitList({ home, hs, width, height, phone }));
  }
  else if (sel && !noPos(sel)) {
    const c = state.chart, pts = state.model?.id === sel.id ? state.model.ways.flatMap((w) => w.rides.flatMap((r) => r.pts)) : [];
    if (!home) view({ ...sel, zoom: 15 });
    else if (!c) bounds([home, at(sel)], phone ? 50 : 120, 16);
    else if (phone) view(fitPhone({ home, hosp: at(sel), pts, width, height }));
    else view(fitOpen({ home, hosp: at(sel), pts, width, height, ...chartOnMap() }));
  }
  fitting = false;
  redraw();
}
new ResizeObserver(() => { fitMap(); redraw(); }).observe(map.getContainer());
// 最初の画面の図は、探した答えが出て入れ物が低くなったら描き直す
new ResizeObserver(() => { if (screenNow() === "start" && state.demo) { fillStart(); redraw(); } }).observe($("day-chart"));
// 探した答えが出て、下の地図と図の場所が変わったら、つなぐ線を描き直す
new ResizeObserver(redraw).observe($("find"));

// 地図を押したとき：近くに印があれば病院を開く（重なっていれば名前と判定の一覧から選ぶ）。無ければそこを家にする。指で触るだけの端末では、
// なぞるつもりで触れても画面が替わらないように、どちらも吹き出しで確かめてからにする
map.on("click", (e) => {
  if (screenNow() === "area") return pickArea(e.latlng);
  const near = nearby(state.marks, [e.containerPoint.x, e.containerPoint.y]);
  if (near.length > 1 || (near.length && TOUCH_ONLY)) pickHospital(e.latlng, near);
  else if (near.length) openMark(near[0].id);
  else if (TOUCH_ONLY) pickHome(e.latlng, "");
  else setHome(e.latlng.lat, e.latlng.lng, { fit: !state.home || state.seek });   // 家を直すときは、地図を動かさない
});
map.on("mousemove", (e) => {
  const near = nearby(state.marks, [e.containerPoint.x, e.containerPoint.y]), el = map.getContainer();
  el.style.cursor = near.length || (screenNow() === "area" && cellAt(e.latlng)) ? "pointer" : "";
  el.title = near.length === 1 ? near[0].title : "";
});
function popup(latlng, html) {
  const div = document.createElement("div");
  div.className = "pick";
  div.innerHTML = html;
  L.DomEvent.disableClickPropagation(div);
  L.popup({ autoPanPadding: [16, 16], maxWidth: 250 }).setLatLng(latlng).setContent(div).openOn(map);
  return div;
}
function pickHospital(latlng, near) {
  popup(latlng, `<ul>${near.map((q) => { const { kind, name } = (screenNow() === "start" && state.demo ? state.demo.rows : state.rows).find((p) => p.h.id === q.id); return `<li><button type="button" data-id="${q.id}">${icon(kind)}<span>${esc(name)}<br><span class="small">${esc(word(kind, "legend"))}</span></span></button></li>`; }).join("")}</ul>`)
    .addEventListener("click", (e) => { const b = e.target.closest("[data-id]"); if (b) openMark(b.dataset.id); });
}
// 最初の画面の印は、見本の家から見た判定なので、その家のまま開く
const openMark = (id) => (screenNow() === "start" && state.demo ? openDemo(id) : openHospital(id));
// 「ここを家にする」の吹き出し。text は上に添える説明（町名までの住所のとき）
function pickHome(latlng, text) {
  popup(latlng, `${text ? `<p>${text}</p>` : ""}<button type="button" class="pick-home">ここを家にする</button>`)
    .querySelector("button").addEventListener("click", () => setHome(latlng.lat, latlng.lng));
}
// 1 本指でなぞったときに「地図は 2 本指で動かします」と出す（指で触るだけの端末）
if (TOUCH_ONLY) {
  const el = map.getContainer();
  const hint = document.createElement("div");
  hint.className = "map-hint";
  hint.setAttribute("aria-hidden", "true");
  hint.textContent = "地図を動かすときは 2 本指で";
  el.appendChild(hint);
  // いつも出しておく案内（触ったときに少し出るだけでは気づかれない）
  document.querySelector(".src-map").append(document.createElement("br"), "地図は 2 本指で動かします");
  let timer = null;
  el.addEventListener("touchmove", (ev) => {
    if (ev.touches.length !== 1) return;
    hint.classList.add("show");
    clearTimeout(timer);
    timer = setTimeout(() => hint.classList.remove("show"), 1500);
  }, { passive: true });
}

// ---------- 読み込み ----------
async function init() {
  if (KUMA) $("city-data").innerHTML = "";   // 高知市の説明（index.html）は、熊本市・全国の束では読んだ後に差し替える
  setupCity();
  if (NATION) return initNation();
  const [base, ring, tt] = await Promise.all([
    fetch(KUMA ? "data/kumamoto/base.json" : "data/base.json").then((r) => r.json()),
    fetch(KUMA ? "data/kumamoto/city.json" : "data/kochi_city.json").then((r) => r.json()),
    fetch(KUMA ? "data/kumamoto/tt.json" : "data/tt.json").then((r) => r.json()),
  ]);
  return initCity(base, ring, tt);
}

// 全国の束：一覧（data/nation/index.json）で状態が ok・鍵がこの画面のものなら、まとめのファイルから束を引く。
// そうでなければ判定が無い理由と、高知市に戻るリンクを出す
async function initNation() {
  const idx = await loadNation();
  const e = idx?.cities?.[CODE];
  if (!e || !OKS.has(e[2]) || e[3] !== CITY || !e[7]) return noNation(idx, e);
  const pack = await fetch(`data/nation/${e[7]}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  const b = pack[CODE];
  if (!b) return noNation(idx, null);
  state.nation = e;
  PART = e[2] === "part";
  if (PART) partMode();
  state.credits = b.credits || null;
  if (b.towns) { addrData.cityTowns = prepCityTowns(b.towns); addrData.cityTownsSrc = b.towns.source; }
  CITY_NAME = b.base.city_name;
  return initCity(b.base, b.city, b.tt);
}
function noNation(idx, e) {
  map.setView([33.5597, 133.5311], 13);
  const name = e ? e[1] : "この市区町村";
  cityName(name);
  // 高知市・熊本市（今の画面）は鍵 kochi・kumamoto。m の鍵で開いたときはそちらへ
  const other = e && OKS.has(e[2]) && e[3] !== CITY ? `<p><a href="${e[3] === "kochi" ? "#" : `#${esc(e[3])}`}">${esc(e[1])}の画面を開く</a></p>` : "";
  const why = e ? (OKS.has(e[2]) ? "" : nationWhy(e)) : idx ? "市区町村の一覧（全国）に、この番号の市区町村がありません。" : "市区町村の一覧（全国）を読み込めませんでした。";
  $("trial").innerHTML = other ? `<p><b>${esc(name)}は、別の画面で判定を出しています。</b></p>${other}${e[3] === "kochi" ? "" : `<p><a href="#">高知市に戻る</a></p>`}`
    : `<p><b>この市区町村の判定はありません。</b></p>${why ? `<p>${esc(why)}</p>` : ""}<p><a href="#">高知市に戻る</a></p>`;
  $("trial").setAttribute("aria-label", `${name}の表示について`);
  $("trial").hidden = false;
  $("city-data").hidden = true;
  say(other ? `${name}は、別の画面で判定を出しています。` : `${name}の判定はありません。`);
}

async function initCity(base, ring, tt) {
  if (CITY === "kumamoto") {
    // 熊本市（試し）：出典は束の credits.json（事業者・ライセンス・版）。病院の公表情報・版の確かめ・閉院の除外は無い
    state.credits = await fetch("data/kumamoto/credits.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    // 住所の町名・丁目の一覧（scripts/city_towns.py）。出典の更新日にも使うので最初に読む。無くても画面は動く
    const towns = await fetch("data/kumamoto/towns.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (towns) { addrData.cityTowns = prepCityTowns(towns); addrData.cityTownsSrc = towns.source; }
  } else if (!NATION) {
  // 病院の情報（Google 以外の公表、scripts/hospital_info.py）。無くても画面は動く
  state.info = await fetch("data/hospital_info.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // 時刻表データの版の確かめ（scripts/check_versions.py、11/23）。無くても画面は動く
  state.versions = await fetch("data/versions.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  if (KUMA && CLOSURE_CHECKED.has(closureCode())) {
    // 照らした市：外した病院の理由（hospital_info.json の exclude・exclude_city）のうち、この市の分だけ。高知市用の h・sources とは混ぜない
    const hi = await fetch("data/hospital_info.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    state.closureEx = hi ? Object.entries(hi.exclude || {}).filter(([id]) => hi.exclude_city?.[id] === closureCode()).map(([, x]) => x) : null;
  }
  // 地図から外した病院（scripts/excluded.py → hospital_info.json の exclude）。表は ingest の段で外してあるが、古い表と組んだときのために
  // ここでも外す。合成・判定はすべて base.hospitals の並びで引くので、最初に外す
  const ex = state.info?.exclude || {};
  base.hospitals = base.hospitals.filter((h) => !(h.id in ex));
  state.base = base;
  state.ring = ring;
  state.tt = prepTT(tt);
  cityName(CITY_NAME);
  state.edge = L.polygon(ring.map(([x, y]) => [y, x]), { color: "#4F6380", weight: 1.3, opacity: 0.6, dashArray: "6 4", fill: false, interactive: false }).addTo(map);
  if (KUMA) { map.fitBounds(L.latLngBounds(ring.map(([x, y]) => [y, x])), { padding: [10, 10] }); fillCityTexts(); }
  fillControls();
  fillSrc();
  fillNotes();
  setupFind();
  setupArea();
  if (!KUMA) {   // 路線網と、冒頭の数字（地区ごとの表 area.json から）。ほかの市には無い
    addNet();
    fillHeadline();
  }
  $("legend-nopos").hidden = !base.hospitals.some(noPos);
  state.names = base.hospitals.map((h) => owner(h.name)[1]);
  if (!KUMA) townsP().then((d) => { state.towns = townNames(d); redraw(); }).catch((err) => console.warn("町の名前", err));
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.has("dept")) state.dept = p.get("dept") || null;
  // いつ：リンクに自分で選んだ日付（今日以後）か曜日（wd）があればそれと時刻、無ければ今。
  // 前の形のリンクの day= は曜日を選ばなくても必ず入っていたので読まない（開き直すと今の時刻になる）
  const pd = p.get("date"), pw = p.get("wd"), pt = p.get("t");
  const today = jstNow().ymd;
  if (pd && state.tt.dates.includes(pd) && pd >= today) Object.assign(state, { date: pd, day: weekdayOf(pd), userWhen: true });
  else if (pw && base.weekdays.includes(pw)) Object.assign(state, { date: null, day: pw, userWhen: true });
  if (state.userWhen && pt && /^\d{4}$/.test(pt)) state.t = Number(pt.slice(0, 2)) * 3600 + Number(pt.slice(2)) * 60;
  if (!state.userWhen) {
    defaultWhen();
    if (pd && !state.reason) state.reason = "pastlink";
  }
  fillDays();
  $("dept").value = state.dept ?? "";
  history.replaceState(null, "");   // 前に開いたときの続きにしない（keepPlace が、いまの画面で書き直す）
  if (base.hospitals.some((h) => h.id === p.get("h"))) state.sel = p.get("h");
  if (!KUMA && p.get("view") === "area") markView("area");
  const lat = Number(p.get("lat")), lon = Number(p.get("lon")), [, name, walk] = p.get("near")?.match(/^(.+),(\d{1,3})$/) ?? [];
  const near = state.tt.stops.some(([x]) => x === name) ? { name, walk: Number(walk) } : null;   // 停留所の近くに仮に置いた家
  if (p.has("lat") && Number.isFinite(lat) && Number.isFinite(lon) && takePick(lat, lon)) { /* 町名の候補から移ってきた：寄せるだけ */ }
  else if (p.has("lat") && Number.isFinite(lat) && Number.isFinite(lon) && setHome(lat, lon, { near, save: false })) { /* リンクの家 */ }
  else {
    if (!p.has("lat")) say(`家の場所を探すか、地図で押してください（${CITY_NAME}の中）。`);
    if (!p.has("lat") && samples().length) $("home").className = "home";   // 見本のある市では読み上げだけ（目には「押すと試せます」がある）
    show(true);
  }
  if (state.view === "area") setView("area");
  if (location.hash) saveHash();   // 読まなかった前の形の day= や過ぎた日付を # から消す
}

// ---------- 市の切り替え（11/23、試し B） ----------
// 「市」の選択で # を替え、hashchange で読み直す（# に kumamoto を書いたリンクで開いたときも同じ）。高知市の # の lat=… などはそのまま読む
// 3 つ目の「ほかの市区町村（試し）」（11/23 夜）：選ぶと市区町村の一覧（都道府県ごと）を出し、選んだ市区町村の # に替える。
// 一覧は 3 つ目を選んだときか全国の束の画面のときだけ出す（高知市の最初の画面を長くしない）
// 試しの市（11/24 夜、決め事 追記 10）：「市」の欄に名前を出した全国の束の市（値が m<コード>）は、その名前に印を付け、一覧は出さない
// 市の欄の幅は名前の字数に合わせる（style.css の --city-n。探す欄の左の空きも同じ値で決める）
function cityName(name) {
  $("city-name").textContent = name;
  app.style.setProperty("--city-n", name.length);
}
function setupCity() {
  const radios = [...document.querySelectorAll('input[name="city"]')];
  const mine = radios.some((r) => r.value === CITY) ? CITY : NATION ? "nation" : CITY;
  radios.forEach((r) => {
    r.checked = r.value === mine;
    r.addEventListener("change", (e) => {
      const v = e.target.value;
      showCityPick(v === "nation");
      if (v === "nation" || v === mine) return;
      const h = v === "kochi" ? "#" : `#${v}`;
      if (location.hash === h) location.reload(); else location.hash = h;
    });
  });
  $("city-pick").addEventListener("change", (e) => {
    const v = e.target.value;
    if (!v || v === CITY) return;
    location.hash = `#${v}`;
  });
  if (mine === "nation") showCityPick(true);
  window.addEventListener("hashchange", () => { if (cityOf(location.hash) !== CITY) location.reload(); });
}
async function showCityPick(on) {
  $("city-pick-l").hidden = !on;
  if (!on || $("city-pick").options.length) return;
  const idx = await loadNation();
  if (!idx || $("city-pick").options.length) return;
  const byPref = new Map();
  const radioKeys = new Set([...document.querySelectorAll('input[name="city"]')].map((r) => r.value));
  const main = [];   // 主な市（中核市、追記 11）。都道府県のまとまりにも残す
  for (const [code, e] of Object.entries(idx.cities).sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!OKS.has(e[2]) || ["39201", "43100"].includes(code)) continue;
    if (!byPref.has(e[0])) byPref.set(e[0], []);
    byPref.get(e[0]).push(`<option value="${esc(e[3])}">${esc(e[1])}${e[2] === "part" ? "（一部のデータ）" : ""}</option>`);
    if (e[2] === "ok" && CHUKAKU.has(code) && !radioKeys.has(e[3])) main.push(`<option value="${esc(e[3])}">${esc(e[1])}</option>`);
  }
  $("city-pick").innerHTML = `<option value="">選んでください（${nationOkCount(idx)} 市区町村。うち ${nationOkCount(idx, "part")} は一部のデータ）</option>` +
    (main.length ? `<optgroup label="主な市">${main.join("")}</optgroup>` : "") +
    [...byPref].map(([pref, os]) => `<optgroup label="${esc(pref)}">${os.join("")}</optgroup>`).join("");
  $("city-pick").value = NATION ? CITY : "";
}

// 高知市だけの欄（11/28 回 6 の F7。追記 12 の A で外した 1 文を戻す。市を替えると説明なしに消えた、と見直しで挙がった）
// 12/10：見本の家は名前を出す 10 市にも置いた（docs/見本の家.md）。見本のある市では「見本の家」を挙げない
const KOCHI_ONLY = () => `<p>地区ごとの表示・冒頭の数字・${SAMPLES_BY_CITY[CITY] ? "" : "見本の家・"}病院の公表情報・乗る回数ごとの便の一覧は、今は高知市だけです。</p>`;
// 熊本市（試し）の画面の文：上の説明・試しの注意（必ず出す）・探す欄の例・計算に入っていないもの・受付時間のデータについて。
// 高知市の文は index.html のまま（ここは熊本市と全国の束のときだけ呼ぶ）
function fillCityTexts() {
  if (NATION) return fillNationTexts();
  const { base } = state;
  const c = state.credits;
  const ds = state.tt.dates;
  const ops = c ? c.feeds.map((f) => f.operator) : base.feeds.map((f) => f.operator);
  const last = c ? c.feeds.filter((f) => f.end === c.valid_until).map((f) => f.feed_name || f.operator) : [];
  // 11/25 追記 12（試しの表示をやめた）：注意の枠をやめ、データの説明は畳む。照合していないことは出典と経路の欄に残す
  // 11/28 回 6（F1・F7）：上の説明は 1 文だけにし（index.html のまま）、市の文はこの畳みの先頭へ。高知市だけの欄の 1 文を戻す
  $("city-data").innerHTML = `<details class="more-opts"><summary>熊本市の時刻表データについて</summary>` +
    `<p>熊本市が対象で、バス・市電・電車の ${ops.length} 事業者（下の「出典」に一覧）の時刻表データ（GTFS）に載っている便で計算しています。</p>` + KOCHI_ONLY() +
    `<p>${esc(base.weekday_rule.text)}。日付で選べるのは、どの事業者も ${mdw(base.day)}と同じ便が走る ${ds.map(mdw).join("・")} だけです。` +
    (c ? `時刻表データの期限は ${ymd(c.valid_until)} まで（${esc(last.join("・"))}の版）です。` : "") + `</p></details>`;
  $("city-data").setAttribute("aria-label", "熊本市の時刻表データ");
  findExamples(["水前寺6丁目", "熊本駅前", "熊本赤十字病院"]);
  $("find-more").textContent = "住所・バス停・病院の名前は、この画面の中のデータ（住所はデジタル庁のアドレス・ベース・レジストリ）で探します。" +
    "熊本市の住所は町名・丁目までです（番地の位置は入れていません）。候補を選ぶと地図をそこへ寄せるので、家の場所を地図で押してください。";
  $("not-in-text").innerHTML = `JR の列車、この地図に時刻表データを入れていない乗り物（乗合タクシーなど）、病院の送迎バス、タクシーは入っていません。` +
    `これらが使える地区では、実際に通える病院はもっと多いことがあります。「行けない」「片道だけ」は、<strong>時刻表データに載っている便では</strong>という意味です。` +
    `運賃、土日の便と土曜の外来、診療所（医院・クリニック）も入れていません。`;
  $("hours-text").innerHTML = `受付時間は、医療情報ネット（ナビイ）のオープンデータ（2026 年 6 月 1 日時点）です。病院が報告したままの値で、古いものや誤りを含むことがあります。` +
    `受付が 0:00〜0:00 のような枠は使っていません。${CLOSURE_CHECKED.has("43100") ? `熊本市の病院は、公式サイトとの照らし合わせはしていません。閉院などは${CLOSURE_TEXT}と照らしました。` : "熊本市の病院は、公式サイトとの照らし合わせも、閉院した病院の確かめもしていません。"}` +
    `<strong>初めてかかるとき（初診）は受付の終わりが早い病院があります。</strong><strong>出かける前に、病院に受付時間を確かめてください。</strong>`;
}

let example = $("q").placeholder;   // PC の探す欄の見本の字。狭い画面では切れるので、何で探せるかだけを出す（fillStart）
// 探す欄の例を、その市の町名・バス停・病院の名前にする
function findExamples(xs) {
  example = `例：${xs[0]}`;
  $("find-more").previousElementSibling.textContent = `例：${xs.join("、")}。`;
}

// 一部だけの市：印の見方の文を「時刻表データにある便では」に変え、「行けない」を「見つからない」の印にする
function partMode() {
  document.body.classList.add("nation-part");
  const set = (kind, html) => { document.querySelector(`#legend-d [data-kind="${kind}"] + span`).innerHTML = html; };
  set("滞在が短ければ", "<b>滞在が短ければ</b>　1 時間なら帰れる。3 時間いて帰る便は、時刻表データにある便では見つからない");
  set("片道だけ", "<b>行きだけ見つかった</b>　受付には間に合うが、帰りの便は、時刻表データにある便では見つからない");
  set("行けない", "<b>見つからない</b>　受付に間に合うバスが、時刻表データにある便では見つからない（データに無いバスで行けることがある）");
  set("停留所が遠い", "<b>病院の近くに時刻表データの停留所なし</b>　病院から 500m 以内に、時刻表データのバス停・電停がない");
}

// 全国の束の画面の文（熊本市の文と同じ並び）。熊本市だけの例（町名・停留所・病院）は束のデータから作る
function fillNationTexts() {
  const { base } = state;
  const c = state.credits;
  const ds = state.tt.dates;
  const N = base.city_name;
  const ops = [...new Set(c ? c.feeds.map((f) => f.operator) : base.feeds.map((f) => f.operator))];
  const last = c ? c.feeds.filter((f) => f.end === c.valid_until).map((f) => f.feed_name || f.operator) : [];
  const ex = nationExamples();
  const share = PART ? `<p>` +
      (state.nation[6] === null || state.nation[6] === undefined ? `国土数値情報（2022 年）にこの市区町村の民間・公営の路線バスの停留所が無く、時刻表データがどこまでそろうかは測れていません。`
        : `国土数値情報のバス停（2022 年）のうち、近くに時刻表データの停留所があるのは ${ratioText(true)}です。`) +
      `データに無いバスがあるので、「見つからない」「行きだけ見つかった」は、行けないという意味ではありません。往復できると出る病院は、データにある便だけで行ける病院です。</p>` : "";
  // 一部だけの市の断りは知らせの帯（#trial）に 1 行、そろいの割合とコミュニティバスのことは「入っていないもの・前提・出典」の中（#city-data）
  $("trial").hidden = !PART;
  $("trial").className = "trial part";
  $("trial").setAttribute("aria-label", `${N}の表示について`);
  $("trial").innerHTML = `${icon("行けない")}<span><b>${esc(N)}は、時刻表データが一部の事業者・路線の分だけです。</b>「？（見つからない）」「△（行きだけ見つかった）」は、行けないという意味ではありません。</span>`;
  $("city-data").setAttribute("aria-label", `${N}の時刻表データ`);
  $("city-data").innerHTML =
    // 11/28 回 6（F1・F7）：市の文は畳みの先頭へ。高知市だけの欄の 1 文を戻す
    `<details class="more-opts"><summary>${esc(N)}の時刻表データについて</summary>` +
    `<p>${esc((base.pref || "") + N)}が対象で、バスなど ${ops.length} 事業者（下の「出典」に一覧）の時刻表データ（GTFS）に載っている便で計算しています。</p>` + KOCHI_ONLY() +
    `<p>${c?.feeds?.some((f) => f.source_name) ? "GTFS データリポジトリなど（下の「出典」）" : "GTFS データリポジトリ"}の時刻表データのうち、この市区町村の家の側か病院の近くに停まる便で計算しています。` +
    (PART ? "" : `主な事業者の時刻表データがそろうかは、国土数値情報のバス停（2022 年）のうち近くに時刻表データの停留所がある割合${ratioText()}で確かめました。`) + `</p>` +
    share + communityWarn() + communityNote() + demandNote() +
    `<p>${esc(base.weekday_rule.text)}。日付で選べるのは、どの事業者も ${mdw(base.day)}と同じ便が走る日（${datesText(ds)}）だけです。` +
    // どのフィードも計算の範囲の終わり（3/31）より後まで有効なときは、期限の版の名前が無い（11/24、広島市で「の版」と空になった）
    (c ? (last.length ? `時刻表データの期限は ${ymd(c.valid_until)} まで（${esc(last.join("・"))}の版）です。` : `時刻表データは、どの事業者も ${ymd(c.valid_until)} より後まで有効です（日付は ${ymd(c.valid_until)} までで選べます）。`) : "") + `</p></details>`;
  findExamples([ex.town, ex.stop, ex.hosp].filter(Boolean));
  $("find-more").textContent = `住所・バス停・病院の名前は、この画面の中のデータ（住所はデジタル庁のアドレス・ベース・レジストリ）で探します。` +
    `${N}の住所は町名・丁目までです（番地の位置は入れていません）。候補を選ぶと地図をそこへ寄せるので、家の場所を地図で押してください。`;
  // 全国の束は、私鉄・地下鉄も名指しする（11/24、見直しで分かった：千代田区・名古屋市はそろう層でも地下鉄が入っていない。高知・熊本の文は変えない）
  $("not-in-text").innerHTML = (PART ? `<strong>${esc(N)}は、時刻表データが一部の事業者・路線の分だけです。</strong>データに無い路線バス・コミュニティバス、` : "") +
    `列車（JR・私鉄・地下鉄）のうち時刻表データに入っていないもの、この地図に時刻表データを入れていない乗り物（乗合タクシーなど）、病院の送迎バス、タクシーは入っていません。` +
    `これらが使える地区では、実際に通える病院はもっと多いことがあります。` +
    (PART ? `「見つからない」「行きだけ見つかった」は、<strong>時刻表データに載っている便では</strong>という意味です。` : `「行けない」「片道だけ」は、<strong>時刻表データに載っている便では</strong>という意味です。`) +
    `運賃、土日の便と土曜の外来、診療所（医院・クリニック）も入れていません。`;
  $("hours-text").innerHTML = `受付時間は、医療情報ネット（ナビイ）のオープンデータ（2026 年 6 月 1 日時点）です。病院が報告したままの値で、古いものや誤りを含むことがあります。` +
    `受付が 0:00〜0:00 のような枠は使っていません。${esc(N)}の病院は、公式サイトとの照らし合わせ${CLOSURE_CHECKED.has(CODE) ? `はしていません。閉院などは${CLOSURE_TEXT}と照らしました。` : "も、閉院した病院の確かめもしていません。"}` +
    `<strong>初めてかかるとき（初診）は受付の終わりが早い病院があります。</strong><strong>出かける前に、病院に受付時間を確かめてください。</strong>`;
}
// そろいの割合に、分母と分子を添える（11/23 夜 22 時。民間・公営の路線バスの停留所が数か所しかない町がある：164 のうち 17 は 10 か所未満）
// bare：括弧なし（一部の層の注意の文の中で使う）。分母 0（国土数値情報に民間・公営の路線バスの停留所が無い）なら空（11/24、呼ぶ側で別の文）
function ratioText(bare) {
  const ratio = state.nation?.[6], m = state.nation?.[9];
  if (ratio === null || ratio === undefined) return "";
  // 1% 未満は小数 1 桁（札幌市 0.4% を「0%」と出さない。そろう層は 80% 以上なので変わらない）
  const t = `${ratio > 0 && ratio < 0.01 ? (ratio * 100).toFixed(1) : Math.round(ratio * 100)}%${m && m[0] ? `${bare ? "（" : "、"}民間・公営の路線バスの停留所 ${m[0]} か所のうち ${m[1]} か所${bare ? "）" : ""}` : ""}`;
  return bare ? t : `（${t}）`;
}
// 電話・合図で乗り降りする印（GTFS の pickup_type・drop_off_type が 2・3）を含む時刻表データ（11/23 夜 22 時）。高知の計算と同じく乗り降りできるとして数える
function demandNote() {
  const n = state.nation?.[10];
  if (!n) return "";
  return `<p>この市区町村の時刻表データには、電話の予約や運転手への合図で乗り降りする停留所が含まれます（${n} 事業者分）。予約が要る便も「行ける」側に数えています。</p>`;
}
// コミュニティバス（11/23 夜）：上の割合は民間・公営の路線バスの停留所で測り、コミュニティバスは入れていない。
// 国土数値情報でコミュニティバスだけが停まる停留所のうち、近くに時刻表データの停留所がある割合を添え、半分に届かなければ注意を太字にする
// （scripts/nation_community.py。判定ありの 164 のうち 14 で、10 本以上あって 50% 未満。例：弥富市 7%・蟹江町 8 本中 1 本）
function communityNote() {
  const cm = state.nation?.[8];
  if (!cm || !cm[0]) return "";
  const pct = Math.round((cm[1] / cm[0]) * 100);
  return `<p>コミュニティバスは、この割合に入れていません。国土数値情報でコミュニティバスだけが停まる停留所 ${cm[0]} か所のうち、近くに時刻表データの停留所があるのは ${cm[1]} か所（${pct}%）です。</p>`;
}
// コミュニティバスのそろいが半分に届かないときの注意は、畳んだ説明の外に出す（11/25 追記 12）
function communityWarn() {
  const cm = state.nation?.[8];
  if (!cm || !cm[0] || cm[1] / cm[0] >= 0.5) return "";
  return `<p><b>コミュニティバスの時刻表データが一部だけです（${cm[0]} か所のうち ${cm[1]} か所）。データに無いコミュニティバスで通える病院が、「${PART ? "見つからない" : "行けない"}」と出ることがあります。</b></p>`;
}
// 選べる日付（全国の束は日付が多いので、10 日を超えるときは始めと終わりと日数）
const datesText = (ds) => (ds.length <= 10 ? ds.map(mdw).join("・") : `${mdw(ds[0])}〜${mdw(ds[ds.length - 1])} のうち ${ds.length} 日`);
// 全国の束の例：町名（丁目のある町を先に）・家の側の標柱の名前・病院の名前（いちばん短いもの）
function nationExamples() {
  const { base, ring } = state;
  const ts = addrData.cityTowns?.towns || [];
  const t1 = ts.find((t) => t.chome) || ts[0];
  const t2 = ts.find((t) => !t.chome && t.oaza !== t1?.oaza) || ts.find((t) => t.oaza !== t1?.oaza);
  const st = base.home_stops.map((i) => base.stops[i]).find(([, lat, lon]) => pointInRing(lon, lat, ring));
  const hosp = [...base.hospitals].sort((a, b) => a.name.length - b.name.length)[0];
  return { town: t1?.name || "", town2: t2?.name || "", stop: st?.[0] || "", hosp: hosp?.name.replace(/[\s　]+/g, "") || "" };
}

// ---------- いつ（日付・曜日と家を出る時刻） ----------
const floorMin = (sec) => Math.floor(sec / 60) * 60;
const hhmm = (sec) => `${String(Math.floor(sec / 3600)).padStart(2, "0")}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}`;
const anyOpen = (day, dept, t) => state.base.hospitals.some((h) => windowsFor(h, day, dept).some((w) => hm(w[1]) > t));

// 開いたときは「その日の一日」で示す（11/22。11/21 までは今日の今の時刻で、開く時刻によって「行けない」が並び、一日で見れば
// 往復できるのにと読み違えられた。今の時刻から調べるのは「今にする」）。
// 今日が時刻表と同じ便の日なら今日。違う便の日（土日・祝日・年末年始）なら次の同じ便の日。時刻表の日付の範囲より後なら、
// 平日の時刻表で今日の曜日（土日なら月曜日）。どれも警告ではなく、ふつうの添え書きにする
function defaultWhen() {
  const { ymd } = jstNow();
  const ds = state.tt.dates;
  const wd = weekdayOf(ymd);
  const next = ds.find((d) => d > ymd);
  if (ds.includes(ymd)) {
    Object.assign(state, { date: ymd, day: wd, t: null, reason: null });
  } else if (next) {
    Object.assign(state, { date: next, day: weekdayOf(next), t: null, reason: ymd < ds[0] ? "before" : "otherday" });
  } else if (state.base.weekdays.includes(wd)) {
    Object.assign(state, { date: null, day: wd, t: null, reason: "after" });
  } else if (droppedDay(wd)) {   // 全国の束：水曜の便の一部が走らない平日（base.weekdays に無い月〜金）は、次の出している曜日で
    Object.assign(state, { date: null, day: nextWeekday(wd), t: null, reason: "afterdropped" });
  } else {
    Object.assign(state, { date: null, day: state.base.weekdays[0], t: null, reason: "afterweekend" });
  }
}

// 月〜金のうち base.weekdays に無い曜日（全国の束だけ。高知市・熊本市は月〜金を全部出す）と、その次に出している曜日
const WEEK = ["月", "火", "水", "木", "金"];
const droppedDay = (wd) => WEEK.includes(wd) && !state.base.weekdays.includes(wd);
const nextWeekday = (wd) => state.base.weekdays.find((w) => WEEK.indexOf(w) > WEEK.indexOf(wd)) || state.base.weekdays[0];

function fillDays() {
  const today = jstNow().ymd;
  const ds = state.tt.dates.filter((d) => d >= today);   // 11/21 まで先頭の 15 日だけにしていた（12/11 までしか選べなかった）。今日から先は全部出す
  if (state.date && !ds.includes(state.date)) ds.unshift(state.date);
  $("day").innerHTML =
    (ds.length ? `<optgroup label="日付で見る">${ds.map((d) => `<option value="d:${d}"${d === today ? ` data-t="${mdw(d)}"` : ""}>${mdw(d)}</option>`).join("")}</optgroup>` : "") +
    `<optgroup label="曜日だけで見る">${state.base.weekdays.map((w) => `<option value="w:${w}">${w}曜日</option>`).join("")}</optgroup>`;
  $("day").value = state.date ? `d:${state.date}` : `w:${state.day}`;
  $("time").value = state.t === null ? "" : hhmm(state.t);
}

// 今の日時で調べられないときの添え書き。(a) 今日は時刻表の範囲の中だが、違う便が走る日（土日・祝日など）と、
// (b) 今日が時刻表の日付の範囲の外、を分ける（11/21 まで (b) も「土日・祝日など」と出ていた）
function whenNote(reason) {
  if (NATION) return whenNoteNation(reason);
  if (KUMA) return whenNoteKuma(reason);
  const { ymd } = jstNow();
  const ds = state.tt.dates;
  const dept = state.dept ? `（${esc(state.dept)}）` : "";
  const range = `時刻表のデータは ${mdw(ds[0])}〜${mdw(ds[ds.length - 1])} の平日の便です（月〜金は同じ便として扱っています）。`;
  return {
    otherday: `今日 ${mdw(ymd)}は、平日とは違う便が走る日（土日・祝日・年末年始と、路面電車の一部の便が休む日）なので、ふだんの平日の便が走る ${state.date && mdw(state.date)}で示しています。`,
    late: `今日の受付は、どの病院も終わっている${dept}ので、次の平日で示しています。`,
    before: range + `そのはじめの日で示しています。`,
    after: `平日の時刻表（${state.day}曜日）で示しています。時刻表のデータの日付は ${mdw(ds[0])}〜${mdw(ds[ds.length - 1])} です（月〜金は同じ便として扱っています）。`,
    afterlate: `平日の時刻表（${state.day}曜日）で示しています。時刻表のデータの日付は ${mdw(ds[0])}〜${mdw(ds[ds.length - 1])} です。今日の受付は、どの病院も終わっています${dept}。`,
    afterweekend: `土日の便はこの地図に入っていないので、平日の時刻表（${state.day}曜日）で示しています。`,
    nowweekend: `土日の便はこの地図に入っていないので、平日の時刻表（${state.day}曜日）で、今の時刻に家を出る場合を示しています。`,
    nowother: `今日 ${mdw(ymd)}は、平日とは違う便が走る日（土日・祝日・年末年始と、路面電車の一部の便が休む日）なので、ふだんの平日の便が走る ${state.date && mdw(state.date)}の時刻表で、今の時刻に家を出る場合を示しています。`,
    pastlink: `リンクの日付は過ぎているので、今日の一日で示しています。`,
  }[reason] || "";
}
// 熊本市（試し）の添え書き：日付で選べるのは水曜の数日だけで、月〜金はどれも 1 日（12/9 水）の時刻表で計算する（高知市の「月〜金は同じ便」
// 「平日とは違う便が走る日（土日・祝日…）」は熊本市には当てはまらない）
function whenNoteKuma(reason) {
  const { ymd } = jstNow();
  const ds = state.tt.dates;
  const tt = `${mdw(state.base.day)}の時刻表`;
  const pick = `熊本市で日付を選べるのは、どの事業者も ${mdw(state.base.day)}と同じ便が走る日（${ds.map(mdw).join("・")}）だけです。`;
  const at = state.date ? `（${mdw(state.date)}）` : "";
  return {
    otherday: `${pick}今日 ${mdw(ymd)}の後でいちばん近いその日${at}で示しています。`,
    before: `${pick}そのはじめの日${at}で示しています。`,
    after: `時刻表のデータの日付（${mdw(ds[0])}〜${mdw(ds[ds.length - 1])}）より後なので、${tt}で${state.day}曜日の受付を示しています。`,
    afterweekend: `土日の便はこの地図に入っていないので、${tt}で${state.day}曜日の受付を示しています。`,
    nowweekend: `土日の便はこの地図に入っていないので、${tt}で${state.day}曜日の受付に、今の時刻に家を出る場合を示しています。`,
    nowother: `${pick}次のその日${at}で、今の時刻に家を出る場合を示しています。`,
    pastlink: `リンクの日付は過ぎているので、今日の一日で示しています。`,
  }[reason] || "";
}

// 全国の束の添え書き：熊本市と同じく 1 日（12/9 水）の時刻表で計算するが、水曜の便の一部が走らない平日は出していない
// （base.weekdays に無い）。今日がその曜日のときは、土日の文ではなく、その曜日を出していないことを書く
function whenNoteNation(reason) {
  const { ymd } = jstNow();
  const { base } = state;
  const ds = state.tt.dates;
  const tt = `${mdw(base.day)}の時刻表`;
  const wd = weekdayOf(ymd);
  const at = state.date ? mdw(state.date) : `${state.day}曜日`;
  const dropped = `${wd}曜日は、${base.weekday_of_day}曜日の便の一部が走らないので出していません。`;
  const pick = `日付を選べるのは、どの事業者も ${mdw(base.day)}と同じ便が走る日（${datesText(ds)}）だけです。`;
  if (droppedDay(wd) && ["otherday", "before", "afterdropped", "nowdropped", "nowother"].includes(reason)) {
    return dropped + (reason === "afterdropped" || (reason === "nowdropped" && !state.date) ? `${tt}で${state.day}曜日の受付を示しています。` : `${at}で示しています。`) +
      (reason.startsWith("now") ? "今の時刻に家を出る場合です。" : "");
  }
  return {
    otherday: `${pick}今日 ${mdw(ymd)}の後でいちばん近いその日（${at}）で示しています。`,
    before: `${pick}そのはじめの日（${at}）で示しています。`,
    after: `時刻表のデータの日付（${mdw(ds[0])}〜${mdw(ds[ds.length - 1])}）より後なので、${tt}で${state.day}曜日の受付を示しています。`,
    afterweekend: `土日の便はこの地図に入っていないので、${tt}で${state.day}曜日の受付を示しています。`,
    nowweekend: `土日の便はこの地図に入っていないので、${state.date ? `${at}の時刻表で` : `${tt}で${state.day}曜日の受付に`}、今の時刻に家を出る場合を示しています。`,
    nowother: `${pick}次のその日（${at}）で、今の時刻に家を出る場合を示しています。`,
    pastlink: `リンクの日付は過ぎているので、今日の一日で示しています。`,
  }[reason] || "";
}

function whenChanged(user = true, reason = null) {
  state.userWhen = user;
  state.reason = reason;
  state.step = null;
  show();
  saveHash();
}

function fillControls() {
  const { base } = state;
  const count = new Map();
  for (const h of base.hospitals) for (const d of h.departments) count.set(d, (count.get(d) || 0) + 1);
  const depts = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
  $("dept").innerHTML = `<option value="">どの科でも</option>` +
    depts.map(([d, n]) => `<option value="${esc(d)}" data-n="${n}"></option>`).join("");
  $("day").addEventListener("change", (e) => {
    const v = e.target.value;
    if (v.startsWith("d:")) { state.date = v.slice(2); state.day = weekdayOf(state.date); }
    else { state.date = null; state.day = v.slice(2); }
    whenChanged();
  });
  $("time").addEventListener("change", (e) => {
    setTime(e.target.value ? hm(e.target.value) : null);
  });
  $("now-btn").addEventListener("click", () => {
    const { ymd, sec } = jstNow(), t = Math.min(floorMin(sec) + (state.nearFrom?.walk ?? 0) * 60, 24 * 3600 - 60);   // 仮の家では、本当の家から歩いて着く時刻
    const ds = state.tt.dates;
    if (ds.includes(ymd)) {
      Object.assign(state, { date: ymd, day: weekdayOf(ymd), t });
      fillDays();
      whenChanged(false);
    } else if (ymd > ds[ds.length - 1] && state.base.weekdays.includes(weekdayOf(ymd))) {
      // 時刻表の範囲の外の平日：平日の時刻表で、今日の曜日・今の時刻にする
      Object.assign(state, { date: null, day: weekdayOf(ymd), t });
      fillDays();
      whenChanged(false, "after");
    } else {
      // 土日・祝日・年末年始、範囲の外の土日：次の同じ便の日（無ければ平日の時刻表の月曜日）で、今の時刻にする（11/22。
      // 2/20（土）に開くと、「今にする」が「調べられません」になっていた）
      const next = ds.find((d) => d > ymd);
      const dropped = droppedDay(weekdayOf(ymd));   // 全国の束：出していない平日（土日とは別の文にする）
      const weekend = !dropped && !state.base.weekdays.includes(weekdayOf(ymd));
      Object.assign(state, next ? { date: next, day: weekdayOf(next), t } : { date: null, day: dropped ? nextWeekday(weekdayOf(ymd)) : state.base.weekdays[0], t });
      fillDays();
      whenChanged(false, dropped ? "nowdropped" : weekend ? "nowweekend" : "nowother");
    }
  });
  $("dept").addEventListener("change", (e) => { Object.assign(state, { dept: e.target.value || null, step: null }); show(); saveHash(); });
  $("when-open").addEventListener("click", (e) => e.currentTarget.setAttribute("aria-expanded", String(e.currentTarget.getAttribute("aria-expanded") !== "true")));
}

// 画面の下の出典の 1 行。時刻表は、この市の計算に入れた便のいちばん多い事業者の名で書く
function fillSrc() {
  const { day } = state.base, n = new Map();
  for (const [op] of state.tt.trips) { const name = op.replace(/[（(].*$/, ""); n.set(name, (n.get(name) ?? 0) + 1); }
  const [main] = [...n].reduce((x, y) => (y[1] > x[1] ? y : x))[0].split("・");
  $("src").innerHTML = $("area-src").innerHTML = `<span>時刻表：${esc(main)}${n.size > 1 ? "ほか" : ""}の GTFS（<span class="pc">${Number(day.slice(0, 4))} 年 ${Number(day.slice(4, 6))} 月 ${Number(day.slice(6))} 日</span><span class="sp">${ymd(day)}</span>）</span><span>受付：厚生労働省「医療情報ネット」</span>`;
  if (!KUMA) $("src").insertAdjacentHTML("beforeend", `<span class="pop">人口：令和 2 年国勢調査<span class="nw">（250m メッシュ）</span></span>`);   // 人口の数は、最初の画面と地区ごとだけ
}
function fillNotes() {
  const { base } = state;
  for (const el of document.querySelectorAll("#legend-d .badge")) el.innerHTML = icon(el.dataset.kind);
  const a = base.assumptions;
  $("assumptions").innerHTML = [
    `歩く速さは毎分 ${a.walk_m_per_min}m、歩く道のりは直線距離の ${a.detour} 倍`,
    `家から乗り降りする停留所までは直線で ${a.home_m}m まで（この中の停留所はどれでも使う）`,
    `病院から停留所までは直線で ${a.hospital_stop_m}m まで、乗り換えで歩くのは ${a.transfer_m}m まで（停留所どうしの距離から作り、時刻表データの transfers.txt は使っていない）。乗るだけ・降りるだけの停留所（pickup_type・drop_off_type）は時刻表データのとおりに扱う` +
      (KUMA ? "" : `（5 つの時刻表データでは、始発で降りる・終点で乗る所だけが不可）`),   // 高知市の 5 本を調べた結果。熊本市の 7 本は調べていない
    `乗り換えの余裕は ${a.slack_s / 60} 分`,
    `病院にいる時間（受付から会計まで）は ${a.stay_short_s / 3600}〜${a.stay_long_s / 3600} 時間。「往復できる」は ${a.stay_long_s / 3600} 時間、「滞在が短ければ」は ${a.stay_short_s / 3600} 時間いても帰れる`,
    `「歩いて行ける」は家と病院が直線で ${a.home_m}m 以内`,
    `病院を開いたときの「通院の例」は、受付の終わりに間に合う便の最も少ない乗る回数までの便に限り、受付の始まりまでに着く便（間に合わなければ最も早く着く便。始まりの 1 時間以上前に着くなら、締めの 10 分前までに着く後の便）で行き、判定と同じ時間（「往復できる」は ${a.stay_long_s / 3600} 時間、「滞在が短ければ」は ${a.stay_short_s / 3600} 時間）病院にいたあとに家に最も早く着く便で帰る。最も早い便でも受付の締めの 10 分前より後にしか着けないときは書き添える（判定は変えない）`,
    `道のりには、乗り換えで歩いて ${a.hospital_stop_m}m の外の停留所へ行くために、1 停留所だけ乗る形（乗る区間が 1 分ほど）が出ることがある。決まりには合っているが、人なら歩く所`,
  ].map((t) => `<li>${t}</li>`).join("");
  if (KUMA) { $("credits").innerHTML = creditsKuma(); return; }
  const d = base.day;
  const feeds = base.feeds.map((f) =>
    `<li>${esc(f.operator)}：${esc(f.publisher)}「${esc(f.feed)}」版「${esc(f.version)}」有効 ${ymd(f.start)}〜${ymd(f.end)}（${extLink(SRC.ccby, "CC BY 4.0")}、GTFS データリポジトリ）</li>`).join("");
  $("credits").innerHTML =
    `<li>時刻表：${ymd(d)}（${esc(base.weekday_of_day)}）に走る便。月〜金は同じ便として扱い、土日・祝日は入れていない。` +
    `日付で選べるのは、全部の事業者で走る便がこの日と同じ日（${dateRange()}）だけ。次の時刻表データを加工して作成</li>${feeds}` +
    (state.versions ? `<li>時刻表データの期限：いちばん早く切れるのは ${esc(state.versions.feeds.find((f) => f.used_end === state.versions.earliest_end)?.operator ?? "")} の版（${ymd(state.versions.earliest_end)} まで）。` +
      `GTFS データリポジトリの API で、計算に入れた版より新しい版が${state.versions.feeds.some((f) => f.needs_update) ? `あること（${state.versions.feeds.filter((f) => f.needs_update).map((f) => esc(f.operator)).join("・")}）` : "出ていないこと"}を ${ymd(state.versions.checked_at.replaceAll("-", ""))} に確かめた（scripts/check_versions.py）</li>` : "") +
    `<li>病院と受付時間：${NAVII_CREDIT()}。` +
    // 外した病院は高知市（39201）の分だけ。exclude_city の無い古い JSON なら全部
    `${Object.entries(state.info?.exclude || {}).filter(([id]) => !state.info.exclude_city || state.info.exclude_city[id] === "39201").map(([, x]) => `外した病院：${esc(x)}`).join("。")}</li>` +
    `<li>市の境界：${N03_CREDIT("の 2025 年 1 月 1 日時点")}</li>` +
    `<li>地図：国土地理院の地理院タイル（淡色地図）</li>` +
    `<li>地区ごとの人口：出典：政府統計の総合窓口（e-Stat）（https://www.e-stat.go.jp/）。「令和 2 年国勢調査 地域メッシュ統計（4 分の 1 地域メッシュ）」（総務省統計局）を加工して作成</li>` +
    `<li>住所：デジタル庁「アドレス・ベース・レジストリ」（高知市の町字・住居表示・地番とその位置参照、2025 年 10 月〜2026 年 6 月更新分、${extLink(SRC.ccby, "CC BY 4.0")}／公共データ利用規約 第1.0版）を加工して作成。` +
    `地番の位置は法務省「登記所備付地図データ」による（図面によって精度が違う）。入力した住所は外に送らない。番地の点が無い区域では町名までで地図を寄せる</li>` +
    `<li>Google マップ：リンクを置いているだけで、口コミや評価をこのページで取ったり保存したりはしていない</li>` +
    (state.info ? Object.values(state.info.sources).map((x) =>
      `<li>病院の情報：${esc(x.operator)}「${x.url.includes("{") ? `${esc(x.name)}」（病院ごとのページは、各病院の「医療情報ネットでこの病院を見る」から開けます）` : `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>」`}（${esc(x.as_of.split("。")[0])}）をもとに作成</li>`).join("") : "");
}
const ymd = (s) => `${s.slice(0, 4)}/${Number(s.slice(4, 6))}/${Number(s.slice(6, 8))}`;
// 熊本市（試し）の出典：時刻表は束の credits.json（事業者・フィード・版・有効期間・ライセンス。熊本市電は CC BY 2.1 JP）、
// 病院（ナビイ）・市の境界（N03）・住所（ABR、town の一覧 data/kumamoto/towns.json の source）
function creditsKuma() {
  const { base } = state;
  const c = state.credits;
  const ds = state.tt.dates;
  const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  const feeds = c ? c.feeds.map((f) =>
    `<li>${esc(f.operator)}「${esc(f.feed_name)}」：版「${esc(f.version)}」有効 ${ymd(f.start)}〜${ymd(f.end)}（${f.license_url ? link(f.license_url, f.license) : esc(f.license)}、` +
    // gtfs-data.jp 以外の公開元（11/24、決め事の追記 8）：出典のページ・クレジット・事業者の HP（Bus-Vision の条件）
    (f.source_name ? `${link(f.source_page, f.source_name)}${f.credit ? `、提供：${esc(f.credit)}` : ""}${f.operator_url ? `、事業者：${link(f.operator_url, f.operator_url)}` : ""}` : "GTFS データリポジトリ") + `）</li>`).join("") : "";
  const last = c ? c.feeds.filter((f) => f.end === c.valid_until).map((f) => esc(f.feed_name || f.operator)).join("・") : "";
  const src = addrData.cityTownsSrc;
  const lm = (name) => {   // 配り元の更新日時（HTTP の Last-Modified）を日本の日付で
    const s = src?.files?.[name]?.last_modified;
    const t = s ? Date.parse(s) : NaN;
    if (isNaN(t)) return "";
    const j = new Date(t + 9 * 3600e3);
    return `${j.getUTCFullYear()} 年 ${j.getUTCMonth() + 1} 月 ${j.getUTCDate()} 日`;
  };
  // 全国の束：市区町村の名前・区の数（政令市）・ABR の代表点のファイル（県ごと）は束から。熊本市は今までの文のまま
  const N = esc(CITY_NAME);
  const nw = NATION ? (base.codes || []).length : 5;
  const posFile = `mt_town_pos_pref${NATION ? CODE.slice(0, 2) : "43"}.csv.zip`;
  return `<li>時刻表：${ymd(base.day)}（${esc(base.weekday_of_day)}）に走る便。${esc(base.weekday_rule.text)}。土日・祝日は入れていない。` +
    `日付で選べるのは、全部の事業者で走る便がこの日と同じ日（${NATION ? datesText(ds) : ds.map(mdw).join("・")}）だけ。` +
    (c ? (last ? `時刻表データの期限：いちばん早く切れるのは ${last} の版（${ymd(c.valid_until)} まで）。` : `時刻表データの期限：どの事業者も ${ymd(c.valid_until)} より後まで有効（日付は ${ymd(c.valid_until)} までで選ぶ）。`) : "") +
    (ttChecked() ? `事業者の Web の時刻表と、無作為に選んだ ${ttChecked()[0]} 区間を照らした（2026 年 12 月 10 日。照らせた ${ttChecked()[1]} 区間で発の時刻がすべて同じ` +
      (ttChecked()[0] > ttChecked()[1] ? `、${ttChecked()[0] - ttChecked()[1]} 区間は停留所の時刻が公表されていなかった` : "") + `）。それ以外は時刻表データからの自動計算。` :
      `事業者の時刻表との照合はしていない（時刻表データからの自動計算）。`) + `次の時刻表データを加工して作成</li>${feeds}` +
    (c?.listing ? `<li>時刻表データの選び方：${link(c.listing.url, c.listing.name)}（${esc(c.listing.license)}）を加工して作成（${N}の家の側か病院の近くに停まる時刻表データを選んだ）</li>` : "") +
    (NATION ? `<li>時刻表データのそろい：「国土数値情報（バス停留所データ）」（国土交通省、${extLink(SRC.ksjP11)}、${extLink(SRC.ccby, "CC BY 4.0")}）の 2022 年を加工して作成（近くに時刻表データの停留所があるバス停の割合）</li>` : "") +
    `<li>病院と受付時間：${NAVII_CREDIT()}。` + (CLOSURE_CHECKED.has(closureCode()) ? `閉院などは、${CLOSURE_TEXT}と照らした` +
      (state.closureEx ? (state.closureEx.length ? `。${state.closureEx.map((x) => `外した病院：${esc(x)}`).join("。")}` : "（外した病院は無い）") : "") : `${N}の病院は、閉院などの照合をしていない`) + `</li>` +
    `<li>市の境界：${N03_CREDIT(c ? `の ${link(c.boundary.url, c.boundary.name)}` : "")}${nw >= 2 ? `（${N}の ${nw} 区をまとめた外周）` : ""}</li>` +
    `<li>地図：国土地理院の地理院タイル（淡色地図）</li>` +
    `<li>住所：デジタル庁「アドレス・ベース・レジストリ」（${N}の町字とその代表点${lm("mt_town_all.csv.zip") ? `。町字は ${lm("mt_town_all.csv.zip")}、代表点は ${lm(posFile)} 更新のファイル` : ""}、${extLink(SRC.ccby, "CC BY 4.0")}／公共データ利用規約 第1.0版）を加工して作成。` +
    `${N}は町名・丁目までで、番地の位置は入れていない。入力した住所は外に送らない</li>` +
    `<li>Google マップ：リンクを置いているだけで、口コミや評価をこのページで取ったり保存したりはしていない</li>`;
}
// 同じ便の日の範囲（今日から先、なければ全体）
function dateRange() {
  const ds = state.tt.dates.filter((d) => d >= jstNow().ymd);
  const xs = ds.length ? ds : state.tt.dates;
  return `${ymd(xs[0])}〜${ymd(xs[xs.length - 1])} の ${xs.length} 日${ds.length ? "" : "、どれも今日より前"}`;
}

function saveHash() {
  const p = new URLSearchParams();
  if (state.home) { p.set("lat", state.home.lat.toFixed(5)); p.set("lon", state.home.lon.toFixed(5)); }
  if (state.nearFrom) p.set("near", `${state.nearFrom.name},${state.nearFrom.walk}`);
  if (state.userWhen) {
    if (state.date) p.set("date", state.date); else p.set("wd", state.day);
    if (state.t !== null) p.set("t", hhmm(state.t).replace(":", ""));
  }
  p.set("dept", state.dept ?? "");
  if (screenNow() === "open") p.set("h", state.sel);
  if (screenNow() === "area") p.set("view", "area");
  history.replaceState(history.state, "", "#" + (KUMA ? `${CITY}&` : "") + p.toString());
}

// ---------- 家の場所を探す ----------
// 住所・バス停・病院の名前は、どれもこの画面の中のデータで探す（入力した文字は外に送らない）。
// 11/20 夜まで、番地まで見つからない住所は国土地理院の住所検索に送っていた（外部向けに公開された API ではないのでやめた）
const norm = (s) => String(s).normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
let findAbort = null;
let found = [];
// 手元の住所データ（ABR）。町字の一覧は最初の検索で読み、番地の点は町字ごとに引いたときだけ読む
const addrData = { towns: null, files: new Map(), cityTowns: null, cityTownsSrc: null };
let townsF = null;
const townsP = () => (townsF ??= fetch("data/addr/towns.json").then((r) => r.json()));   // 高知市の町字の一覧。地図に置く町の名前にも使う
async function localAddr(q) {
  if (KUMA) {   // 熊本市（試し）：町名・丁目まで（site/addr_town.js）。候補はどれも町名までなので、地図を寄せて「ここを家にする」を出す
    if (!addrData.cityTowns) {
      if (NATION) return [];   // 全国の束の町名は束（data/nation/）の中にある。無ければ住所は引かない
      addrData.cityTowns = prepCityTowns(await fetch("data/kumamoto/towns.json").then((r) => r.json()));
    }
    return townFind(addrData.cityTowns, q).filter((f) => pointInRing(f.lon, f.lat, state.ring));
  }
  addrData.towns ??= prepTowns(await townsP());
  const load = (id) => {
    if (!addrData.files.has(id)) addrData.files.set(id, fetch(`data/addr/t/${id}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
    return addrData.files.get(id);
  };
  return (await addrFind(addrData.towns, q, load)).filter((f) => pointInRing(f.lon, f.lat, state.ring));
}

function setupFind() {
  $("find").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("q").value.trim();
    if (!q) return;
    if (isPostal(q)) {   // 手元の住所データに郵便番号は無い
      showFound([], NATION ? `郵便番号では探せません。町名と丁目${nationExamples().town ? `（例：${nationExamples().town}）` : ""}か、バス停・病院の名前で探してください。`
        : KUMA ? "郵便番号では探せません。町名と丁目（例：水前寺6丁目）か、バス停・病院の名前で探してください。"
        : "郵便番号では探せません。町名と番地（例：はりまや町1丁目5番1号、比島町2-3-1）か、バス停・病院の名前で探してください。");
      return;
    }
    findAbort?.abort();
    const ac = new AbortController();
    findAbort = ac;
    const local = localFind(q);
    const btn = $("find").querySelector('button[type="submit"]');
    btn.disabled = true;
    showFound(local, "住所を調べています…");
    let addr = [], failed = false;
    try {
      addr = await localAddr(q);
    } catch (err) {
      failed = true;
      console.warn("手元の住所データ", err);
    }
    // 高知市の住所にもバス停・病院の名前にも合わなければ、全国の町名まで候補を出す（11/23。「原町田4丁目」で
    // 「高知市の中では見つかりませんでした」になった）。候補は高知市の外で、バスの判定は出ない
    let out = { items: [], total: 0 };
    if (!addr.length && !local.length && !failed) {
      try {
        out = await jpFind(q, (path) => fetch(`data/jp/${path}`).then((r) => (r.ok ? r.json() : null)));
        // 熊本市（試し）：全国の一覧には熊本市の町名も入っている（高知市だけ除いてある）。熊本市の住所は上の町名の一覧で引くので、ここでは外す
        if (CITY === "kumamoto") out = { items: out.items.filter((f) => !String(f.lg).startsWith("4310")), total: out.total };
        // 全国の束：自分の市区町村（base.codes、政令市は区のコード）の町名は束の一覧で引くので外す
        if (NATION) out = { items: out.items.filter((f) => !(state.base.codes || [CODE]).includes(String(f.lg).slice(0, 5))), total: out.total };
        // 高知市・全国の束の画面では、候補の市区町村に判定があるかを添える（11/23 夜、data/nation/index.json）。熊本市の画面は今までのまま
        if (CITY !== "kumamoto" && out.items.length) {
          const idx = await loadNation();
          if (idx) out = { ...out, idx, items: out.items.map((f) => ({ ...f, nat: nationOf(idx, f.lg) })) };
        }
      } catch (err) {
        console.warn("全国の町名", err);
      }
    }
    if (findAbort !== ac) return;
    btn.disabled = false;
    if (out.items.length) {
      showFound(out.items.map((f) => ({ ...f, kind: "out" })),
        `${out.items.length} 件見つかりました（${out.items.length === 1 ? "" : "どれも"}${CITY_NAME}の外です${out.total > out.items.length ? `。全部で ${out.total} 件あるので、市区町村の名前を足すと絞れます` : ""}）。` +
        (NATION ? `この画面（${CITY_NAME}）でバスの判定ができるのは${CITY_NAME}の中だけです。「判定あり」の候補を押すと、その市区町村の画面に移ります。高知市は上の「市」で切り替えます。`
          : KUMA ? "この画面（熊本市）でバスの判定ができるのは熊本市の中だけです。高知市は上の「市」で切り替えます。"
          : `この地図でバスの判定ができるのは、高知市と、熊本市・${out.idx ? `ほかの ${nationOkCount(out.idx)} 市区町村` : "全国の一部の市区町村"}です（「判定あり」の候補を押すと、その画面に移ります）。`));
      return;
    }
    const all = [...addr, ...local];
    const close = addr.some((f) => !isTownPt(f));
    showFound(all, all.length
      ? `${all.length} 件見つかりました。` +
        (addr.length && !close ? (KUMA ? `${CITY_NAME}の住所は町名・丁目までの候補です（選ぶと地図をそこへ寄せるので、家の場所を押してください）。`
          : "番地まで一致する住所は見つかりませんでした（町名までの候補です。選ぶと地図をそこへ寄せるので、家の場所を押してください）。") : "選ぶと、その場所を家にします（町名までのものは地図を寄せるだけ、病院は開きます）。") +
        (failed ? "住所のデータを読めませんでした（ネットにつながっていないかもしれません）。" : "")
      : failed ? "住所のデータを読めませんでした（ネットにつながっていないかもしれません）。地図を押して選んでください。"
        : NATION ? `見つかりませんでした。町名を漢字で入れるか${nationExamples().town ? `（例：${[nationExamples().town, nationExamples().town2].filter(Boolean).join("、")}）` : ""}、地図を押して選んでください。`
        : KUMA ? "見つかりませんでした。町名を漢字で入れるか（例：水前寺6丁目、植木町岩野）、地図を押して選んでください。"
          : "見つかりませんでした。町名を漢字で入れるか（例：比島町2丁目3番1号、春野町西分）、地図を押して選んでください。");
  });
  $("found").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-k]");
    if (!b) return;
    const f = found[Number(b.dataset.k)];
    $("found").innerHTML = "";
    if (f.kind === "out") {   // この市の外：判定のある市区町村ならその画面に移り、無ければ地図は動かさず、判定が出ない理由を書く
      if (f.nat && OKS.has(f.nat.e[2]) && f.nat.e[3]) { goNation(f); return; }
      if (f.nat) { $("find-status").textContent = `「${f.label}」：${nationWhy(f.nat.e)}`; return; }
      $("find-status").textContent = NATION ? `「${f.label}」は${CITY_NAME}の外です。この画面（${CITY_NAME}）でバスの判定ができるのは${CITY_NAME}の中だけです（高知市は上の「市」で切り替えます）。`
        : KUMA ? `「${f.label}」は熊本市の外です。この画面（熊本市）でバスの判定ができるのは熊本市の中だけです（時刻表データと病院を熊本市の分しか入れていないため。高知市は上の「市」で切り替えます）。`
        : `「${f.label}」は高知市の外です。この地図でバスの判定ができるのは、高知市と、熊本市・全国の一部の市区町村です。`;
      return;
    }
    if (f.kind === "hosp") {
      openHospital(f.id);
      $("find-status").textContent = `「${f.label}」を開きました。`;
      return;
    }
    if (isTownPt(f)) {   // 町名・丁目までしか合わない（町名だけを入れたときも）：点は町の代表の位置なので、家にはせず地図を寄せるだけ
      map.setView([f.lat, f.lon], 15);   // 町名が読める縮尺（11/23 まで 16。住民役「拡大されすぎて町名も印も無い」）
      // 寄せた所に「このあたり」の吹き出しと「ここを家にする」を出す（11/23、住民役「町名までのとき地図の上に印も案内も無い」）
      pickHome(L.latLng(f.lat, f.lon), `「${esc(f.label)}」のあたり（町の代表の位置）です。家の場所を地図で${TOUCH_ONLY ? "押して" : "クリックして"}選ぶか、ここを家にします。`);
      $("find-status").textContent = `「${f.label}」のあたりに地図を寄せました。家の場所を地図で${TOUCH_ONLY ? "押して" : "クリックして"}選んでください。`;
      showMapOnPhone();
      return;
    }
    setHome(f.lat, f.lon, { name: { name: f.label, stop: f.kind === "stop" } });
    $("find-status").textContent = `「${f.label}」を家の場所にしました。違うときは、地図を押して直せます。`;
  });
  $("here").addEventListener("click", () => {
    if (!("geolocation" in navigator)) {
      $("find-status").textContent = "この端末では、今いる場所を調べられません。";
      return;
    }
    $("find-status").textContent = "今いる場所を調べています…（ブラウザが位置を使ってよいか聞きます）";
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      $("find-status").textContent = setHome(lat, lon, { name: { name: "今いる場所" } }) ? "今いる場所を家の場所にしました。違うときは、地図を押して直せます。"
        : `今いる場所は${CITY_NAME}の外のようです。住所で探すか、地図を押してください。`;
    }, (err) => {
      $("find-status").textContent = err.code === err.PERMISSION_DENIED
        ? "位置を使う許可がありませんでした。住所で探すか、地図を押してください。"
        : "今いる場所を調べられませんでした。住所で探すか、地図を押してください。";
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
}

// 全国の町名の候補から、判定のある市区町村の画面に移る（11/23 夜）。移った先で候補の位置へ地図を寄せ、「ここを家にする」を出す。
// 位置は sessionStorage（家にはせず寄せるだけの印）と # の lat・lon の両方で渡す（sessionStorage が使えないときは # の位置を家にする）
function goNation(f) {
  const key = f.nat.e[3];
  try { sessionStorage.setItem("bb-pick", JSON.stringify({ key, label: f.label, lat: f.lat, lon: f.lon })); } catch (err) { console.warn("sessionStorage", err); }
  $("find-status").textContent = `「${f.label}」の${f.nat.e[1]}の画面に移ります…`;
  const h = `#${key === "kochi" ? "" : `${key}&`}lat=${f.lat.toFixed(5)}&lon=${f.lon.toFixed(5)}`;
  location.hash = h;
  if (key === CITY) location.reload();   // 同じ画面の鍵なら hashchange では読み直さない
}
// 移った先：sessionStorage の印がこの画面の鍵と # の位置に合えば、町名の一覧で候補の町の位置を引き直して寄せる（全国の町名の候補の位置は
// 市区町村の代表の点なので）。合えば true（家にはしない）
function takePick(lat, lon) {
  let pk = null;
  try { pk = JSON.parse(sessionStorage.getItem("bb-pick") || "null"); sessionStorage.removeItem("bb-pick"); } catch (err) { return false; }
  if (!pk || pk.key !== CITY || Math.abs(pk.lat - lat) > 1e-4 || Math.abs(pk.lon - lon) > 1e-4) return false;
  let pos = { lat, lon };
  const D = addrData.cityTowns;
  if (D) {
    const i = pk.label.indexOf(D.city);
    const hit = townFind(D, i >= 0 ? pk.label.slice(i) : pk.label).find((t) => pointInRing(t.lon, t.lat, state.ring));
    if (hit) pos = hit;
  }
  map.setView([pos.lat, pos.lon], 15);
  pickHome(L.latLng(pos.lat, pos.lon), `「${esc(pk.label)}」のあたり（町の代表の位置）です。家の場所を地図で${TOUCH_ONLY ? "押して" : "クリックして"}選ぶか、ここを家にします。`);
  $("find-status").textContent = `「${pk.label}」のあたりに地図を寄せました。家の場所を地図で${TOUCH_ONLY ? "押して" : "クリックして"}選んでください。`;
  say(`家の場所を探すか、地図で押してください（${CITY_NAME}の中）。`);
  state.moved = true;
  show();
  return true;
}

// 町字の代表点か（家にしない）。town の段か、町名だけが全部一致したもの（addr.js の pt）
const isTownPt = (f) => f.kind === "addr" && (f.level === "town" || f.pt === "town");

function showFound(list, msg) {
  found = list;
  $("find-status").textContent = msg;
  revealFound();
  const kind = (f) => f.kind === "addr" ? (isTownPt(f) ? "町名まで（地図を寄せる）" : { exact: "住所", block: "住所・番地まで一致" }[f.level])
    : f.kind === "stop" ? "バス停・電停" : f.kind === "out" ? (f.nat ? `${f.nat.e[1]}：${OKS.has(f.nat.e[2]) ? layerText(f.nat.e) : "判定なし"}` : `${CITY_NAME}の外（判定なし）`) : "病院";
  $("found").innerHTML = list.map((f, k) =>
    `<li><button type="button" data-k="${k}"><span>${esc(f.label)}</span><span class="small">${kind(f)}</span></button></li>`).join("");
}

// 名前の一致：完全に同じ → 始まりが同じ → 含む、の順。同じ名前の標柱は 1 つにまとめる
function localFind(q) {
  const n = norm(q);
  const rank = (name) => { const m = norm(name); return m === n ? 0 : m.startsWith(n) ? 1 : m.includes(n) ? 2 : -1; };
  const stops = new Map();
  for (const [name, lat, lon] of state.base.stops) {
    if (rank(name) < 0 || !pointInRing(lon, lat, state.ring)) continue;
    const g = stops.get(name) || { label: name, kind: "stop", lat: 0, lon: 0, n: 0, r: rank(name) };
    g.lat += lat; g.lon += lon; g.n++;
    stops.set(name, g);
  }
  const out = [...stops.values()].map((g) => ({ ...g, lat: g.lat / g.n, lon: g.lon / g.n }));
  for (const h of state.base.hospitals) {
    if (rank(h.name) >= 0) out.push({ label: h.name, kind: "hosp", lat: h.lat, lon: h.lon, id: h.id, r: rank(h.name) });
  }
  out.sort((x, y) => x.r - y.r || x.label.length - y.label.length || x.label.localeCompare(y.label, "ja"));
  return out.slice(0, 8);
}

// 縦の並びでは、探した結果が画面の下に隠れないように入力欄を画面の上に寄せ、キーボードを閉じる
const calm = matchMedia("(prefers-reduced-motion: reduce)");
function revealFound() {
  if (PC.matches) return;
  $("q").blur();
  $("find").scrollIntoView({ block: "start", behavior: calm.matches ? "auto" : "smooth" });
}
function showMapOnPhone() {
  if (!PC.matches) $("map").scrollIntoView({ block: "start", behavior: calm.matches ? "auto" : "smooth" });
}

// ---------- 家 ----------
// sel＝家と一緒に開く病院。name＝家の呼び名 { name, sample（見本の家）, stop（停留所） }。地図で押したときなどは null。near＝停留所の近くを仮の家にしたときの { name, walk（分） }
function setHome(lat, lon, { fit = true, name = null, near = null, sel = null, save = true } = {}) {
  map.closePopup();
  if (!pointInRing(lon, lat, state.ring)) {
    const out = `${CITY_NAME}の外です。${CITY_NAME}の中（点線の内側）を押してください。`;
    if (!state.comp) say(out);
    else if (map.getBounds().contains([lat, lon])) popup([lat, lon], `<p>${esc(out)}</p>`);
    return false;
  }
  const comp = compAt(lat, lon);
  if (sel || (screenNow() !== "open" && state.comp)) state.sel = sel;   // 家を選び直したら一覧から。家が決まる前に開いた病院だけは、続きを見せる
  Object.assign(state, { home: { lat, lon }, homeName: name, nearFrom: near, comp, nearStop: comp.stops.length ? null : nearestStopTo(lat, lon), tables: null, step: null, seek: false });
  state.more.clear();
  show(fit);
  scrollTo(0, 0);
  if (save) saveHash();
  return true;
}
// 高知市は表から、ほかの市は時刻表から（day.js）、一日の値を出す
const compAt = (lat, lon) => (KUMA ? composeTT(state.tt, state.base, lat, lon) : compose(state.base, lat, lon));
// 家の呼び名：field＝見出しの帯の欄、plate＝地図の名札と読み上げ
function homeNames() {
  const { name, sample, stop } = state.homeName ?? {}, near = state.nearFrom;
  if (near) return { field: `${near.name}の近く`, plate: `${near.name}（仮の家）` };
  return { field: name ? `${name}${sample ? "（見本）" : ""}` : "選んだ場所", plate: sample || stop ? `${name}の家` : "家" };
}
const nearestHomeStop = () => state.comp.stops.reduce((x, y) => (y[2] < x[2] ? y : x));
const noHomeStop = () => !!state.comp && state.comp.stops.length === 0;
// いちばん近い停留所 [名前, 直線の m, 緯度, 経度]。時刻表の全部の標柱から測る
function nearestStopTo(lat, lon) {
  let best = null;
  for (const [name, slat, slon] of state.tt.stops) {
    const m = distM(lat, lon, slat, slon);
    if (best === null || m < best[1]) best = [name, m, slat, slon];
  }
  return best;
}

// 家の場所についての答え（#home）。近くに停留所が無い家だけ、図の代わりに大きく出す。ふだんは読み上げだけで、目には一覧の下（listNote）で見せる
const stopsText = () => {
  const { base, comp } = state, near = nearestHomeStop();
  return `家から ${base.assumptions.home_m}m 以内のバス停・電停：${new Set(comp.stops.map(([, i]) => base.stops[i][0])).size} か所（いちばん近いのは「${base.stops[near[1]][0]}」、歩いて約 ${minutes(near[2])} 分）`;
};
function homeHtml() {
  const { base, nearStop } = state;
  if (!nearStop) return `<p>${esc(stopsText())}</p>`;
  const [name, m, lat, lon] = nearStop, walk = minutes(walkSec(m, base.assumptions));
  return `<h2>${PART ? "家の近くに時刻表データの停留所なし" : `家から ${base.assumptions.home_m}m 以内に停留所がありません`}</h2>` +
    `<p>いちばん近い停留所は<b>${esc(name)}</b>。直線で約 ${m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`}、歩いて約 ${walk} 分です。</p>` +
    `<button type="button" class="near-btn" data-near="${lat},${lon}" data-name="${esc(name)}" data-walk="${walk}">${esc(name)}の近くを家にして調べる</button>` +
    `<p class="small">${KUMA ? "JR の駅や、この地図に時刻表データを入れていない乗り物（乗合タクシーなど）がある地区かもしれません。" : "市の乗合タクシー（予約制）、病院の送迎バス、JR は計算に入っていません。<br>使えることがあります。"}</p>`;
}
// 最初の画面に出す 1 行（読み込み中・市の外など）
function say(text) {
  $("home").className = "home busy";
  $("home").textContent = text;
}

// ---------- 1 院ごとの判定と便 ----------
// 家を出る時刻を決めたときは、a・a1 を「その時刻に出て最も早く着く時刻」に差し替える（now.js）
function updateNow() {
  if (!state.comp || state.t === null) { state.nowArr = null; state.nowKey = ""; return; }
  const key = `${state.home.lat},${state.home.lon},${state.t}`;
  if (key === state.nowKey) return;
  state.nowArr = nowArrivals(state.tt, state.base, state.comp.stops, state.t);
  state.nowKey = key;
}
function rOf(i) {
  const r = state.comp?.hospitals[i];
  if (!r || !state.nowArr) return r;
  return { ...r, a: state.nowArr.a[i], a1: state.nowArr.a1[i] };
}

function judge(h, i, t = state.t, r = t === null ? state.comp?.hospitals[i] : rOf(i)) {
  if (noPos(h)) return { kind: "位置の情報なし", windows: [] };
  if (!state.comp) {
    const ws = windowsFor(h, state.day, state.dept);
    if (!ws.length) return { kind: "受付なし", windows: [] };
    if (t !== null && ws.every((w) => hm(w[1]) <= t)) return { kind: "受付は終わり", windows: ws.map((w) => ({ w, v: "受付は終わり" })) };
    return { kind: "未設定", windows: [] };
  }
  return hospitalVerdictAt(state.base.assumptions, h, r, state.day, state.dept, t);
}
// 1 院の便（trips.js の dayRow）。受付は終わりの院も、着く時刻を見せるので、その時刻からの行きを足す
function tripsOf(i, j, t) {
  const { base, tables, day, dept } = state, o = dayRow(base, tables, i, j, day, dept, t);
  return tables && j.kind === "受付は終わり" ? { ...o, row: rowTrips(tables, i, { direct: false, ok: false, win: [0, 0], stay: 0, t }) } : o;
}
// 画面のどこも、この並びから引く。便の表がまだ無い間は o が null
function rowAt(h, i, t = state.t, j = judge(h, i)) {
  const { comp, tables, nowArr } = state;
  return { h, i, j, kind: j.kind, name: state.names[i], dist: comp?.hospitals[i].m ?? 0, o: comp && !tables ? null : tripsOf(i, j, t), arrive: !comp || t === null ? null : tables ? arriveOf(tables, i, t) : nowArr.a[i] };
}
const rowOf = (id) => state.rows.find((q) => q.h.id === id);
// つまみを動かしている間の 1 院。着く時刻は便の表から引く（時刻表を流し直さない）
function rowAtTime(q, t) {
  const { any, one } = state.tables, r = state.comp.hospitals[q.i];
  return rowAt(q.h, q.i, t, judge(q.h, q.i, t, t === null ? r : { ...r, a: arriveFrom(any[q.i].go, t), a1: arriveFrom(one[q.i].go, t) }));
}
// words.js に渡す、1 院ごとの値
const wordsOf = (q, step) => ({
  asm: state.base.assumptions, kind: q.kind, part: PART, day: state.day, dept: state.dept, home: homeNames().plate, name: q.name, dist: q.dist, near: state.nearFrom?.walk, noStop: noHomeStop(),
  depts: state.dept || !q.h ? null : windowsFor(q.h, state.day, null),
  arrive: q.arrive, more: state.tables && q.o ? moreTrips(state.tables, q.i, q.o, state.base.assumptions) : { go: [], back: [], sooner: null }, step,
});
const nearHome = () => ({ near: state.nearFrom?.walk });
const roundOf = (n) => (n["乗り換えなしで往復"] || 0) + (n["乗り換えれば往復"] || 0);

// 便の表は家ごとに 1 回、軸の端と時刻ごとの往復できる院の数は、曜日か診療科が替わるたび
const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
function setTables() {
  const { base, comp, tt, day, dept } = state, key = `${day},${dept}`;
  if (state.tables && state.dayKey === key) return;
  state.tables ??= dayTables(tt, base, comp.stops);
  state.dayKey = key;
  state.ends = span(base.hospitals.map((h, i) => dayRow(base, state.tables, i, judge(h, i, null), day, dept)));
  state.rounds = kindsByTime(base, comp, state.tables, day, dept, HOURS.map((q) => q * 3600)).map(roundOf);
}

// ---------- 画面 ----------
const PC = matchMedia("(min-width: 1200px)");      // 2 列にする幅（style.css と同じ）
const app = document.querySelector(".app");
const screenNow = () => document.body.dataset.screen;
const painted = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));   // 次の描画が済むまで待つ
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

// 全部を描き直す。便の表がまだ無ければ、先に判定と文を出し、描画の後に計算して足す。fit＝地図の窓も合わせる
async function show(fit = false) {
  const { base, comp } = state;
  if (!base) return;
  updateNow();
  updateBurden();
  if (state.tables) setTables();
  state.rows = base.hospitals.map((h, i) => rowAt(h, i));
  const next = state.view === "area" ? "area" : state.seek || !(comp || state.sel) ? "start" : state.sel ? "open" : "list";
  if (screenNow() === "list" && next !== "list") state.listAt = [scrollY, $("list-box").scrollTop];
  document.body.dataset.screen = next;
  keepPlace();
  document.body.toggleAttribute("data-t", state.t !== null);
  document.body.toggleAttribute("data-near", !!state.nearFrom);
  fillBar();
  fillLegend();
  if (screenNow() === "list") fillList();
  if (screenNow() === "open") fillOpen();
  else { $("day-chart").innerHTML = ""; state.chart = null; }
  if (screenNow() === "start") fillStart();
  fillLeave();
  if (fit) state.moved = false;
  if (fit) fitMap();
  drawUnder();
  redraw();
  if (!comp || state.tables) return;
  await painted();
  if (state.comp !== comp || state.tables) return;
  setTables();
  show();
}
addEventListener("resize", () => { show(); fitMap(); });

// 端末の「戻る」で 1 つ前の画面に戻れるように、画面が替わるたびに履歴を 1 つ足し、開いた病院と地区ごとの画面は # にも書く
// （開いたまま別の院へ替えるときは足さない）。履歴に入れるのは { screen, sel, from }。from＝直前の画面
function keepPlace() {
  const screen = screenNow(), { sel } = state, was = history.state;
  if (was?.screen === screen && was.sel === sel) return;
  if (!was) { history.replaceState({ screen, sel }, ""); return; }
  if (was.screen === screen) history.replaceState({ ...was, sel }, ""); else history.pushState({ screen, sel, from: was.screen }, "");
  saveHash();
}
addEventListener("popstate", ({ state: s }) => {
  if (!s || !state.base || cityOf(location.hash) !== CITY) return;   // # を替えたときは null。市が替わるときは、すぐ後の hashchange が読み直す
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  if (!state.comp && s.screen !== "start" && location.hash.includes("lat=")) return location.reload();   // 読み直した後に進むと、家は # にしか無い
  const was = state.sel;
  Object.assign(state, { sel: s.sel, step: null, seek: s.screen === "start" });
  setView(s.screen === "area" ? "area" : "hosp");
  settle(was);
  if (location.hash) saveHash();   // 開いている間に替えた曜日や時刻を、戻った先の # にも書く
});
// 画面が替わった後の、スクロールの位置と focus。was＝それまで開いていた病院
function settle(was) {
  const screen = screenNow();
  scrollTo(0, screen === "list" ? state.listAt[0] : 0);
  if (screen === "open") {
    $("lower").scrollTop = 0;
    $("open-h").focus({ preventScroll: true });
  } else if (screen === "list") {
    $("list-box").scrollTop = state.listAt[1];
    document.querySelector(`#list [data-id="${was}"]`)?.focus({ preventScroll: true });
  }
}
function openHospital(id) {
  map.closePopup();
  Object.assign(state, { sel: id, step: null, seek: false });
  show(true);
  settle();
}
function toList() {
  if (history.state.from === "list") return history.back();
  const was = state.sel;
  Object.assign(state, { sel: null, step: null, seek: false });
  show(true);
  settle(was);
}
// 「変える」：最初の画面の探す欄へ戻る。家はそのままなので、探さずに一覧へも戻れる
function toFind() {
  state.seek = true;
  show(true);
  scrollTo(0, 0);
  $("q").focus();
}

document.addEventListener("click", (e) => {
  const at = (k) => e.target.closest(`[data-${k}]`);
  const near = at("near"), row = at("id"), more = at("more"), step = at("step");
  if (near) setHome(...near.dataset.near.split(",").map(Number), { near: { name: near.dataset.name, walk: Number(near.dataset.walk) } });
  else if (row) openHospital(row.dataset.id);
  else if (more) openMore(more.dataset.more);
  else if (step) takeStep(...step.dataset.step.split(","));
  else if (at("tolist")) toList();
  else if (at("tofind")) toFind();
  else if (at("notime")) setTime(null);
  else if (at("at")) setTime(hm(at("at").dataset.at));
  else if (at("hinfo")) openInfo();
  else if (at("about")) $("about").showModal();
  if (!e.target.closest("#city-d")) $("city-d").open = false;
});

// 判定の印と言葉。一部だけの市では「行けない」を「見つからない」の印で出す
const markOf = (kind) => (PART && kind === "行けない" ? "見つからない" : kind);
const icon = (kind) => `<span class="mk">${mark(markOf(kind), 22)}</span>`;
const word = (kind, where) => kindWord(kind, where, { part: PART, dept: state.dept });
const paint = (parts) => parts.map(({ color, text }) => (color ? `<b class="${color}">${esc(text)}</b>` : esc(text))).join("");

// 見出しの帯の家の欄と、知らせの帯
function fillBar() {
  const { comp, homeName, nearFrom } = state, { field } = homeNames(), el = $("home-line");
  el.hidden = !comp;
  if (comp) {
    const full = homeName || nearFrom || !comp.stops.length ? field : `${field}（いちばん近い停留所「${state.base.stops[nearestHomeStop()[1]][0]}」）`;
    el.innerHTML = `<span class="hb-l">家</span><b title="${esc(full)}">${esc(field)}</b><button type="button" data-tofind>変える</button>`;
    const b = el.querySelector("b");
    if (homeName?.sample && b.scrollWidth > b.clientWidth) b.textContent = homeName.name;
    $("home").className = state.seek ? "home busy" : comp.stops.length ? "home" : "home warn";
    $("home").innerHTML = state.seek ? `<button type="button" class="link" data-tolist>一覧に戻る</button>` : homeHtml();
  }
  // 選んでいる日付と診療科は、欄に入るように「今日」と院の数を省く
  for (const o of $("day").options) if (o.dataset.t) o.textContent = o.selected ? o.dataset.t : `${o.dataset.t} 今日`;
  for (const o of $("dept").options) if (o.value) o.textContent = o.selected ? o.value : `${o.value}（${o.dataset.n}）`;
  $("when-open").textContent = `${state.date ? mdw(state.date) : `${state.day}曜`}・${state.dept ?? "どの科でも"}`;
  $("near-note").hidden = !nearFrom;
  if (nearFrom) $("near-note").textContent = `家は「${nearFrom.name}」の近くに仮に置いています。本当の家からはここまで歩いて約 ${nearFrom.walk} 分かかるので、家を出る時刻はその分早くなります。`;
  $("late-note").hidden = !(comp && homeName?.t && state.t === null);
  if (homeName?.t) $("late-note").innerHTML = `${esc(homeName.name)}は帰りが早い。<button type="button" class="link" data-at="${homeName.t}">${Number(homeName.t.slice(0, 2))} 時に出る</button>`;
  $("when").innerHTML = comp && state.reason ? whenNote(state.reason) : "";
}

// 印の見方と院の数。1 院も無い判定は出さない
const LEGEND = [...VERDICTS5, "受付は終わり", "歩いて行ける", "停留所が遠い", "受付なし"];
function countKinds(rows = state.rows) {
  const n = {};
  for (const { kind } of rows) n[kind] = (n[kind] || 0) + 1;
  return n;
}
function fillLegend() {
  const n = countKinds(), demo = screenNow() === "start" && state.demo, on = !!state.comp && !state.seek;
  const items = (kinds, m) => kinds.filter((k) => m[k]).map((k) => `<li data-kind="${k}">${icon(k)}<span>${esc(word(k, "legend"))} ${m[k]}</span></li>`).join("");
  $("legend-n").textContent = demo ? `${demo.c.home}から往復できる ${roundOf(demo.n)} 院` : on ? `${noHomeStop() ? "バスで" : ""}往復できる病院は ${roundOf(n)} 院` : "";
  $("legend-list").innerHTML = demo ? items(ROUND, demo.n) : on ? items(LEGEND, n) : "";
  $("summary").textContent = state.comp ? ORDER.filter((k) => n[k]).map((k) => `${word(k, "full")} ${n[k]}`).join("・") : "";
}

// ---------- 最初の画面 ----------
// 見本：見本の家から 1 院への、水曜・内科・時刻を決めない 1 日。先に題と探す欄を見せ、重い計算は描画の後に 1 つずつ済ませて足す
async function addDemo() {
  const { base, tt } = state, home = demoHome();
  plateBox.hidden = !home;
  if (!home) { state.demo = null; return; }
  await painted();
  fillSamples();
  try { state.demo = await makeDemo(base, tt, home); } catch (err) { state.demo = null; console.error("見本", err); }
  if (screenNow() !== "start") return;
  show();
  if (!state.moved) fitMap();
}
async function makeDemo(base, tt, home) {
  const day = "水", dept = "内科", asm = base.assumptions, comp = compAt(home.lat, home.lon);
  const rows = base.hospitals.filter((h) => !noPos(h)).map((h) => {
    const i = base.hospitals.indexOf(h), j = hospitalVerdictAt(asm, h, comp.hospitals[i], day, dept, null);
    return { h, i, j, kind: j.kind, name: state.names[i], dist: comp.hospitals[i].m };
  });
  // 病院は決めてあればそれ、なければ乗り換えて往復できる、いちばん近い院（無ければ乗り換えなしの院）
  const near = (kind) => rows.filter((q) => q.kind === kind).sort((p, q) => p.dist - q.dist)[0], q = rows.find((x) => home.to && x.name === home.to) ?? near("乗り換えれば往復") ?? near("乗り換えなしで往復");
  if (!q) return null;
  await painted();
  const tables = dayTables(tt, base, comp.stops);
  q.o = dayRow(base, tables, q.i, q.j, day, dept);
  if (!KUMA) state.shapes ??= await loadShapes();
  await painted();
  const c = { asm, kind: q.kind, part: PART, day, dept, depts: null, home: `${sampleName(home).name}の家`, name: q.name, dist: q.dist, arrive: null, more: moreTrips(tables, q.i, q.o, asm) };
  return { home, day, dept, tables, rows, q, c, n: countKinds(rows), ...modelOf(q.h, q.o, comp) };
}
// 見本の家のボタン（家の印・名札・1 日の便の目盛り）。便は、家の近くの停留所を最初に出る時刻で 1 便 1 本。高知市は SAMPLES、名前を出すほかの市は
// samples.js（scripts/sample_homes.py）の 2 つ
function fillSamples() {
  const { base, tt: T } = state;
  const days = samples().map((s) => {
    const near = new Set(homeStops(base, s.lat, s.lon).map(([, i]) => i));
    return near.size ? departures(T, near).map((v) => v / 3600) : null;   // null＝近くに停留所が無い
  });
  const t0 = Math.min(5, ...days.flatMap((d) => d ?? [])), t1 = Math.max(24, ...days.flatMap((d) => d ?? []));
  if (KUMA) document.querySelector(".s-hint.small .pc").textContent = "便の数と目盛りは、家の近くを 1 日に出るバスと電車";
  plateBox.replaceChildren(...samples().map((s, k) => {
    const b = document.createElement("button"), own = s === demoHome(), day = days[k], many = day?.length.toLocaleString("ja-JP");
    b.type = "button";
    b.className = own ? "bare own" : "";
    b.setAttribute("aria-label", `見本の家：${s.label}。${day ? `家の近くを出るバスと${KUMA ? "" : "路面"}電車は 1 日 ${many} 便` : "停留所なし"}。押すとこの家で試せます`);
    b.innerHTML = `<svg class="hs" width="1" height="1">${house([0, 0], 1)}</svg><b>${esc(sampleName(s).name)}<span class="ie">の家</span></b><svg class="ar" width="12" height="9" viewBox="0 0 12 9"><path d="M6 0L12 9H0z" fill="#121C2B"/></svg> <span class="dn">${day ? `1 日 <b>${many}</b> 便` : "停留所なし"}</span>` +
      `<svg class="tk" width="108" height="13" viewBox="0 0 108 13"><path d="${(day ?? []).map((t) => `M${((t - t0) / (t1 - t0) * 108).toFixed(1)} 11v-10`).join("")}" stroke="#14305C" stroke-width=".9"/>${own ? "" : `<path d="M0 12H108" stroke="#121C2B" stroke-width="2.4"/>`}</svg>`;
    b.addEventListener("click", () => {
      if (own && state.demo) return openDemo();
      if (state.t !== null) Object.assign(state, { t: null, userWhen: true, reason: null });
      $("time").value = "";
      setHome(s.lat, s.lon, { name: sampleName(s) });
    });
    return b;
  }));
}
// 見本の結果を出した条件（水曜・内科、時刻は決めない）のまま、その家の一覧か病院を開く
function openDemo(id) {
  const { home, day, dept, tables } = state.demo;
  Object.assign(state, { day, dept, date: null, t: null, userWhen: true, reason: null });
  fillDays();
  $("dept").value = dept;
  setHome(home.lat, home.lon, { name: sampleName(home), sel: id });
  state.tables = tables;
  show(true);
  settle();
}
$("sample-open").addEventListener("click", () => openDemo(state.demo.q.h.id));

// 見本の見出し・線の説明・図
function fillStart() {
  const { demo } = state, pc = PC.matches, box = $("day-chart");
  state.demoP ??= addDemo();
  $("q").placeholder = pc ? example : $("q").clientWidth >= 190 ? "住所・バス停・病院名" : $("q").clientWidth >= 130 ? "住所・バス停" : "住所など";
  $("sample").hidden = state.demo === null;   // 計算が済むまでは、場所だけ空けておく
  $("sample-open").hidden = !demo;
  if (!demo) { app.style.removeProperty("--up"); return; }
  const { q: { h, kind, o }, m, c, home } = demo;
  $("sample-h").textContent = `見本：${c.home}から${c.name}へ`;
  $("sample-body").innerHTML = `<p class="verdict ok">${icon(kind)}<span>${esc(word(kind, "open"))}</span><span class="cond">${c.day}曜・${c.dept}</span></p>` + [...goWords(o, m, c), ...backWords(o, m, c)].filter((x) => x.color).map(keyHtml).join("");
  const opt = { ...(pc ? { width: 640, left: 0, right: 0 } : { width: innerWidth, left: 48, right: 22, phone: true }), span: span([o]), first: true, start: leaveWords(o, m, c), goal: place(c), label: esc(`見本。${chartLabel(o, m, c)}`) };
  let ch = dayChart(m, o, { ...opt, height: 100 });
  if (pc) {
    app.style.setProperty("--up", `${ch.yHosp}px`);
    const at = ({ lat, lon }) => [lat, lon], most = startHeight({ home: at(home), hosp: at(h), homes: samples().map(at), height: map.getContainer().clientHeight });
    ch = dayChart(m, o, { ...opt, height: clamp(box.clientHeight - ch.yHosp - 78, 130, most) });
  }
  box.innerHTML = ch.svg;
  state.chart = ch;
}

// ---------- 家を決めた後の一覧 ----------
function fillList() {
  const { t } = state, n = roundOf(countKinds()), x = numbers(n, t, nearHome()), phone = !PC.matches, notice = !$("trial").hidden || !$("near-note").hidden || !$("late-note").hidden || $("when").textContent;
  $("list-h").innerHTML = paint(x.head);
  $("list-lead").innerHTML = (state.dept ? "" : `<b>${phrase("科によって受付の終わりが違います。診療科を選んでください。")}</b><br>`) + paint(phone ? x.phone : x.lead);
  const quick = x.head.map((q) => q.text).join("");
  if ($("quick").textContent !== quick) $("quick").textContent = quick;
  // PC で知らせの帯があるときは、最初に出す行が窓に入るまで、2 院まで減らす（高さは style.css の、段の見出し 36px と 1 行）
  const fits = (gs) => gs.reduce((h, g) => h + 36 + g.show * (t === null ? 50 : 48), 0) <= $("list-box").clientHeight;
  let less = 0, first = groups(state.rows, { t, part: PART });
  while (!phone && notice && less < 2 && !fits(first)) first = groups(state.rows, { t, part: PART, less: ++less });
  const G = first.map((g) => ({ ...g, key: ROUND.includes(g.rows[0].kind) ? g.rows[0].kind : "往復できない" }));
  // 段に入らない院（停留所なし・受付の情報なしなど）は、一覧の下の 1 行の数を押すと並ぶ
  const rest = [...foot(state.rows, wordsOf({ kind: "" })), ...["位置の情報なし"].map((kind) => ({ kind, name: "", text: `${kind} ${countKinds()[kind]} 院` })).filter((q) => countKinds()[q.kind])];
  for (const { kind, text, name } of rest) {
    if (!name && state.more.has(kind)) G.push({ head: text, key: kind, rows: state.rows.filter((q) => q.kind === kind).sort((p, q) => p.dist - q.dist), show: Infinity });
  }
  state.listed = new Set();
  $("list").innerHTML = G.map((g, k) => {
    const rows = state.more.has(g.key) ? g.rows : g.rows.slice(0, noHomeStop() ? 0 : g.show), left = g.rows.length - rows.length;
    for (const q of rows) state.listed.add(q.h.id);
    return `<div class="grp"><h3>${esc(g.head)}</h3>${k || !ROUND.includes(g.rows[0].kind) ? "" : `<p>${paint(x.note)}</p>`}${left ? `<button type="button" class="link" data-more="${esc(g.key)}">${rows.length ? `ほかの ${left} 院` : "一覧を見る"}</button>` : ""}</div>` +
      `<ul class="rows">${rows.map(rowHtml).join("")}</ul>`;
  }).join("");
  $("list-foot").innerHTML = rest.map(({ kind, name, text }) => {
    const one = name && state.rows.find((q) => q.kind === kind);
    return `<span>${icon(kind)}${one ? `<button type="button" data-id="${one.h.id}">${esc(name)}</button>${esc(text)}` : `<button type="button" class="num" data-more="${kind}">${esc(text).replace("時刻表データの", "$&<wbr>")}</button>`}</span>`;
  }).join("");
  listNote();
  fillAxis(n);
  fillMinis(phone ? { width: innerWidth, height: 26, phone } : { width: 680, height: t === null ? 23 : 21 });
}
const ROUND = VERDICTS5.slice(0, 2);
function openMore(key) {
  const before = state.listed;
  state.more.add(key);
  fillList();
  redraw();
  const added = [...document.querySelectorAll("#list [data-id]")].find((el) => !before.has(el.dataset.id));
  added?.focus({ preventScroll: true });
  added?.scrollIntoView({ block: "nearest" });
}

// 一覧の 1 行（家を決めた後の一覧と、病院を開いた画面の「ほかの院」で同じ）。図は後から fillMinis が入れる
function rowHtml(q) {
  const { h, kind, name, dist, o } = q, c = wordsOf(q), round = ROUND.includes(kind), [far, fast] = farWords(dist, state.t === null ? shortest(h) : null), past = pastNote(o, c);
  const times = o?.row?.works ? `${state.t === null ? `遅くとも${place(c)}を ${fmt(o.row.main[0])} に出る` : `${fmt(o.row.main[1])} に着く`}・帰りは病院を ${fmt(o.row.last[0])} までに出る` : "";
  const right = round ? `<span class="far">${far}${past ? `<span class="past">${past}</span>` : fast ? `<span class="fast">${fast}</span>` : ""}</span>`
    : kind === "歩いて行ける" ? `<span class="far">${why({ wins: [] }, c)}</span>`
    : kind === "未設定" ? `<span class="far">受付 ${o.wins.map((w) => w.map(fmt).join("〜")).join("・")}</span>`
    : `<span class="why"><b>${esc(rowWord(kind, c, state.t))}</b><span>${phrase((kind === "位置の情報なし" ? stateWords(o, null, c)[0] : o ? why(o, c) : "") + past)}</span></span>`;
  return `<li class="row${round ? "" : " bad"}"><button type="button" class="row-b" data-id="${h.id}" title="${esc(h.name)}">${icon(kind)}<span class="nf"><b class="nm">${foldName(name)}</b>${cautionTag(h)}${right}</span>` +
    `<span class="visually-hidden">${round || kind === "歩いて行ける" ? esc(word(kind, "open")) : ""}　${times}</span><span class="mini"></span></button></li>`;
}
const cautionTag = (h) => (state.info?.h?.[h.id]?.caution ? `<span class="caution-tag">閉院の可能性</span>` : "");
// 今日の日付を見ているときだけの、もう過ぎた時刻の断り
function pastNote(o, c) {
  const { ymd: today, sec } = jstNow();
  return o && state.date === today ? pastWords(o, c, sec) : "";
}
// 病院の名を 2 行に折るときの切れ目（words.js の split2）
function foldName(name) {
  const two = split2(name);
  return two ? `<span class="np">${esc(two[0])}</span>${name.startsWith(two.join("")) ? "" : " "}<span class="np">${esc(two[1])}</span>` : esc(name);
}
// 文を、句の切れ目でだけ折る
const phrase = (text) => text.replace(/[、。]|(?=（)/g, "$&\n").split("\n").filter(Boolean).map((x) => `<span class="nw">${esc(x)}</span>`).join("");

// 行の小さい図を、上の行から順に入れる。院の多い市で画面が固まらないよう、50ms ごとに操作へ譲る
let filling = 0;
async function fillMinis(size) {
  const turn = ++filling, els = document.querySelectorAll("#list .mini");
  if (state.comp && !state.tables) return;
  for (const el of els) el.style.minBlockSize = `${size.height + 10}px`;
  let until = performance.now() + 50;
  for (const el of els) {
    if (performance.now() > until) {
      await (globalThis.scheduler?.yield ? scheduler.yield() : new Promise((r) => setTimeout(r)));
      if (turn !== filling) return;
      until = performance.now() + 50;
    }
    const { o, kind } = rowOf(el.closest("[data-id]").dataset.id);
    el.innerHTML = miniChart(o, { ...size, span: state.ends, word: kind === "歩いて行ける" ? kind : "" });
  }
}

// 一覧の下：家の近くの停留所と、並び方と言葉の説明
function listNote() {
  const parts = [], { comp, rows } = state;
  if (comp.stops.length) parts.push(`${esc(stopsText())}。`, `時刻は、「乗り換えなしで往復」の病院は乗り換えなしの便、ほかは乗り換え ${state.base.assumptions.max_rides - 1} 回までの便です（それより多く乗り換えないと往復できない病院だけ、乗り換えの多い便）。往復できるかの判定は、乗り換えの回数を限っていません。`);
  if (burdenOn() && state.t === null) parts.push("「最短」は、どの曜日を選んでも水曜に、朝 8 時より後に家を出て午前の内科の受付に間に合う便での片道の時間（地区ごとの表示と同じ数え方）。水曜の午前に内科の受付が無い病院と、間に合う便が無い病院には出していません。");
  if (rows.some((q) => q.kind === "受付なし")) parts.push(`「受付の情報なし」は、医療情報ネットにその曜日${state.dept ? "・科" : ""}の外来受付の報告が無い病院です（その科が無いのか、報告が無いだけかは分かりません）。`);
  const was = $("list-note").querySelector("details")?.open;   // 描き直しても、開いていたら開いたまま
  $("list-note").innerHTML = `<details${was ? " open" : ""}><summary>並び方と言葉の説明</summary><p>${parts.join("<br>")}</p></details>`;
  $("list-note").hidden = !parts.length;
}

// つまみの段（一覧の画面）：時刻の目盛りと、その時刻に出て往復できる院の数。y＝段の上の端から家の線まで
const AXIS_Y = 36;
const axisX = () => (PC.matches ? timeX({ width: 728, left: 24, right: 64, span: state.ends }) : timeX({ width: innerWidth, left: 48, right: 22, span: state.ends }));
function fillAxis(n, t = state.t) {
  if (!state.rounds) { $("axis").innerHTML = ""; return; }
  const phone = !PC.matches, X = axisX(), y = phone ? AXIS_Y : 0, from = place(nearHome()), green = { color: "#0B7A4B" };
  const top = HOURS.find((q) => t !== null && q === Math.floor(t / 3600)), odd = (top ?? 0) % 2;
  let s = hourLabels(X, y + (phone ? 28 : 34), phone ? 14 : 15, 2);
  HOURS.forEach((q, k) => {
    if (phone && q % 2 !== odd) return;
    const v = state.rounds[k];
    s += words(X(q * 3600), y + (phone ? 50 : 60), v, q === top ? 20 : 16, { anchor: "middle", ...(v ? green : { color: "#4A5666", weight: 400 }) });
  });
  if (!phone) {
    for (let q = X.t0; q <= X.t1; q++) s = `<path d="M${X(q * 3600)} -16V0" stroke="#D5DBE3"/>${s}`;
    s += words(X.b, 60, "その時刻に出て往復できる院の数", 14, { ...green, anchor: "end" });
    if (t !== null) s += `<path d="M${X(t)} -16V0" stroke="#121C2B" stroke-width="2"/>` + words(X.a - 8, -14, `<tspan font-size="34">${fmt(t)}</tspan><tspan dx="7">に${from}を出る</tspan>`, 16, { anchor: "end", halo: 6 });
  } else {
    // 数の説明は、いちばん右の数の右に 2 行で入らなければ、下の行へ
    const right = innerWidth - 12;
    s += right - 8 * 14 > X((16 - odd) * 3600) + 12 ? ["その時刻に出て", "往復できる院の数"].map((q, k) => words(right, y + 46 + k * 17, q, 14, { ...green, anchor: "end" })).join("") : words(X(8 * 3600) - 9, y + 70, "その時刻に出て往復できる院の数", 14, green);
    s += t === null ? words(X.a, y - 11, "家を出る時刻を決める", 15, { halo: 5 })
      : words(clamp(X(t) - 34, X.a, X.b - (state.nearFrom ? 236 : 170)), y - 16, `<tspan font-size="26">${fmt(t)}</tspan><tspan dx="7">に${from}を出る</tspan>`, 15, { halo: 5 });
  }
  $("axis").innerHTML = `<svg width="${phone ? innerWidth : 728}" height="${phone ? 110 : 100}" role="img" aria-label="${HOURS.map((q, k) => `${q}:00 に${from}を出ると ${state.rounds[k]} 院`).join("、")}">${s}</svg>`;
  $("list").style.setProperty("--hours", X.t1 - X.t0);
  if (t !== null) $("list").style.setProperty("--at", (X(t) - X.a) / (X.b - X.a));
}

// ---------- 家を出る時刻のつまみ ----------
// 値は分。軸の左の端より前（--lm 分）は全部「決めない」。動かしている間は図と数だけ、離したら全部を描き直す
function fillLeave() {
  const el = $("leave"), [from, to] = state.ends, lm = PC.matches ? 35 : 5 * Math.ceil(18 * 192 / (innerWidth - 70));
  el.hidden = !state.tables || noHomeStop() || (screenNow() === "open" && !state.chart);
  el.min = from * 60 - lm;
  el.max = to * 60;
  el.value = state.t === null ? el.min : state.t / 60;
  el.style.setProperty("--lm", lm);
  el.style.setProperty("--span", (to - from) * 60);
  el.setAttribute("aria-valuetext", timeText(state.t, roundOf(countKinds()), nearHome()));
}
const leaveAt = () => { const v = Number($("leave").value); return v < state.ends[0] * 60 ? null : v * 60; };
$("leave").addEventListener("input", () => {
  const t = leaveAt(), { base, comp, tables, day, dept } = state;
  const n = t === null ? base.hospitals.filter((h, i) => ROUND.includes(judge(h, i, null).kind)).length : roundOf(kindsByTime(base, comp, tables, day, dept, [t])[0]);
  document.body.toggleAttribute("data-t", t !== null);
  $("time").value = t === null ? "" : hhmm(t);
  $("leave").setAttribute("aria-valuetext", timeText(t, n, nearHome()));
  if (screenNow() === "open") { drawChart(rowAtTime(rowOf(state.sel), t), state.model?.m); redraw(); return; }
  $("list-h").innerHTML = paint(numbers(n, t, nearHome()).head);
  fillAxis(n, t);
});
$("leave").addEventListener("change", () => setTime(leaveAt()));
// 「決めない」は軸の始まりより 1 目盛りより広く左にあるので、矢印キーでは 1 回で軸の始まりへ移す
$("leave").addEventListener("keydown", (e) => {
  if (state.t !== null || !["ArrowRight", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  setTime(state.ends[0] * 3600);
});
function setTime(t) {
  state.t = t;
  $("time").value = t === null ? "" : hhmm(t);
  whenChanged();
}

// ---------- 病院を開いた画面 ----------
// 「1本前」「1本後」で替えた便（state.step の go・back）を差し替えた答え。f＝替えた行きが、どの受付に間に合うか
function stepped(o) {
  const { go, back } = state.step ?? {}, f = go && tripFit(o, go);
  return { f, now: { ...o, win: f?.win ?? o.win, row: { ...o.row, main: go ?? o.row.main, last: back ?? o.row.last } } };
}
const later = ({ row, win, stay }) => row.back.filter(([l]) => l >= Math.max(row.main[1], win[0]) + stay);   // いたあとに乗れる帰り
// 替わる先の [1本前, 1本後]（無ければ undefined）。行きは決めた時刻より前へ、帰りはいたあとの便より前へは替えない
function stepsOf(way, now) {
  const trips = way === "go" ? now.row.go.filter(([l]) => state.t === null || l >= state.t) : later(now), k = trips.indexOf(way === "go" ? now.row.main : now.row.last);
  return [trips[k - 1], trips[k + 1]];
}
function takeStep(way, k) {
  const { o } = rowOf(state.sel), own = way === "go" ? o.row.main : o.row.last, trip = stepsOf(way, stepped(o).now)[k];
  state.step = { ...state.step, [way]: trip === own ? undefined : trip };
  const { f, now } = stepped(o);
  if (state.step.back && !(f?.returns !== 0 && later(now).includes(state.step.back))) state.step.back = undefined;
  show();
  if (!state.moved) fitMap();
  document.querySelector(`[data-step="${way},${k}"]`)?.focus({ preventScroll: true });
}

// 途中の停留所の高さと道のり（day_model.js）。開いた 1 院だけ。前に速く済んだ市ではその場で、初めてか重い市では、直線の図を先に出してから計算する
const modelKey = () => [state.sel, state.home.lat, state.home.lon, state.day, state.dept, state.t, state.step?.go?.[0], state.step?.back?.[0]].join();
let modelMs = Infinity;
function setModel(o) {
  const start = performance.now();
  state.model = { key: modelKey(), id: state.sel, ...modelOf(rowOf(state.sel).h, stepped(o).now, state.comp, state.step) };
  modelMs = performance.now() - start;
}
// 1 院の図の中身 m と、地図の経路 ways
function modelOf(h, now, comp, step = null) {
  const { base, tt, shapes } = state, S = tt.stops, at = (i) => [S[i][1], S[i][2]];
  const cut = (l) => (shapes ? cutLeg(shapes, S, l[0], l[1], l[4], "tt") : null);
  const m = dayModel(tt, base, h, comp.stops, { ...now, win: now.win ?? [0, 0], shapeLen: (l) => cut(l)?.len ?? null });
  // 経路：乗る区間だけ。経路の形があればその形、使えない区間は直線、形のデータを入れていない市は停留所の順に結ぶ
  const rides = ({ legs }) => legs.filter((l) => l.length === 5).map((l) => ({ from: S[l[0]][0], to: S[l[1]][0], pts: KUMA ? rideStops(tt, l).map(at) : [at(l[0]), ...(cut(l)?.pts ?? []), at(l[1])] }));
  const ways = [];
  if (m.last && (m.returns || (m.fits && !step))) ways.push({ dir: m.returns ? "back" : "miss", rides: rides(m.last) });
  if (m.main) ways.push({ dir: m.returns || m.fits ? "go" : "miss", rides: rides(m.main) });
  return { m, ways };
}
async function addModel(o) {
  const key = modelKey();
  await painted();
  if (!KUMA) state.shapes ??= await loadShapes();
  if (screenNow() !== "open" || key !== modelKey() || state.model?.key === key) return;
  setModel(o);
  show();
  if (!state.moved) fitMap();
}

function fillOpen() {
  const q = rowOf(state.sel), { h, o, kind } = q, trips = state.tables && (o.row?.main || o.row?.last);
  if (trips && state.model?.key !== modelKey()) { if (modelMs < 100) setModel(o); else addModel(o); }
  const m = trips && state.model?.key === modelKey() ? state.model.m : null, { f, now } = trips ? stepped(o) : {}, c = wordsOf(q, f && { f, trip: now.row.main });
  $("open-h").innerHTML = foldName(q.name);
  $("open-h").title = h.name;
  $("open-h").className = "";
  $("open-h").classList.toggle("long", $("open-h").offsetHeight > 60);   // 1 行に入らない名前
  $("open-v").className = `verdict${["滞在が短ければ", ...ROUND].includes(kind) ? " ok" : ""}`;
  $("open-v").innerHTML = `${icon(kind)}<span>${esc(word(kind, "open")).replace(/できる$/, '<span class="long-w">できる</span>')}</span>`;

  // 行きと帰り。片道だけの院は、間に合わない最後の便を帰りの欄に出す
  const step = trips && ["滞在が短ければ", "片道だけ", ...ROUND].includes(kind), back = o ? backWords(o, m, c) : [], past = pastNote(o, c);
  $("rides").innerHTML = (m?.main ? rideHtml("go", m.main, `${fmt(m.main.arrive)} 病院に着く`, [...(past ? [{ text: past }] : []), ...deptWords(m, c), ...goWords(o, m, c), ...soonerWords(c)], step && stepsOf("go", now), m.fits) : "") +
    (m?.returns ? rideHtml("back", m.last, `${fmt(m.last.arrive)} ${place(c)}に着く`, [...realHome(m.last.arrive, c), ...back], stepsOf("back", now), true)
      : m?.last && kind === "片道だけ" && !f ? rideHtml("back", m.last, "病院を出る最後の便", [], false, false) : "");
  const notes = o ? stateWords(o, m, c).filter((x) => !back.some((y) => y.text === x)) : [];
  if (!state.comp) notes.push("家が決まると、この病院へ行き帰りするバスを調べます。");
  $("open-note").innerHTML = cautionTag(h) + (PART && state.comp ? `<p>${esc(CITY_NAME)}は時刻表データが一部だけです。<br class="pc">ここで「無い」「見つからない」と出る便も、データに無いバスで行けることがあります。</p>` : "") + notes.map((x) => `<p>${esc(x)}</p>`).join("") + (state.comp ? "" : `<button type="button" class="btn main" data-tofind>家の場所を探す</button>`);
  drawChart(q, m, f && { f, trip: now.row.main });
  fillOthers();
}
const KEYS = { go: ["#1660C4", 3.4], back: ["#C2410C", 1.6], miss: ["#7A879B", 3.4] };   // 説明の頭に置く、図の線の見本
const keyHtml = ({ color, text }) => (color ? `<p class="key"><svg viewBox="1 -4 16 20" aria-hidden="true"><path d="M2 10L15 2" stroke="${KEYS[color][0]}" stroke-width="${KEYS[color][1]}" stroke-linecap="round"/></svg><span>${phrase(text)}</span></p>` : `<p class="key sub"><span>${phrase(text)}</span></p>`);
// 乗り方の欄。steps＝1本前・1本後の替わる先（釦を出さないときは偽）、on＝間に合う便か（使えない便の時刻には色を付けない）
function rideHtml(way, line, head, notes, steps, on) {
  const name = way === "go" ? "行き" : "帰り";
  return `<section class="ride ${on ? way : ""}"><div class="ride-h"><h3${head.length > 12 ? ' class="long"' : ""}>${name}<span>${head}</span></h3>` +
    (steps ? `<div class="steps">${["1本前", "1本後"].map((x, k) => `<button type="button" data-step="${way},${k}" aria-label="${stepLabel(name, x)}"${steps[k] ? "" : " disabled"}>${x}</button>`).join("")}</div>` : "") +
    `</div><ul class="legs">${[...rideRows(state.tt, line), offRow(state.tt, line)].map((r) => `<li${r.ride ? ` class="on"` : ""}><time>${r.time}</time><span>${r.ride ? `<b>${esc(r.stop)}</b>` : `<span>${esc(r.stop)}</span>`}<span>${esc(r.text)}</span></span></li>`).join("")}</ul>${notes.map(keyHtml).join("")}</section>`;
}

// 1 日の図。m が無ければ段の無い直線で描く。歩いて行ける院と、家の近くに停留所が無い家では出さない
function drawChart(q, m, step) {
  const box = $("day-chart"), pc = PC.matches, c = wordsOf(q, step), o = q.o;
  if (!o || noHomeStop() || ["歩いて行ける", "位置の情報なし"].includes(q.kind)) { box.innerHTML = ""; state.chart = null; return; }
  const now = step || (state.step?.back && o === rowOf(state.sel).o) ? stepped(o).now : o, w = brief(now);
  const opt = { ...(pc ? { width: 728, left: 24, right: 64 } : { width: innerWidth, left: 48, right: 22, phone: true }), span: state.ends, start: leaveWords(o, w, c), goal: place(c), label: esc(chartLabel(o, w, c)) };
  const at = (height) => dayChart(m, now, { ...opt, height });
  let ch = at(pc ? 200 : 110);
  if (pc) {
    // 図の高さは、右の欄の残りに合わせて 130〜200px。家の線から下は 80px
    app.style.setProperty("--up", `${ch.yHosp - 34}px`);
    // 上の段が高くて、下の段に 80px 残らないときは、固定をやめてページ全体を動かす
    document.body.classList.remove("flow");
    document.body.classList.toggle("flow", box.getBoundingClientRect().bottom > innerHeight - 79);
    const height = clamp(box.clientHeight - ch.yHosp - 80, 130, 200);
    if (height < 200) ch = at(height);
  }
  box.innerHTML = ch.svg;
  state.chart = ch;
}

// 「ほかの院」：乗り換えの少ない順、近い順。スマホは 6 院までで、残りは一覧へ戻って見る
function fillOthers() {
  const { rows, t, comp } = state, phone = !PC.matches, x = numbers(roundOf(countKinds()), t, nearHome());
  const rest = rows.filter((q) => q.h.id !== state.sel).sort((p, q) => ORDER.indexOf(p.kind) - ORDER.indexOf(q.kind) || p.dist - q.dist || p.name.localeCompare(q.name, "ja"));
  $("list-h").innerHTML = `ほかの ${rest.length} 院${comp ? `<small>乗り換えの少ない順${rest.length < 100 ? "<span>、近い順</span>" : ""}</small>` : ""}`;
  $("list-lead").innerHTML = !comp ? "" : phone ? `乗り換えの少ない順、近い順。<br>${paint(x.phone).replace(/^近い順。/, "")}` : t === null ? `${paint(x.lead)}${x.note.length ? "。薄い帯は別の受付" : ""}` : paint(x.note.length ? x.note : x.lead);
  $("list").innerHTML = `<ul class="rows">${rest.slice(0, phone ? 6 : Infinity).map(rowHtml).join("")}</ul>`;
  $("back-big").textContent = `${rows.length} 院の一覧に戻る`;
  $("list").style.setProperty("--hours", state.ends[1] - state.ends[0]);
  fillMinis(phone ? { width: innerWidth, height: 26, phone } : { width: 680, height: 29 });
}

// ---------- 片道 最短（地区ごとの表示と同じ数え方、11/22 夜） ----------
// 判定だけでは道のりの長さが分からず、地区ごとの表示（area.json）の「30 分以内に着ける病院の数」とも食い違って見えたので、
// 内科のときは同じ式（site/burden.js、scripts/area_tables.py）で家の位置の片道の最短所要を一覧に添える。表は初めて要るときに読む
function updateBurden() {
  if (KUMA || !state.comp || state.dept !== "内科") return;   // 片道 最短の表（burden.json）は高知市だけ
  if (!state.burden) {
    state.burdenP ??= fetch("data/burden.json").then((r) => r.json()).then((j) => { state.burden = prepBurden(j); show(); })
      .catch((err) => console.warn("片道 最短の表", err));
    return;
  }
  const key = `${state.home.lat},${state.home.lon}`;
  if (key === state.btKey) return;
  const t = burdenTimes(state.burden, state.base, state.home.lat, state.home.lon, state.comp.stops);
  state.bt = new Map(state.burden.hospitals.map(([id], k) => [id, t[k]]));
  state.btKey = key;
}
const burdenOn = () => !!state.comp && state.dept === "内科" && !!state.burden && state.btKey === `${state.home.lat},${state.home.lon}`;
// 一覧に添える、片道の最短の秒（出さない病院は null。その理由は一覧の下の listNote に書く）
const shortest = (h) => (burdenOn() && state.bt.get(h.id)) || null;

// 病院の情報（国・県などの公表、11/20）：注意・区分・紹介状なしの特別の料金・救急車の受け入れ件数・外来の特記事項・医療情報ネットへのリンク。
// 区分は指定・認定の有無だけ（評判ではない）。出どころと時点は「出典」にまとめて書く
function publicInfoHtml(h) {
  const x = state.info?.h?.[h.id];
  if (!x) return "";
  const parts = [];
  if (x.caution) parts.push(`<p class="caution">${esc(x.caution)}</p>`);
  if (x.tags.length) parts.push(`<ul class="chips" aria-label="指定と認定">${x.tags.map(([t]) => `<li>${esc(t)}</li>`).join("")}</ul>`);
  if (x.fee) parts.push(`<p><b>紹介状なしで受診すると特別の料金</b>：初診 ${x.fee[0]?.toLocaleString("ja-JP") ?? "—"} 円・再診 ${x.fee[1]?.toLocaleString("ja-JP") ?? "—"} 円（保険の自己負担とは別。かかりつけ医の紹介状があればかからない）</p>`);
  if (x.ambulance !== null) {
    const w = Math.max(1, Math.round((x.ambulance / state.info.ambulance_max) * 100));
    parts.push(`<div class="amb"><span>救急車の受け入れ（2024 年度）：<b>${x.ambulance.toLocaleString("ja-JP")} 件</b></span>` +
      `<span class="amb-bar" aria-hidden="true"><span style="inline-size:${w}%"></span></span>` +
      `<span class="small">帯の長さは、この地図の病院でいちばん多い ${state.info.ambulance_max.toLocaleString("ja-JP")} 件に対する割合</span></div>`);
  }
  if (x.note) parts.push(`<p class="small">外来の特記事項（医療情報ネット）：${esc(x.note)}</p>`);
  if (x.navii) parts.push(`<p class="small"><a href="${esc(x.navii)}" target="_blank" rel="noopener">医療情報ネット（厚生労働省）でこの病院を見る</a>${x.navii_updated ? `（病院の報告の最終更新 ${esc(x.navii_updated)}）` : ""}</p>`);
  return `<section class="pinfo" aria-label="病院の情報（国・県などの公表）"><h3>病院の情報（国・県などの公表）</h3>${parts.join("")}</section>`;
}

// Google マップへのリンク（Maps URLs、API キーは要らない）。行き方・帰り方は緯度経度で結び、口コミは病院名と住所で探す
function gmapsHtml(h) {
  const ll = (p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  const dir = (o, d) => `https://www.google.com/maps/dir/?api=1&origin=${ll(o)}&destination=${ll(d)}&travelmode=transit`;
  const a = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const links = [];
  if (state.home && !noPos(h)) links.push(a(dir(state.home, h), "家から病院への行き方"), a(dir(h, state.home), "帰り方"));
  links.push(a(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${h.name},${h.address}`)}`, "口コミ・写真"));
  return `<p class="small gmaps">Google マップで見る：${links.join("・")}<br>` +
    `（Google のページが開きます。${state.home && !noPos(h) ? "行き方・帰り方は家の位置も Google に渡し、今の時刻の便で出ます。" : ""}口コミは Google のものです）</p>`;
}

function rideName(t, src) {
  const [op, line, head] = (src === "tt" ? state.tt.trips : state.base.trips)[t];
  return `${op} ${line}${head ? `（${head.replace(/（.*$/, "")}行き）` : ""}`;
}

// 道のりの最初に乗る所から最後に降りる所まで。端の歩き（降りてから別の乗り場や近くの停留所へ歩いてから病院・家へ、
// その逆）は出さず、降りた停留所からまっすぐ歩くことにする（11/21。歩く分は直線で測るので、端の歩きを足したものより短いか同じ）
function rideSpan(legs) {
  const f = legs.findIndex((l) => l.length === 5);
  if (f < 0) return legs;
  let e = legs.length - 1;
  while (legs[e].length !== 5) e--;
  return legs.slice(f, e + 1);
}
// 停留所と病院の間を歩く秒。病院から 500m 以内の停留所は表（h.near）の値、それより遠い停留所は緯度経度から測る
function hospWalk(h, stopIdx) {
  const x = h.near.find(([i]) => i === stopIdx);
  if (x) return x[1];
  const [, lat, lon] = state.tt.stops[stopIdx];
  return walkSec(distM(h.lat, h.lon, lat, lon), state.base.assumptions);
}
// 行きの案の、病院に着く時刻（今の時刻から調べた案は計算した値、そうでない案は最後に降りる時刻＋病院まで歩く分）
function goArrive(h, o) {
  if (o.arrive !== undefined) return o.arrive;
  const legs = rideSpan(o.legs), l = legs[legs.length - 1];
  return l[3] + hospWalk(h, l[1]);
}

// 乗り方の手順 1 つ分（家・病院を出る時刻と、番号つきの手順）
function optionHtml(dir, o, h) {
  const S = state.tt.stops, legs = rideSpan(o.legs), n = legs.filter((l) => l.length === 5).length;   // 先頭は base.json の stops と同じ並び（h/<ID>.json の道のりもそのまま引ける）
  const at = (i) => `「${esc(S[i][0])}」`, first = legs[0][0], last = legs.at(-1)[1], items = [];
  items.push(dir === "go" ? `家から${at(first)}まで歩いて約 ${minutes(first === o.stop ? o.walk : homeWalk(first))} 分` : `病院から${at(first)}まで歩いて約 ${minutes(hospWalk(h, first))} 分`);
  let now = null;   // 前の便を降りて、次の乗り場に着いた時刻
  for (const l of legs) {
    if (l.length === 5) {
      const wait = now === null ? 0 : l[2] - now;
      if (wait >= 20 * 60) items.push(`${at(l[0])}で約 ${wait >= 3600 ? hours(wait) : `${minutes(wait)} 分`}待ちます`);
      items.push(`${at(l[0])}${fmt(l[2])} 発 → ${at(l[1])}${fmt(l[3])} 着<br>${esc(rideName(l[4], o.src))}`);
      now = l[3];
    } else {
      if (now !== null) now += l[2];
      items.push(S[l[0]][0] === S[l[1]][0] ? `${at(l[0])}の別の乗り場へ歩いて約 ${minutes(l[2])} 分` : `${at(l[0])}から${at(l[1])}へ歩いて約 ${minutes(l[2])} 分`);
    }
  }
  items.push(dir === "go" ? `${at(last)}から病院まで歩いて約 ${minutes(hospWalk(h, last))} 分` : `${at(last)}から家まで歩いて約 ${minutes(homeWalk(last))} 分`);
  return `<div class="opt"><p class="head">${n === 1 ? "乗り換えなし" : `乗り換え ${n - 1} 回`}：` +
    (dir === "go" ? `家を ${fmt(o.t)} に出る・病院に ${fmt(goArrive(h, o))} 着` : `病院を ${fmt(o.t)} に出る${o.home !== undefined ? `・家に ${fmt(o.home)} 着` : ""}`) +
    `</p><ol>${items.map((x) => `<li>${x}</li>`).join("")}</ol></div>`;
}

function homeWalk(stopIdx) {
  const s = state.comp.stops.find(([, i]) => i === stopIdx);
  if (s) return s[2];
  const [, lat, lon] = state.tt.stops[stopIdx];   // 家から 500m より遠い停留所（端の歩きを除いたとき）は緯度経度から測る
  return walkSec(distM(state.home.lat, state.home.lon, lat, lon), state.base.assumptions);
}

// ---------- 病院の情報 ----------
// 届け出の名・受付の全部の枠・公表情報・Google マップと、乗り方の手順（通院の例と、乗る回数ごとの便）
async function openInfo() {
  const q = rowOf(state.sel), { h, j } = q, dlg = $("hinfo"), wins = j.windows.length ? j.windows : windowsFor(h, state.day, state.dept).map((w) => ({ w }));
  $("hinfo-h").textContent = h.name;
  $("hinfo-body").innerHTML = `<p>${esc(h.address)}${h.url ? `<br>${extLink(h.url, "病院の案内ページ")}` : ""}</p>` +
    `<h3>受付の時間（${state.date ? mdw(state.date) : `${state.day}曜日`}${state.dept ? `・${esc(state.dept)}` : ""}）</h3>` +
    (wins.length ? `<ul class="wins">${wins.map(({ w, v }) => `<li>${v ? icon(v) : ""}<span>${w[0]}〜${w[1]}　${v ? esc(word(v, "full")) : ""}` +
      `${state.dept ? "" : `<span class="small">（${esc(w[2].slice(0, 4).join("・"))}${w[2].length > 4 ? ` ほか ${w[2].length - 4} 科` : ""}）</span>`}</span></li>`).join("")}</ul>` : `<p>受付の情報なし</p>`) +
    publicInfoHtml(h) + gmapsHtml(h) + `<div id="ways"></div>`;
  dlg.showModal();
  dlg.scrollTop = 0;
  if (!j.best || j.best.v === "行けない" || noHomeStop()) return;
  $("ways").innerHTML = "<p>道のりを計算しています…</p>";
  const det = KUMA ? null : await fetch(`data/h/${h.id}.json`).then((r) => r.json()).catch((err) => { console.warn("道のりの表", err); return { go: {}, back: {} }; });
  await painted();
  if (dlg.open && rowOf(state.sel) === q) $("ways").innerHTML = waysHtml(q, det);
}

// 乗り方の手順。det＝高知市だけにある、乗る回数ごとの便の表（data/h）
function waysHtml({ h, i, j }, det) {
  const { base, tt: T, comp, t } = state, a = base.assumptions, hs = comp.stops, r = rOf(i), { v, w } = j.best, start = hm(w[0]);
  const one = v === "乗り換えなしで往復", stay = v === "滞在が短ければ" ? a.stay_short_s : a.stay_long_s;   // 乗り換えなしで往復なら、例も乗り換えなしの便
  const wait = (sec, text) => (sec >= 20 * 60 ? `<p class="small">${text}、病院で約 ${sec >= 3600 ? hours(sec) : `${minutes(sec)} 分`}待ちます。</p>` : "");
  const fold = (title, html) => `<details class="more-opts"><summary>${title}</summary>${html}</details>`;
  const go = (o) => optionHtml("go", { ...o, t: o.leave, src: "tt" }, h);
  let html = "";
  // 家を出る時刻を決めたとき：その時刻に出て最も早く着く便と、乗り換えなしで最も早く着く便。家を出る時刻は、その便に間に合う最も遅い時刻
  if (t !== null && r.a !== null) {
    const o = latestLeave(T, h, hs, t, r.a, T.slack), o1 = r.a1 === null ? null : latestLeave(T, h, hs, t, r.a1, NO_TRANSFER);
    const same = o && o1 && o.rides === 1 && o.leave === o1.leave && o.arrive === o1.arrive;
    html += fold(`行き（${fmt(t)} より後の最初の便）`, (one ? [o1, same ? null : o] : [o, same ? null : o1]).filter(Boolean).map(go).join("") + wait(start - (one ? r.a1 : r.a), `受付の始まり（${w[0]}）まで`));
  }
  // 高知市の表の案は「出るのが最も遅い」道のりなので、同じ時刻に出たまま早く着く乗り継ぎに替えて示す（now.js の soonerGo・soonerBack）
  const goOpts = det && t === null ? bestByRides(det.go[w[1]] || {}, hs, a.max_rides, true).map((o) => soonerGo(T, h, o, T.slack) || o) : [];
  // 通院の例（now.js の exampleVisit）：行きは受付の始まりまでに着く便、帰りは判定と同じ時間いたあとに家に最も早く着く便。
  // 行きは、受付の終わりまでに着ける最も少ない乗る回数までの便に限る。表の無い市は、同じ回数を時刻表から出す（fewestRides）
  const kMin = det ? goOpts[0]?.rides ?? null : t === null ? fewestRides(T, h, hs, hm(w[1]), T.slack, a.max_rides) : null;
  const ex = exampleVisit(T, a, h, hs, v, w, one ? r.a1 : r.a, t, one, kMin);
  if (ex?.back && (t !== null || ex.go)) {
    const X = `${stay / 3600} 時間いたあと（${fmt(ex.X)}）`, back = optionHtml("back", ex.back, h) + wait(ex.back.t - ex.X, `${X}から帰りの便まで`);
    if (t !== null) html += fold(`帰り（病院に ${stay / 3600} 時間いたあと）`, back);
    else {
      const arr = ex.go.arrive, how = ex.late ? `受付の始まり ${w[0]} の後に着く便で行き` : arr <= start ? `受付の始まり ${w[0]} までに着き` : ex.k !== null && !one ? "乗る回数の少ない便でいちばん早く着き" : "いちばん早く着く便で行き";
      html += fold(`通院の例（${how}、${stay / 3600} 時間いて帰る）`, (ex.late ? `<p class="small">受付の始まりまでに着く便だと、病院で 1 時間以上待つため、その後の便にしています。</p>` : "") +
        go(ex.go) + wait(start - arr, `受付の始まり（${w[0]}）まで`) + back +
        (state.nearFrom ? `<p class="small">家は「${esc(state.nearFrom.name)}」の近くに仮に置いています。本当の家からは約 ${state.nearFrom.walk} 分歩くので、本当の家を出るのは ${fmt(ex.go.leave - state.nearFrom.walk * 60)} ごろです。</p>` : ""));
    }
  } else if (KUMA && t === null && ex?.go) html += fold(`行き（${ex.go.arrive <= start ? `受付の始まり ${w[0]} までに着く便` : "いちばん早く着く便"}）`, go(ex.go) + wait(start - ex.go.arrive, `受付の始まり（${w[0]}）まで`));
  // 受付の締めに間に合う最も遅い便と、帰りの最終（乗る回数ごと。表の無い市は、帰りの最終の 1 本だけ）
  if (goOpts.length) {
    const all = r.go[w[1]];
    html += fold(`行き（受付 〜${w[1]} に間に合う最も遅い便）`, goOpts.map((o) => optionHtml("go", o, h)).join("") +
      (all > goOpts.at(-1).t ? `<p class="small">乗り換えを ${a.max_rides} 回以上すれば、家を ${fmt(all)} まで遅らせられます。</p>` : ""));
  }
  const backs = det ? bestByRides(det.back || {}, hs, a.max_rides, false).map((o) => soonerBack(T, h, hs, o, T.slack, a.end_of_day_s) || o) : [r.d === null ? null : earliestReturn(T, h, hs, r.d, T.slack, a.end_of_day_s)].filter(Boolean);
  html += fold("帰り（病院を出る最後の便）", backs.length ? backs.map((o) => optionHtml("back", o, h)).join("") +
    (det && r.d > backs.at(-1).t ? `<p class="small">乗り換えを ${a.max_rides} 回以上すれば、${fmt(r.d)} まで病院にいられます。</p>` : "") : `<p>その日のうちに家の近くへ帰るバスがありません${det ? `（乗り換え ${a.max_rides - 1} 回まで）` : ""}。</p>`);
  const checked = ttChecked();
  return `<h3>乗り方の手順</h3>${html}<p class="small">` + (!KUMA ? "" : checked ? `時刻は時刻表データからの自動計算です（事業者の Web の時刻表と ${checked[0]} 区間を照らし、照らせた区間はすべて同じでした）。` : "時刻は時刻表データからの自動計算で、事業者の時刻表との照合はしていません。") +
    `出かける前に、時刻表と病院の受付時間（初診は受付の終わりが早いことがあります）を確かめてください。</p>` + fold("時刻と地図の線について", `<p class="small">` + (KUMA
      ? `時刻は ${ymd(base.day)}（${esc(base.weekday_of_day)}）の時刻表データで計算しています（${esc(base.weekday_rule.text)}）。地図の線（青が行き、朱が帰り）は、乗る区間を便が停まる停留所の順に直線で結んだものです（${esc(CITY_NAME)}は経路の形のデータを入れていません）。`
      : `時刻は平日の時刻表データで計算しています（月〜金は同じ便。データの代表の日は ${ymd(base.day)}（${esc(base.weekday_of_day)}）で、同じ便が走る日だけ日付を選べます）。地図の線（青が行き、朱が帰り）は、乗る区間をバスや電車の通る道（時刻表データの経路の形）で描いています。経路の形が使えない区間は乗る所と降りる所を直線で結びます。`) + "歩く所には線を引いていません。</p>");
}
const hours = (s) => `${Math.floor(s / 3600)} 時間${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} 分` : ""}`;

// ---------- 地区ごとの通いやすさ（11/22） ----------
// 250m の地域メッシュごとに、朝 8 時より後に家（メッシュの中心）を出て、水曜の内科の最初の受付（終わりが 12:00 より後なら 12:00）に
// 間に合い、片道 30 分（または 60 分）以内に着ける病院の数を塗る。作るのは scripts/area_tables.py。段の境と 30 分は色を塗る前に決めた
// （docs/地区の見方.md）。色は青の濃淡で、通える病院が少ない地区ほど濃い。1 院も無い地区（近くに停留所が無い地区を含む）だけ黒くし、
// いちばん上に描く。40 院以上は塗っていない所と見分けにくいので、外側に細い枠を付ける
const AREA_CLASSES = [["1 院も無い", 0, 0, "#121C2B", 1], ["1〜9 院", 1, 9, "#27416E", 0.72], ["10〜19 院", 10, 19, "#4F6A97", 0.72], ["20〜29 院", 20, 29, "#7790B7", 0.72], ["30〜39 院", 30, 39, "#9CB0CE", 0.72], ["40 院以上", 40, Infinity, "#CCD7E7", 1]];
const AREA_EDGE = "#4F6380", AREA_COL = { 30: 5, 45: 6, 60: 7 };   // area.json の cells の列：[番号, 緯度, 経度, 住所の点, 停留所なし, c30, c45, c60, 人口, 65 歳以上, 75 歳以上]
const D_LAT = 1 / 960, D_LON = 1 / 640;   // 4 分の 1 地域メッシュ：緯度 7.5 秒・経度 11.25 秒の半分
const area = { data: null, L: 30, at: null, cell: null };   // at・cell＝押した場所と地区
const areaPop = map.getContainer().appendChild(document.createElement("section"));   // 押した地区の数を書く枠
areaPop.className = "area-pop";
areaPop.hidden = true;
areaPop.setAttribute("aria-label", "押した地区");
L.DomEvent.disableClickPropagation(areaPop);
const about = (x) => (Math.round(x / 100) * 100).toLocaleString("ja-JP");
const pct = (x) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;

function setupArea() {
  document.querySelectorAll('input[name="view"]').forEach((r) => r.addEventListener("change", (e) => setView(e.target.value)));
  document.querySelectorAll('input[name="areaL"]').forEach((r) => r.addEventListener("change", (e) => { area.L = Number(e.target.value); drawUnder(); fillArea(); fillAreaPop(); redraw(); }));
  $("area-csv").addEventListener("click", saveAreaCsv);
  areaPop.addEventListener("click", (e) => {
    if (!e.target.closest("button")) return;
    markView("hosp");
    if (!setHome(area.cell[1], area.cell[2])) show(true);
  });
}

function markView(v) {
  state.view = v;
  document.querySelector(`input[name="view"][value="${v}"]`).checked = true;
  map.closePopup();
  state.edge.setStyle({ opacity: v === "area" ? 1 : 0.6 });
}
async function setView(v) {
  markView(v);
  show(true);
  if (v !== "area") return;
  if (!area.data) {
    $("area-lead").textContent = "地区のデータを読み込んでいます…";
    try {
      area.data = await fetch("data/area.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
    } catch (err) {
      console.warn("area.json", err);
      $("area-lead").textContent = "地区のデータを読み込めませんでした。";
      return;
    }
  }
  if (state.view !== "area") return;
  drawUnder();
  fillArea();
  redraw();
}

// 地区の塗り（下から）：1〜39 院、40 院以上、白い路線網、1 院も無い地区。同じ段の地区は 1 つの図形にし、横に続くマスはつなげる（マスの間に線が出ない）
function areaLayers(phone) {
  if (!area.data) return [];
  const col = AREA_COL[area.L], boxes = AREA_CLASSES.map(() => []), last = [];   // last＝段ごとの、いま伸ばしている四角
  for (const c of [...area.data.cells].sort((a, b) => a[1] - b[1] || a[2] - b[2])) {
    const k = AREA_CLASSES.findIndex(([, , hi]) => c[col] <= hi), q = last[k];
    if (q && q.lat === c[1] && c[2] - q.east < 0.0035) q.east = c[2];
    else boxes[k].push(last[k] = { lat: c[1], west: c[2], east: c[2] });
  }
  const fill = (k, style) => L.polygon(boxes[k].map(({ lat, west, east }) => [[[lat - D_LAT, west - D_LON], [lat + D_LAT, west - D_LON], [lat + D_LAT, east + D_LON], [lat - D_LAT, east + D_LON]]]),
    { renderer: underCanvas, interactive: false, smoothFactor: 0, stroke: false, fillColor: AREA_CLASSES[k][3], fillOpacity: AREA_CLASSES[k][4], ...style });
  return [...[1, 2, 3, 4].map((k) => fill(k)), fill(5, { stroke: true, fill: false, color: AREA_EDGE, weight: 2.2 }), fill(5), ...netLines("area", phone ? 0.7 : 1), fill(0)];
}

// 押した所の地区。縁から 6px 以内なら当たりにする（山あいの地区は 1 マスずつ離れていて、地図を引くと 10px ほどしかない）
function cellAt({ lat, lng }) {
  const w = 256 * 2 ** map.getZoom() / 360, h = w / Math.cos(lat * Math.PI / 180);
  let best = null, near = 6;
  for (const c of area.data?.cells ?? []) {
    const d = Math.hypot(Math.max(Math.abs(lng - c[2]) - D_LON, 0) * w, Math.max(Math.abs(lat - c[1]) - D_LAT, 0) * h);
    if (d < near) [best, near] = [c, d];
  }
  return best;
}
function pickArea(at) {
  const cell = cellAt(at), again = area.at && cell === area.cell;   // 同じ所をもう一度押したら閉じる
  Object.assign(area, { at: again ? null : at, cell: again ? null : cell });
  fillAreaPop();
  redraw();
}
function fillAreaPop() {
  const { at, cell, L: n } = area;
  areaPop.hidden = !at;
  if (!at) return;
  if (!cell) {
    areaPop.innerHTML = `<p class="small">${pointInRing(at.lng, at.lat, state.ring)
      ? "ここは人の住む地区（国勢調査で人口のある 250m 四方）ではないので、色を塗っていません。色の付いたマスを押すと、その地区の数が出ます。"
      : `${CITY_NAME}の外です。地区ごとの表示は${CITY_NAME}の中だけです。`}</p>`;
    return;
  }
  const [, , , , nostop, c30, , c60, pop, p65] = cell;
  areaPop.innerHTML = `<p><b>${nostop ? "500m 以内に停留所なし" : `片道 ${n} 分以内に ${cell[AREA_COL[n]]} 院`}</b><br>` +
    (nostop ? (c30 ? `歩いて行ける病院が ${c30} 院<br>` : "") : n < 60 ? `60 分以内なら ${c60} 院<br>` : "") +
    `人口 ${pop} 人<br>65 歳以上 約 ${p65} 人</p><button type="button">ここを家にする</button>`;
}

// 塗りの上に重ねる物：町の名と、押した地区から枠までの線。引いた地図では、市の形が分かる 8 つの町の名だけを出す
const AREA_TOWNS = ["はりまや町", "長浜", "一宮東町", "五台山", "介良", "重倉", "土佐山", "鏡今井"];
function areaOver(px, width, height) {
  const put = [];
  let line = "";
  if (area.at) {
    const { at: { lat, lng }, cell: c } = area, [x0, y0] = px(c ? [c[1] + D_LAT, c[2] - D_LON] : [lat, lng]), [x1, y1] = px(c ? [c[1] - D_LAT, c[2] + D_LON] : [lat, lng]);
    // 枠は左下に出す。押した所が枠に隠れるなら右上
    areaPop.classList.remove("alt");
    const on = map.getContainer().getBoundingClientRect(), box = () => { const r = areaPop.getBoundingClientRect(); return [r.left - on.left, r.top - on.top, r.right - on.left, r.bottom - on.top]; };
    let b = box();
    if (x0 < b[2] + 12 && y1 > b[1] - 12) { areaPop.classList.add("alt"); b = box(); }
    put.push(b);
    const x = clamp((x0 + x1) / 2, b[0] + 8, b[2] - 8), y = clamp((y0 + y1) / 2, b[1] + 8, b[3] - 8), d = `M${x} ${y}L${clamp(x, x0, x1)} ${clamp(y, y0, y1)}`;
    line = `<path d="${d}" stroke="#fff" stroke-width="5"/><path d="${d}" stroke="#121C2B" stroke-width="2"/>`;
    // 淡い色の地区でも見えるように、白い縁の外に黒を細く足す
    if (c) line += [["#121C2B", 4.6], ["#fff", 2.6]].map(([color, w]) => `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="none" stroke="${color}" stroke-width="${w}"/>`).join("");
  }
  const far = map.getZoom() < map.getBoundsZoom(state.edge.getBounds()) + 0.5;
  const towns = AREA_TOWNS.map((n) => state.towns.find((q) => q.name === n)).filter(Boolean).concat(far ? [] : state.towns);
  return towns.map(({ name, lat, lon }) => {
    const [x, y] = px([lat, lon]), w = 7 * name.length + 4, q = [x - w, y - 11, x + w, y + 9];
    if (q[0] < 0 || q[1] < 0 || q[2] > width || q[3] > height || put.some((b) => q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1])) return "";
    put.push(q);
    return words(x, y + 5, esc(name), 14, { anchor: "middle", halo: 5 });
  }).join("") + line;
}

// 段の表と文。棒は 65 歳以上の割合で、長さの目盛りは片道の時間ごとに、いちばん多い段が入る 5% 刻みにする
function fillArea() {
  if (!area.data) return;
  const cs = area.data.cells, { L: n } = area, col = AREA_COL[n];
  const sum = (f, w) => cs.reduce((t, c) => t + (f(c) ? c[w] : 0), 0);
  const P = sum(() => true, 8), P65 = sum(() => true, 9);
  const old = (f) => sum(f, 9) / P65, zero = (m) => old((c) => c[AREA_COL[m]] === 0), noBus = old((c) => c[col] === 0 && !c[4]);
  $("area-lead").innerHTML = `<b>黒い地区</b>からは、<span class="nw">朝 8 時より</span>後に家を出て<span class="nw">片道 ${n} 分以内に</span>着ける内科の病院が <span class="nw">1 院も</span>ありません。` +
    `<b><span class="nw">65 歳以上の</span> ${pct(zero(n))}<span class="nw">（約 ${about(zero(n) * P65)} 人）</span></b>がここに住んでいます。高知市の人口のある地区を、250m 四方で塗りました。`;
  for (const el of document.querySelectorAll("[data-zero]")) el.textContent = pct(zero(el.dataset.zero));
  $("area-more").textContent = `60 分まで延ばしても ${pct(zero(60))} が残ります。ほとんどが、近くに停留所の無い地区です。`;
  const rows = AREA_CLASSES.map(([name, lo, hi, color, alpha], k) => {
    const f = (c) => lo <= c[col] && c[col] <= hi;
    return { name, v: old(f), all: sum(f, 8) / P, css: `--c:${color}${Math.round(alpha * 255).toString(16)}${k === 5 ? `;--e:${AREA_EDGE}` : ""}`,
      note: k ? "" : `<small>500m 以内に停留所なし ${pct(old((c) => c[col] === 0 && c[4]))}、停留所はあるが ${n} 分以内の便なし ${noBus < 0.0005 ? `${(noBus * 100).toFixed(2)}%` : pct(noBus)}</small>` };
  });
  $("area-legend").style.setProperty("--m", Math.ceil(Math.max(...rows.map((r) => r.v)) * 20) * 5);
  $("area-legend").innerHTML = rows.map(({ name, v, all, css, note }) => `<li style="${css};--v:${v * 100}"><span class="sw" aria-hidden="true"></span><b>${name}</b><span class="val"><span class="visually-hidden">65 歳以上のうち </span><i aria-hidden="true"></i>${pct(v)}</span><span class="pop"><span class="visually-hidden">人口のうち </span>${pct(all)}</span>${note}</li>`).join("");
  $("area-note").innerHTML =
    `色が濃い地区ほど、通える病院が少ない地区です。黒い地区は、片道 ${n} 分以内に着ける内科の病院が 1 院も無い地区です。` +
    `家から 500m 以内にバス停・電停が無い地区は、65 歳以上で全部で ${pct(old((c) => c[4]))} です。そのうち歩いて行ける病院がある所は、黒い地区に入りません。片道 ${n} 分以内に着ける病院が 9 院以下まで広げると ${pct(old((c) => c[col] <= 9))} です。` +
    `数えたのは、片道 ${n} 分以内に着ける、水曜に内科の受付がある病院の数（${area.data.hospitals_total} 院中。歩いて行ける病院も数える）。` +
    `受付は内科の最初の枠で、終わりが 12:00 より後なら 12:00 まで。帰りのバスは数に入れていません（11/21 の計測では、停留所の周りの 450 か所・片道 45 分で「着いて 3 時間後に帰れる」を足しても足さなくても、家ごとの数の相関係数は 1.00 でした。今の決まりと 30 分では数え直していません）。` +
    `片道の時間は家から病院の入口までで、家を出る時刻をバスに合わせたときの値です（最初の停留所で待つ時間はほぼ入らず、乗り換えの待ちは入ります）。` +
    `地区は 250m 四方の地域メッシュで、人の住む（国勢調査で人口のある）地区だけを塗っています。地区の真ん中の位置で計算しているので、同じ地区でも、家の場所で数は変わります。` +
    `病院ごとの表示は「その日のうちに行って帰れるか」（片道の時間は問わない）なので、印の数はこの数と違います。` +
    `30 分は、外来患者の 7 割が片道 30 分未満だった厚生労働省の受療行動調査（平成 8 年）から置きました。` +
    // 11/22 夜に scripts/area_tables.py を base.json の home_m だけ 300 にして流した値（一度だけ流した。人口・65 歳以上で数える）
    `家から停留所までを直線で 500m でなく 300m までにすると、停留所が無い地区に住む人は 24.3%（65 歳以上 25.1%）になります。` +
    `人口：出典：政府統計の総合窓口（e-Stat）（https://www.e-stat.go.jp/）。「令和 2 年国勢調査 地域メッシュ統計」（総務省統計局）を加工して作成。` +
    `バス停・電停は時刻表データ（GTFS）に載っているものだけで、JR の駅と市の乗合タクシー（予約制）は入っていません。決まった路線と時刻で走るものは、時刻表データ（GTFS）ができれば同じ計算でこの地図に入れられます（区域の中で呼んで乗る形は、この地図が使う定時定路線の時刻表データでは表せません。GTFS の本体には 2024 年 3 月に、その形を表す GTFS-Flex が入りました）。`;
}

// 地区ごとの数を CSV で保存（11/22、見直し役 2 本が「判定の結果を公開して確かめられるように」）。画面の中で作り、外へは送らない
function saveAreaCsv() {
  if (!area.data) return;
  const head = ["メッシュコード（4分の1地域メッシュ）", "中心の緯度", "中心の経度", "500m以内に停留所なし",
    "片道30分以内の病院の数", "片道45分以内の病院の数", "片道60分以内の病院の数", "人口", "65歳以上（推計）", "75歳以上（推計）"];
  const rows = area.data.cells.map(([code, lat, lon, , nostop, c30, c45, c60, pop, p65, p75]) => [code, lat, lon, nostop, c30, c45, c60, pop, p65, p75]);
  const note = [
    `# 高知市・地区ごとの通いやすさ（バスで通える病院マップ）。朝8時より後に地区の真ん中を出て、${area.data.weekday}曜日の${area.data.dept}の最初の受付（終わりは${area.data.cap}で打ち切り）に間に合い、片道N分以内に着ける病院の数（${area.data.hospitals_total}院中、歩いて行ける病院を含む）`,
    "# この CSV のライセンス：CC BY 4.0（https://creativecommons.org/licenses/by/4.0/deed.ja）。下の 2 行の出典のデータを加工して作成",
    "# 時刻表：GTFSデータリポジトリ（とさでん交通・県交北部交通・高知東部交通・南国市。CC BY 4.0）。受付時間：厚生労働省 医療情報ネット（ナビイ）オープンデータ（https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html、PDL1.0）を加工して作成",
    "# 人口：出典：政府統計の総合窓口（e-Stat）（https://www.e-stat.go.jp/）。「令和2年国勢調査 地域メッシュ統計」（総務省統計局）を加工して作成。秘匿で合算されたメッシュの年齢別人口は、人口の割合で配った推計",
  ];
  const csv = "\ufeff" + [...note, head.join(","), ...rows.map((r) => r.join(","))].join("\r\n") + "\r\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = "kochi_area_hospital_access.csv";
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// 冒頭の一文：地区ごとの数から高知市の数字（11/22 夜、見直し役「課題の大きさが 30 秒で伝わらない」）
async function fillHeadline() {
  try {
    if (!area.data) area.data = await fetch("data/area.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  } catch (err) {
    console.warn("area.json", err);
    return;
  }
  const cs = area.data.cells;
  const P65 = cs.reduce((t, c) => t + c[9], 0);
  const ns = cs.reduce((t, c) => t + (c[4] ? c[9] : 0), 0);
  // 11/22 夜：「9 院以下」は問題を示す数に見えない（見直し役）ので、「1 院も無い」（停留所が無い地区を含む）を先に出す
  const none = cs.reduce((t, c) => t + (c[5] === 0 ? c[9] : 0), 0);
  const noneNs = cs.reduce((t, c) => t + (c[5] === 0 && c[4] ? c[9] : 0), 0);   // 停留所が無い地区（歩いて行ける病院のある地区は 0 院に入らない）
  const share = `${pct(none / P65)}<span class="nw">（約 ${about(none)} 人）は、</span><span class="nw">朝 8 時より</span>後に家を出て<span class="nw">片道 30 分以内に</span>着ける内科の病院が <span class="nw">1 院も</span>無い地区に住んでいます。`;
  $("headline").innerHTML = `高知市の <span class="nw">65 歳以上の</span> ${share}`;
  $("headline").hidden = false;
  // 続きの数は「入っていないもの・前提・出典」の中に置く。家を出る時刻の数は、式を先に決めて数えた値（data/base.json・area.json は 11/22 19:05 から変わっていない）。
  // 27.3% には「滞在が短ければ」の 6.0% が入るので「3 時間いて往復できない」と書く
  $("city-data").querySelector("details").insertAdjacentHTML("beforeend", `<p>高知市の 65 歳以上 約 ${Math.round(P65 / 1000) / 10} 万人のうち ${share}そのうち ${pct(noneNs / P65)} は家から 500m 以内にバス停・電停が無い地区、${pct((none - noneNs) / P65)} は停留所があっても 30 分以内に着ける便が無い地区です。</p>` +
    `<p>同じ家でも、家を出る時刻で答えが変わります。水曜に家を 13 時に出ると、バスで着ける内科の病院のうち <b>27.3%</b> には、3 時間いて往復することができません（うち 18.5% は受付がもう終わっている病院。65 歳以上の人数で重み）。</p>`);
}

init().catch((err) => {
  say("データを読み込めませんでした。ページを読み込み直してください。");
  console.error(err);
});
