// バスで通える病院マップの画面（11/24 夜に作品名の（仮）と画面の「試作」を外した）。見本の家は停留所のまとまり（groups.json）の位置。計算は calc.js（Python の home_compose.py と同じ式）、表は data/。
import { VERDICTS5, compose, hospitalVerdictAt, windowsFor, bestByRides, fmt, hm, pointInRing, distM, walkSec } from "./calc.js";
import { prepTT, nowArrivals, latestLeave, exampleVisit, fewestRides, earliestReturn, NO_TRANSFER, jstNow, weekdayOf, mdw } from "./now.js";
import { isPostal } from "./find.js";
import { prepTowns, addrFind } from "./addr.js";
import { jpFind } from "./addr_jp.js";
import { prepCityTowns, townFind } from "./addr_town.js";
import { composeTT } from "./day.js";
import { loadShapes, cutLeg } from "./shape.js";
import { prepBurden, burdenTimes } from "./burden.js";
import { SAMPLES_BY_CITY } from "./samples.js";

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
  // 時刻つきの見本（11/22 夜）：土佐山から 15 時に出ると、帰りのバスが早く終わるので内科の 22 院が「滞在が短ければ」になる。
  // 見直しで「5 段の真ん中（○・△）が一度も出ない」と挙がった。11/24 夜に先頭へ（試作 V1）
  { label: "土佐山・15 時に出る（帰りが早い）", lat: 33.634663, lon: 133.528699, t: "15:00" },
  { label: "はりまや橋（中心部）", lat: 33.559394, lon: 133.543262 },
  { label: "長浜（南）", lat: 33.502108, lon: 133.545079 },
  { label: "土佐山（北の山あい）", lat: 33.634663, lon: 133.528699 },
  { label: "春野町西分（バス停が遠い）", lat: 33.5102, lon: 133.4955 },   // 町字の代表点。500m 以内に標柱が無い例（11/22、見直しで対比を求められた）
];
const KIND = {
  "乗り換えなしで往復": { cls: "v-0", glyph: "◎" },
  "乗り換えれば往復": { cls: "v-0t", glyph: "乗換" },   // 11/25：「乗」は住民役が「乗れる」と読んだので、駅の案内と同じ「乗換」に
  "滞在が短ければ": { cls: "v-1", glyph: "○" },
  "片道だけ": { cls: "v-2", glyph: "△" },
  "行けない": { cls: "v-3", glyph: "×" },
  "歩いて行ける": { cls: "v-walk", glyph: "歩" },
  "停留所が遠い": { cls: "v-far", glyph: "―" },
  "受付は終わり": { cls: "v-none", glyph: "終" },
  "受付なし": { cls: "v-none", glyph: "" },
  "未設定": { cls: "v-unset", glyph: "" },
  "位置の情報なし": { cls: "v-nopos", glyph: "―" },
};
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
const ORDER = ["歩いて行ける", ...VERDICTS5, "停留所が遠い", "受付は終わり", "受付なし", "未設定", "位置の情報なし"];   // 歩いて行ける病院を先頭に（11/22、56 番目に埋もれていた）

// day は曜日（受付の枠を引く）。date は日付（tt.json の同じ便の日のどれか、曜日だけで見るときは null）。
// t は家を出る時刻（その日の 0 時からの秒、決めないときは null）。nowArr は t に出たときの病院ごとの a・a1
const state = {
  base: null, ring: null, tt: null, home: null, comp: null, day: "水", dept: "内科", sel: null, detail: new Map(),
  date: null, t: null, reason: null, nowArr: null, nowKey: "",
  userWhen: false,   // 日付・曜日・時刻を自分で選んだとき true。そのときだけ # に残す（開き直すと今の時刻になるように）
  burden: null, burdenP: null, bt: null, btKey: "",   // 片道 最短（data/burden.json、家を置いて内科のときに初めて読む）と家ごとの値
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
// 着く時刻と受付の締めの差を、画面に出す分（秒は切り捨て）どうしで数える（11/23、見直し役「16:30 に着くのに締め 16:30 の約 1 分前」）
const marginText = (arrive, end) => {
  const d = Math.floor(hm(end) / 60) - Math.floor(arrive / 60);
  return d <= 0 ? `着くのは受付の締めと同じ ${fmt(arrive)}` : `着くのは受付の締めの ${d} 分前`;
};
const TIGHT_S = 10 * 60;   // 受付の締めの何秒前より後に着くと「間に合わないことがある」と書くか（11/22 深夜、結果を見る前に決めた）

// ---------- 地図 ----------
// 指で触るだけの端末（スマホ・タブレット）では、1 本指でなぞるとページが動き、地図は 2 本指で動かす（11/23、住民役「1 本指でなぞると
// 地図が動いてページが動かない」）。Leaflet は dragging を切ると touch-action が pan-x pan-y になり、2 本指のつまみで寄せ・動かしができる
const TOUCH_ONLY = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
const map = L.map("map", { zoomControl: true, dragging: !TOUCH_ONLY });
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
const layers = { hosp: L.layerGroup().addTo(map), home: L.layerGroup().addTo(map), route: L.layerGroup().addTo(map) };
const markers = new Map();

// 地図を押したとき：マウスではそのまま家にする。指で触るだけの端末では「ここを家にする」を出し、押したときだけ家にする
// （11/23、住民役「1 回押すと家が移る」。なぞるつもりで触れても家が動かないように）。家を直すタップでは地図を動かさない
map.on("click", (e) => {
  // 地区ごとの表示で、塗った地区の外を押したとき（地区を押したときは吹き出しが出て、ここへは来ない）。何も出ないと押せていないように見える
  // （11/28 回 7 の R8、家族役が山あいの橙のマスの間の白い所を押して「何も出ない」）
  if (state.view === "area") {
    const inCity = state.ring && pointInRing(e.latlng.lng, e.latlng.lat, state.ring);
    L.popup({ maxWidth: 260 }).setLatLng(e.latlng).setContent(`<div class="area-pop"><p class="small">${inCity
      ? "ここは人の住む地区（国勢調査で人口のある 250m 四方）ではないので、色を塗っていません。色の付いたマスを押すと、その地区の数が出ます。"
      : `${CITY_NAME}の外です。地区ごとの表示は${CITY_NAME}の中だけです。`}</p></div>`).openOn(map);
    return;
  }
  if (TOUCH_ONLY) pickHome(e.latlng, "");
  else { setHome(e.latlng.lat, e.latlng.lng, true, !state.home); if (state.home && state.home.lat === e.latlng.lat) showResult(); }
});
function hospitalPopup(h) {
  const i = state.base.hospitals.indexOf(h);
  const j = judge(h, i);
  const div = document.createElement("div");
  div.className = "pick";
  div.innerHTML = `<p><b>${esc(h.name)}</b>${j.kind === "未設定" ? "" : `<br>${esc(vlabel(j.kind))}`}</p><button type="button" class="pick-home">詳しく見る</button>`;
  L.DomEvent.disableClickPropagation(div);
  div.querySelector("button").addEventListener("click", () => { map.closePopup(); openHospital(h.id, true); });
  L.popup({ autoPanPadding: [16, 16], maxWidth: 260, offset: [0, -8] }).setLatLng([h.lat, h.lon]).setContent(div).openOn(map);
}
// 「ここを家にする」の吹き出し。text は上に添える説明（町名までの住所のとき）
function pickHome(latlng, text) {
  const div = document.createElement("div");
  div.className = "pick";
  div.innerHTML = `${text ? `<p>${text}</p>` : ""}<button type="button" class="pick-home">ここを家にする</button>`;
  L.DomEvent.disableClickPropagation(div);
  div.querySelector("button").addEventListener("click", () => {
    map.closePopup();
    setHome(latlng.lat, latlng.lng, true, !state.home);
    if (state.home && state.home.lat === latlng.lat) showResult();
  });
  L.popup({ autoPanPadding: [16, 16], maxWidth: 260 }).setLatLng(latlng).setContent(div).openOn(map);
}
// 1 本指でなぞったときに「地図は 2 本指で動かします」と出す（指で触るだけの端末）
if (TOUCH_ONLY) {
  const el = map.getContainer();
  const hint = document.createElement("div");
  hint.className = "map-hint";
  hint.setAttribute("aria-hidden", "true");
  hint.textContent = "地図を動かすときは 2 本指で";
  el.appendChild(hint);
  // いつも出しておく小さな案内（11/23、見比べ役「触ったときに少し出るだけでは高齢者は気づかない」）
  const Cap = L.Control.extend({ onAdd() { const d = L.DomUtil.create("div", "map-cap"); d.textContent = "地図は 2 本指で動かします"; return d; } });
  new Cap({ position: "bottomleft" }).addTo(map);
  let timer = null;
  el.addEventListener("touchmove", (ev) => {
    if (ev.touches.length !== 1) return;
    hint.classList.add("show");
    clearTimeout(timer);
    timer = setTimeout(() => hint.classList.remove("show"), 1500);
  }, { passive: true });
}

// ---------- 読み込み ----------
init().catch((err) => {
  $("home").textContent = "データを読み込めませんでした。ページを読み込み直してください。";
  console.error(err);
});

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
  // 高知市・熊本市（今の画面）は鍵 kochi・kumamoto。m の鍵で開いたときはそちらへ
  const other = e && OKS.has(e[2]) && e[3] !== CITY ? `<p><a href="${e[3] === "kochi" ? "#" : `#${esc(e[3])}`}">${esc(e[1])}の画面を開く</a></p>` : "";
  const why = e ? (OKS.has(e[2]) ? "" : nationWhy(e)) : idx ? "市区町村の一覧（全国）に、この番号の市区町村がありません。" : "市区町村の一覧（全国）を読み込めませんでした。";
  $("trial").innerHTML = other ? `<p><b>${esc(name)}は、別の画面で判定を出しています。</b></p>${other}${e[3] === "kochi" ? "" : `<p><a href="#">高知市に戻る</a></p>`}`
    : `<p><b>この市区町村の判定はありません。</b></p>${why ? `<p>${esc(why)}</p>` : ""}<p><a href="#">高知市に戻る</a></p>`;
  $("trial").setAttribute("aria-label", `${name}の表示について`);
  $("trial").hidden = false;
  $("city-data").hidden = true;
  $("home").textContent = other ? `${name}は、別の画面で判定を出しています。` : `${name}の判定はありません。`;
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
  L.polygon(ring.map(([x, y]) => [y, x]), { color: "#1f5fbf", weight: 1.5, dashArray: "6 4", fill: false, interactive: false }).addTo(map);
  if (KUMA) { map.fitBounds(L.latLngBounds(ring.map(([x, y]) => [y, x])), { padding: [10, 10] }); fillCityTexts(); }
  fillControls();
  fillNotes();
  setupFind();
  setupArea();
  $("home").addEventListener("click", (e) => {
    const b = e.target.closest("[data-near]");
    if (!b) return;
    const [lat, lon] = b.dataset.near.split(",").map(Number);
    const from = { name: b.dataset.name, walk: Number(b.dataset.walk) };
    setHome(lat, lon);
    state.nearFrom = from;   // 本当の家から歩く分を、家の欄と結果に書き添える（11/22 深夜、住民役「出る時刻を 53 分読み違える」）
    render();   // 一覧の行にも本当の家から出る時刻を出すため、仮の家を決めた後にもう一度（11/23）
    showNearNote();
    fillQuick();
    showResult();
  });
  $("quick").addEventListener("click", (e) => { if (e.target.closest("[data-tolist]")) $("list-h").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
  if (!KUMA) fillHeadline();   // 冒頭の数字は高知市の地区ごとの表（area.json）から。熊本市には無い
  // 印の見方は PC でも初めは閉じる（index.html、11/28 回 6 の F2。11/22 夜からスマホだけ畳んでいた）
  $("list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tomap]");
    if (b) showOnMap(b.dataset.tomap);
    // 開いた中の末尾の「閉じる」（11/28 回 7 の R7、家族役「開いた中が長く 2 院目が遠い」）。閉じたら、その病院の行を画面に戻す
    const c = e.target.closest("[data-close]");
    if (c) {
      const d = c.closest("details");
      d.open = false;
      d.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
    if (e.target.closest("[data-tofind]")) {   // 家が無いときの病院の欄から探す欄へ（F8）
      $("find").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      $("q").focus({ preventScroll: true });
    }
  });
  $("home-line").addEventListener("click", (e) => {   // 一覧の上の「家を変える ↑」（11/28 回 7 の R5）
    if (!e.target.closest("[data-tofind]")) return;
    $("find").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    $("q").focus({ preventScroll: true });
  });
  $("legend-nopos").hidden = !base.hospitals.some(noPos);
  for (const h of base.hospitals) {
    if (noPos(h)) continue;   // 位置の情報が無い病院は地図に置かない（F6）
    const m = L.marker([h.lat, h.lon], { icon: markerIcon("未設定", false, false), title: h.name, keyboard: true });
    // 指で触るだけの端末では、押すと名前と判定の吹き出しを出し、「詳しく見る」で一覧の病院を開く（11/23、住民役「押すと吹き出しが出ず
    // 約 1 万 px 下の一覧へ飛ぶ」）。マウスでは今までどおりすぐ一覧を開く
    m.on("click", (ev) => { L.DomEvent.stopPropagation(ev); if (TOUCH_ONLY) hospitalPopup(h); else openHospital(h.id, true); });
    m.addTo(layers.hosp);
    markers.set(h.id, m);
  }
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
  const lat = Number(p.get("lat")), lon = Number(p.get("lon"));
  if (p.has("lat") && Number.isFinite(lat) && Number.isFinite(lon) && takePick(lat, lon)) { /* 町名の候補から移ってきた：寄せるだけ */ }
  else if (p.has("lat") && Number.isFinite(lat) && Number.isFinite(lon)) setHome(lat, lon, false);
  else { $("home").textContent = `家の場所を探すか、地図で押してください（${CITY_NAME}の中）。`; render(); }
  if (location.hash) saveHash();   // 読まなかった前の形の day= や過ぎた日付を # から消す
}

// ---------- 市の切り替え（11/23、試し B） ----------
// 「市」の選択で # を替え、hashchange で読み直す（# に kumamoto を書いたリンクで開いたときも同じ）。高知市の # の lat=… などはそのまま読む
// 3 つ目の「ほかの市区町村（試し）」（11/23 夜）：選ぶと市区町村の一覧（都道府県ごと）を出し、選んだ市区町村の # に替える。
// 一覧は 3 つ目を選んだときか全国の束の画面のときだけ出す（高知市の最初の画面を長くしない）
// 試しの市（11/24 夜、決め事 追記 10）：「市」の欄に名前を出した全国の束の市（値が m<コード>）は、その名前に印を付け、一覧は出さない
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
  $("find-help").textContent = "例：水前寺6丁目、熊本駅前、熊本赤十字病院。入力した文字は外に送りません。";
  $("find-more").textContent = "住所・バス停・病院の名前は、この画面の中のデータ（住所はデジタル庁のアドレス・ベース・レジストリ）で探します。" +
    "熊本市の住所は町名・丁目までです（番地の位置は入れていません）。候補を選ぶと地図をそこへ寄せるので、家の場所を地図で押してください。";
  $("not-in-text").innerHTML = `JR の列車、この地図に時刻表データを入れていない乗り物（乗合タクシーなど）、病院の送迎バス、タクシーは入っていません。` +
    `これらが使える地区では、実際に通える病院はもっと多いことがあります。「行けない」「片道だけ」は、<strong>時刻表データに載っている便では</strong>という意味です。` +
    `運賃、土日の便と土曜の外来、診療所（医院・クリニック）も入れていません。`;
  $("hours-text").innerHTML = `受付時間は、医療情報ネット（ナビイ）のオープンデータ（2026 年 6 月 1 日時点）です。病院が報告したままの値で、古いものや誤りを含むことがあります。` +
    `受付が 0:00〜0:00 のような枠は使っていません。${CLOSURE_CHECKED.has("43100") ? `熊本市の病院は、公式サイトとの照らし合わせはしていません。閉院などは${CLOSURE_TEXT}と照らしました。` : "熊本市の病院は、公式サイトとの照らし合わせも、閉院した病院の確かめもしていません。"}` +
    `<strong>初めてかかるとき（初診）は受付の終わりが早い病院があります。</strong><strong>出かける前に、病院に受付時間を確かめてください。</strong>`;
}

// 一部の層（11/24 の追記 7）：× を「？（見つからない）」にし、印の見方の ○・△・×・― の文を「時刻表データにある便では」に変える
function partMode() {
  KIND["行けない"] = { cls: "v-unk", glyph: "？" };
  document.body.classList.add("nation-part");
  const GLYPH = { "v-1": "○", "v-2": "△", "v-unk": "？", "v-far": "―" };
  const li = (cls) => document.querySelector(`#legend-d li .badge.${cls}`)?.closest("li");
  const set = (cls, badge, html) => { const el = li(cls); if (el) el.innerHTML = `<span class="badge ${badge}" aria-hidden="true">${GLYPH[badge]}</span><span>${html}</span>`; };
  set("v-1", "v-1", "<b>滞在が短ければ</b>　1 時間なら帰れる。3 時間いて帰る便は、時刻表データにある便では見つからない");
  set("v-2", "v-2", "<b>行きだけ見つかった</b>　受付には間に合うが、帰りの便は、時刻表データにある便では見つからない");
  set("v-3", "v-unk", "<b>見つからない</b>　受付に間に合うバスが、時刻表データにある便では見つからない（データに無いバスで行けることがある）");
  set("v-far", "v-far", "<b>病院の近くに時刻表データの停留所なし</b>　病院から 500m 以内に、時刻表データのバス停・電停がない");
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
  const warn = (PART ? `<p class="part-head"><b>${esc(N)}は、時刻表データが一部の事業者・路線の分だけです。</b>` +
      (state.nation[6] === null || state.nation[6] === undefined ? `国土数値情報（2022 年）にこの市区町村の民間・公営の路線バスの停留所が無く、時刻表データがどこまでそろうかは測れていません。`
        : `国土数値情報のバス停（2022 年）のうち、近くに時刻表データの停留所があるのは ${ratioText(true)}です。`) +
      `データに無いバスがあるので、「？（見つからない）」「△（行きだけ見つかった）」は、行けないという意味ではありません。◎・乗換・○ は、データにある便だけで行ける病院です。</p>` : "") +
    communityWarn();
  // 注意（一部の層・コミュニティバス）は畳まずに「市」の下の #trial、説明は畳んで「地区ごと」の欄の下の #city-data（11/28 回 6、回 7 で移した）
  $("trial").innerHTML = warn;
  $("trial").setAttribute("aria-label", `${N}の表示について`);
  $("trial").hidden = !warn;
  $("city-data").setAttribute("aria-label", `${N}の時刻表データ`);
  $("city-data").innerHTML =
    // 11/28 回 6（F1・F7）：市の文は畳みの先頭へ。高知市だけの欄の 1 文を戻す
    `<details class="more-opts"><summary>${esc(N)}の時刻表データについて</summary>` +
    `<p>${esc((base.pref || "") + N)}が対象で、バスなど ${ops.length} 事業者（下の「出典」に一覧）の時刻表データ（GTFS）に載っている便で計算しています。</p>` + KOCHI_ONLY() +
    `<p>${c?.feeds?.some((f) => f.source_name) ? "GTFS データリポジトリなど（下の「出典」）" : "GTFS データリポジトリ"}の時刻表データのうち、この市区町村の家の側か病院の近くに停まる便で計算しています。` +
    (PART ? "" : `主な事業者の時刻表データがそろうかは、国土数値情報のバス停（2022 年）のうち近くに時刻表データの停留所がある割合${ratioText()}で確かめました。`) + `</p>` +
    communityNote() + demandNote() +
    `<p>${esc(base.weekday_rule.text)}。日付で選べるのは、どの事業者も ${mdw(base.day)}と同じ便が走る日（${datesText(ds)}）だけです。` +
    // どのフィードも計算の範囲の終わり（3/31）より後まで有効なときは、期限の版の名前が無い（11/24、広島市で「の版」と空になった）
    (c ? (last.length ? `時刻表データの期限は ${ymd(c.valid_until)} まで（${esc(last.join("・"))}の版）です。` : `時刻表データは、どの事業者も ${ymd(c.valid_until)} より後まで有効です（日付は ${ymd(c.valid_until)} までで選べます）。`) : "") + `</p></details>`;
  $("find-help").textContent = `例：${[ex.town, ex.stop, ex.hosp].filter(Boolean).join("、")}。入力した文字は外に送りません。`;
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

// 開いたときは「その日の一日」で示す（11/22。11/21 までは今日の今の時刻で、開く時刻によって × が並び、見直し役 2 本が
// 「一日で見れば ◎ なのに × 」と読み違えた。今の時刻から調べるのは「今にする」）。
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
    (ds.length ? `<optgroup label="日付で見る">${ds.map((d) => `<option value="d:${d}">${mdw(d)}${d === today ? " 今日" : ""}</option>`).join("")}</optgroup>` : "") +
    `<optgroup label="曜日だけで見る">${state.base.weekdays.map((w) => `<option value="w:${w}">${w}曜日</option>`).join("")}</optgroup>`;
  $("day").value = state.date ? `d:${state.date}` : `w:${state.day}`;
  $("time").value = state.t === null ? "" : hhmm(state.t);
  showWhen();
}

function showWhen() {
  const today = jstNow().ymd;
  const when = state.date ? `${state.date === today ? "今日 " : ""}${mdw(state.date)}` : `${state.day}曜日（日付は決めていない）`;
  $("when").innerHTML = (state.t === null
    ? `<b>${when}</b>の一日のうちで、受付に間に合うかを示しています。家を出る時刻を入れると（「今にする」なら今の時刻から）、その時刻に出て間に合うかを調べます。`
    : `<b>${when} ${fmt(state.t)}</b> に家を出る場合です。`) + (state.reason ? `<br><span class="small">${whenNote(state.reason)}</span>` : "");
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
    otherday: `今日 ${mdw(ymd)}は、平日とは違う便が走る日（土日・祝日・年末年始など）なので、次の平日で示しています。`,
    late: `今日の受付は、どの病院も終わっている${dept}ので、次の平日で示しています。`,
    before: range + `そのはじめの日で示しています。`,
    after: `平日の時刻表（${state.day}曜日）で示しています。時刻表のデータの日付は ${mdw(ds[0])}〜${mdw(ds[ds.length - 1])} です（月〜金は同じ便として扱っています）。`,
    afterlate: `平日の時刻表（${state.day}曜日）で示しています。時刻表のデータの日付は ${mdw(ds[0])}〜${mdw(ds[ds.length - 1])} です。今日の受付は、どの病院も終わっています${dept}。`,
    afterweekend: `土日の便はこの地図に入っていないので、平日の時刻表（${state.day}曜日）で示しています。`,
    nowweekend: `土日の便はこの地図に入っていないので、平日の時刻表（${state.day}曜日）で、今の時刻に家を出る場合を示しています。`,
    nowother: `今日 ${mdw(ymd)}は、平日とは違う便が走る日（土日・祝日・年末年始など）なので、次の平日の時刻表で、今の時刻に家を出る場合を示しています。`,
    pastlink: `リンクの日付は過ぎているので、今の時刻にしました。`,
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
    pastlink: `リンクの日付は過ぎているので、今の時刻にしました。`,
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
    pastlink: `リンクの日付は過ぎているので、今の時刻にしました。`,
  }[reason] || "";
}

function whenChanged(user = true, reason = null) {
  state.userWhen = user;
  state.reason = reason;
  showWhen();
  render();
  saveHash();
}

function fillControls() {
  const { base } = state;
  const count = new Map();
  for (const h of base.hospitals) for (const d of h.departments) count.set(d, (count.get(d) || 0) + 1);
  const depts = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
  $("dept").innerHTML = `<option value="">どの科でも</option>` +
    depts.map(([d, n]) => `<option value="${esc(d)}">${esc(d)}（${n}）</option>`).join("");
  $("day").addEventListener("change", (e) => {
    const v = e.target.value;
    if (v.startsWith("d:")) { state.date = v.slice(2); state.day = weekdayOf(state.date); }
    else { state.date = null; state.day = v.slice(2); }
    whenChanged();
  });
  $("time").addEventListener("change", (e) => {
    state.t = e.target.value ? hm(e.target.value) : null;
    whenChanged();
  });
  $("now-btn").addEventListener("click", () => {
    const { ymd, sec } = jstNow();
    const ds = state.tt.dates;
    if (ds.includes(ymd)) {
      Object.assign(state, { date: ymd, day: weekdayOf(ymd), t: floorMin(sec) });
      fillDays();
      whenChanged(false);
    } else if (ymd > ds[ds.length - 1] && state.base.weekdays.includes(weekdayOf(ymd))) {
      // 時刻表の範囲の外の平日：平日の時刻表で、今日の曜日・今の時刻にする
      Object.assign(state, { date: null, day: weekdayOf(ymd), t: floorMin(sec) });
      fillDays();
      whenChanged(false, "after");
    } else {
      // 土日・祝日・年末年始、範囲の外の土日：次の同じ便の日（無ければ平日の時刻表の月曜日）で、今の時刻にする（11/22。
      // 2/20（土）に開くと、「今にする」が「調べられません」になっていた）
      const next = ds.find((d) => d > ymd);
      const dropped = droppedDay(weekdayOf(ymd));   // 全国の束：出していない平日（土日とは別の文にする）
      const weekend = !dropped && !state.base.weekdays.includes(weekdayOf(ymd));
      Object.assign(state, next ? { date: next, day: weekdayOf(next), t: floorMin(sec) } : { date: null, day: dropped ? nextWeekday(weekdayOf(ymd)) : state.base.weekdays[0], t: floorMin(sec) });
      fillDays();
      whenChanged(false, dropped ? "nowdropped" : weekend ? "nowweekend" : "nowother");
    }
  });
  $("dept").addEventListener("change", (e) => { state.dept = e.target.value || null; render(); saveHash(); });
  // 見本の家のボタンは件数から作る（12/10）。高知市は SAMPLES の 5 つ、名前を出すほかの市は samples.js（scripts/sample_homes.py）の 2 つ。
  // 見本の無い市区町村は欄を隠したまま（index.html で hidden）
  const samples = CITY === "kochi" ? SAMPLES : SAMPLES_BY_CITY[CITY] || [];
  const box = document.querySelector(".samples");
  box.hidden = !samples.length;
  samples.forEach((s, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.sample = String(i);
    b.textContent = s.label;
    box.append(b);
    b.addEventListener("click", () => {
      setHome(s.lat, s.lon, true, true, `見本の家「${s.label.replace(/（.*$/, "")}」`);
      if (s.t || state.t !== null) { $("time").value = s.t || ""; $("time").dispatchEvent(new Event("change")); }
      showResult();
    });
  });
}

function fillNotes() {
  const { base } = state;
  const a = base.assumptions;
  $("assumptions").innerHTML = [
    `歩く速さは毎分 ${a.walk_m_per_min}m、歩く道のりは直線距離の ${a.detour} 倍`,
    `家から乗り降りする停留所までは直線で ${a.home_m}m まで（この中の停留所はどれでも使う）`,
    `病院から停留所までは直線で ${a.hospital_stop_m}m まで、乗り換えで歩くのは ${a.transfer_m}m まで（停留所どうしの距離から作り、時刻表データの transfers.txt は使っていない）。乗るだけ・降りるだけの停留所（pickup_type・drop_off_type）は時刻表データのとおりに扱う` +
      (KUMA ? "" : `（5 つの時刻表データでは、始発で降りる・終点で乗る所だけが不可）`),   // 高知市の 5 本を調べた結果。熊本市の 7 本は調べていない
    `乗り換えの余裕は ${a.slack_s / 60} 分`,
    `病院にいる時間（受付から会計まで）は ${a.stay_short_s / 3600}〜${a.stay_long_s / 3600} 時間。◎と「乗換」は ${a.stay_long_s / 3600} 時間、○は ${a.stay_short_s / 3600} 時間いても帰れる`,
    `「歩いて行ける」は家と病院が直線で ${a.home_m}m 以内`,
    `病院を開いたときの「通院の例」は、受付の終わりに間に合う便の最も少ない乗る回数までの便に限り、受付の始まりまでに着く便（間に合わなければ最も早く着く便。始まりの 1 時間以上前に着くなら、締めの ${TIGHT_S / 60} 分前までに着く後の便）で行き、判定と同じ時間（◎と「乗換」は ${a.stay_long_s / 3600} 時間、○は ${a.stay_short_s / 3600} 時間）病院にいたあとに家に最も早く着く便で帰る。最も早い便でも受付の締めの ${TIGHT_S / 60} 分前より後にしか着けないときは書き添える（判定は変えない）`,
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
  if (state.userWhen) {
    if (state.date) p.set("date", state.date); else p.set("wd", state.day);
    if (state.t !== null) p.set("t", hhmm(state.t).replace(":", ""));
  }
  p.set("dept", state.dept ?? "");
  history.replaceState(null, "", "#" + (KUMA ? `${CITY}&` : "") + p.toString());
}

// ---------- 家の場所を探す ----------
// 住所・バス停・病院の名前は、どれもこの画面の中のデータで探す（入力した文字は外に送らない）。
// 11/20 夜まで、番地まで見つからない住所は国土地理院の住所検索に送っていた（外部向けに公開された API ではないのでやめた）
const norm = (s) => String(s).normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
let findAbort = null;
let found = [];
// 手元の住所データ（ABR）。町字の一覧は最初の検索で読み、番地の点は町字ごとに引いたときだけ読む
const addrData = { towns: null, files: new Map(), cityTowns: null, cityTownsSrc: null };
async function localAddr(q) {
  if (KUMA) {   // 熊本市（試し）：町名・丁目まで（site/addr_town.js）。候補はどれも町名までなので、地図を寄せて「ここを家にする」を出す
    if (!addrData.cityTowns) {
      if (NATION) return [];   // 全国の束の町名は束（data/nation/）の中にある。無ければ住所は引かない
      addrData.cityTowns = prepCityTowns(await fetch("data/kumamoto/towns.json").then((r) => r.json()));
    }
    return townFind(addrData.cityTowns, q).filter((f) => pointInRing(f.lon, f.lat, state.ring));
  }
  if (!addrData.towns) addrData.towns = prepTowns(await fetch("data/addr/towns.json").then((r) => r.json()));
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
      if (f.lat && f.lon) map.setView([f.lat, f.lon], 15);   // 位置の情報が無い病院は寄せない（F6）
      openHospital(f.id, true);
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
    setHome(f.lat, f.lon, true, true, `「${f.label}」`);
    $("find-status").textContent = `「${f.label}」を家の場所にしました。違うときは、地図を押して直せます。`;
    showResult();
  });
  $("here").addEventListener("click", () => {
    if (!("geolocation" in navigator)) {
      $("find-status").textContent = "この端末では、今いる場所を調べられません。";
      return;
    }
    $("find-status").textContent = "今いる場所を調べています…（ブラウザが位置を使ってよいか聞きます）";
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      setHome(lat, lon, true, true, "今いる場所");
      if (state.home && state.home.lat === lat) {
        $("find-status").textContent = "今いる場所を家の場所にしました。違うときは、地図を押して直せます。";
        showResult();
      } else {
        $("find-status").textContent = `今いる場所は${CITY_NAME}の外のようです。住所で探すか、地図を押してください。`;
      }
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
  $("home").textContent = `家の場所を探すか、地図で押してください（${CITY_NAME}の中）。`;
  render();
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

// 探した結果を見える所に出す（11/21：スマホでは結果が画面の下にあり、押しても何も変わらないように見えた）。
// スマホでは入力欄を画面の上に寄せ、キーボードを閉じる
function revealFound() {
  const phone = matchMedia("(max-width: 860px)").matches;
  if (phone && document.activeElement === $("q")) $("q").blur();
  $(phone ? "find" : "found").scrollIntoView({ block: phone ? "start" : "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// スマホの縦並び（地図が上）では、家を選んだら地図を見せる
function showMapOnPhone() {
  if (matchMedia("(max-width: 860px)").matches) {
    $("map").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
}

// 家が決まったら（探す候補・見本の家・地図・今いる場所。# から読んだときは除く）、結果の枠（#quick）を画面の上端近くへ
// （11/28 回 6 の F2、見直し役「PC で家を決めても欄が結果へ動かない」）。PC は右の欄、スマホ（縦並び）はページが動く。
// 11/27 まではスマホでは地図を見せていた（showMapOnPhone。町名まで寄せるとき・「地図で見る」は今も地図を見せる）
// 結果の枠を上端に置いても一覧の 1 行目が画面に入らないとき（測ると PC で約 1,400px、スマホで約 1,900px 離れる）は、
// 件数の要約（#summary のある一覧の見出し）を上端に置く（決め事 r6 の G2：押す回数を増やさずに要約と一覧の 1 行目が画面に入る）
function showResult() {
  if (!state.comp || $("quick").hidden) return;
  const phone = matchMedia("(max-width: 860px)").matches;
  const h = phone ? innerHeight : document.querySelector(".panel").clientHeight;
  const row = document.querySelector("#list details");
  const fits = row && row.getBoundingClientRect().bottom - $("quick").getBoundingClientRect().top < h - 16;
  $(fits ? "quick" : "list-h").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// ---------- 家 ----------
// name は一覧の上の「家：…」の 1 行に出す名前（11/28 回 7 の R5。探した候補・見本の家・今いる場所。地図で押したときなどは null）
function setHome(lat, lon, save = true, fit = true, name = null) {
  if (!state.base) return;
  state.nearFrom = null;
  if (!pointInRing(lon, lat, state.ring)) {
    $("home").textContent = `${CITY_NAME}の外です。${CITY_NAME}の中（点線の内側）を押してください。`;
    $("home").classList.add("warn");
    return;
  }
  state.home = { lat, lon };
  state.homeName = name;
  // 熊本市（試し）は表が無いので、時刻表から一日の値を出す（day.js。高知の表と家 150 × 67 院で食い違い 0、熊本は Python と 0）
  state.comp = KUMA ? composeTT(state.tt, state.base, lat, lon) : compose(state.base, lat, lon);
  layers.home.clearLayers();
  L.circle([lat, lon], { radius: state.base.assumptions.home_m, color: "#1f5fbf", weight: 1, fillOpacity: 0.06, interactive: false }).addTo(layers.home);
  for (const [, i] of state.comp.stops) {
    const [, slat, slon] = state.base.stops[i];
    L.marker([slat, slon], { icon: L.divIcon({ className: "", html: '<div class="stop-dot"></div>', iconSize: [8, 8] }), interactive: false }).addTo(layers.home);
  }
  L.marker([lat, lon], { icon: L.divIcon({ className: "", html: '<div class="home-icon">家</div>', iconSize: [34, 34] }), interactive: false, zIndexOffset: 1000 }).addTo(layers.home);
  const hs = state.comp.stops;
  if (hs.length === 0) {
    const near = nearestStopTo(lat, lon);
    $("home").innerHTML = `この場所から ${state.base.assumptions.home_m}m 以内に、時刻表データに載っているバス停・電停がありません。` +
      (near ? `いちばん近いのは「${esc(near[0])}」で、直線で約 ${Math.round(near[1] / 10) * 10}m（歩いて約 ${minutes(walkSec(near[1], state.base.assumptions))} 分）です。` +
        ` <button type="button" class="near-btn" data-near="${near[2]},${near[3]}" data-name="${esc(near[0])}" data-walk="${minutes(walkSec(near[1], state.base.assumptions))}">「${esc(near[0])}」の近くを家にして調べる</button>` : "") +
      (KUMA ? `<br>（JR の駅や、この地図に時刻表データを入れていない乗り物（乗合タクシーなど）がある地区かもしれません。）`
        : `<br>（市の乗合タクシー（予約制）や JR がある地区かもしれません。これらは時刻表データ（GTFS）が無く、この地図に入っていません。）`);
    $("home").classList.add("warn");
  } else {
    const nearest = hs.reduce((a, b) => (b[2] < a[2] ? b : a));
    const names = [...new Set(hs.map(([, i]) => state.base.stops[i][0]))];
    $("home").innerHTML = `家から ${state.base.assumptions.home_m}m 以内のバス停・電停：<b>${names.length} か所</b>（いちばん近いのは「${esc(state.base.stops[nearest[1]][0])}」、歩いて約 ${minutes(nearest[2])} 分）`;
    $("home").classList.remove("warn");
  }
  layers.route.clearLayers();
  render();
  if (fit) fitHospitals();
  if (save) saveHash();
}

// 家を決めたら、色の付いた病院の点（受付の情報がある病院）が全部入るように地図を寄せる。家も入れる（11/21）。
// 11/21 までは家のまわりに寄せたままで、町の中の 3 つほどしか見えなかった
function fitHospitals() {
  const pts = [[state.home.lat, state.home.lon]];
  state.base.hospitals.forEach((h, i) => { if (!["受付なし", "未設定", "位置の情報なし"].includes(judge(h, i).kind)) pts.push([h.lat, h.lon]); });
  map.fitBounds(L.latLngBounds(pts), { padding: [20, 20], maxZoom: 15 });
}

// ---------- 一覧と地図の点 ----------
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

function judge(h, i) {
  if (noPos(h)) return { kind: "位置の情報なし", windows: [] };
  if (!state.comp) {
    const ws = windowsFor(h, state.day, state.dept);
    if (!ws.length) return { kind: "受付なし", windows: [] };
    if (state.t !== null && ws.every((w) => hm(w[1]) <= state.t)) return { kind: "受付は終わり", windows: ws.map((w) => ({ w, v: "受付は終わり" })) };
    return { kind: "未設定", windows: [] };
  }
  return hospitalVerdictAt(state.base.assumptions, h, rOf(i), state.day, state.dept, state.t);
}

function render() {
  const { base } = state;
  updateNow();
  updateBurden();
  const rows = base.hospitals.map((h, i) => ({ h, i, j: judge(h, i), r: rOf(i) }));
  rows.sort((x, y) => ORDER.indexOf(x.j.kind) - ORDER.indexOf(y.j.kind) || (x.r?.m ?? 0) - (y.r?.m ?? 0) || x.h.name.localeCompare(y.h.name, "ja"));
  for (const { h, j } of rows) {
    const m = markers.get(h.id);
    if (!m) continue;   // 位置の情報なし
    m.setIcon(markerIcon(j.kind, h.id === state.sel, j.kind === "受付なし"));
    m.setZIndexOffset(j.kind === "受付なし" ? -100 : 0);
  }
  const cnt = new Map();
  for (const { j } of rows) cnt.set(j.kind, (cnt.get(j.kind) || 0) + 1);
  $("summary").textContent = state.comp
    ? ORDER.filter((k) => cnt.get(k) && k !== "未設定").map((k) => `${sumLabel(k)} ${cnt.get(k)}` +
      (k === "行けない" && noHomeStop() ? `（家の近く（${base.assumptions.home_m}m 以内）に${PART ? "時刻表データの" : ""}バス停・電停が無いため）` : "")).join("・")
    : `${base.hospitals.length} 件` + (cnt.get("位置の情報なし") ? `（うち位置の情報なし ${cnt.get("位置の情報なし")}）` : "");
  const open = state.sel;
  fillQuick();
  listNote();
  homeLine();
  $("list").innerHTML = rows.map(({ h, i, j, r }) => `
    <details class="item${h.id === open ? " sel" : ""}" data-id="${h.id}"${h.id === open ? " open" : ""}>
      <summary><span class="badge ${KIND[j.kind].cls}" aria-hidden="true">${KIND[j.kind].glyph}</span><span class="name">${esc(h.name)}${state.info?.h?.[h.id]?.caution ? `<span class="caution-tag">閉院の可能性</span>` : ""}</span><span class="sub">${showVlabel(j.kind) ? `<b class="vlabel">${esc(rowLabel(j.kind))}</b>　` : `<span class="visually-hidden">${j.kind === "未設定" ? "家を選ぶと判定します" : esc(vlabel(j.kind))}：</span>`}${tmHtml(esc(subline(h, i, j, r)))}</span></summary>
      <p class="tomap-row"><button type="button" class="tomap" data-tomap="${h.id}">地図で見る</button></p>
      <div class="body" data-body="${h.id}"></div>
      <p class="close-row"><button type="button" class="close-btn" data-close="${h.id}">${esc(h.name)}を閉じる</button></p>
    </details>`).join("");
  document.querySelectorAll("#list details").forEach((d) => {
    d.addEventListener("toggle", () => {
      if (d.open) { selectHospital(d.dataset.id); fillBody(d.dataset.id); }
      else if (state.sel === d.dataset.id) { state.sel = null; layers.route.clearLayers(); restyle(); }
    });
  });
  if (open) fillBody(open);
}

function restyle() {
  state.base.hospitals.forEach((h, i) => {
    const j = judge(h, i);
    markers.get(h.id)?.setIcon(markerIcon(j.kind, h.id === state.sel, j.kind === "受付なし"));
  });
  document.querySelectorAll("#list details").forEach((d) => d.classList.toggle("sel", d.dataset.id === state.sel));
  updateBack();
}

function badge(kind) {
  const k = KIND[kind];
  // 家を選ぶ前は「未設定：」と読み上げていた（データ欠けと読まれた、11/22 夜）
  return `<span class="badge ${k.cls}" aria-hidden="true">${k.glyph}</span><span class="visually-hidden">${kind === "未設定" ? "家を選ぶと判定します" : kind}：</span>`;
}
// 判定の言葉を行の頭に出すのは、続く文が判定を言わない印だけ（×・受付は終わり・停留所なし・情報なしは続く文が言う。行を長くしないため）
const SHOW_VLABEL = new Set(["乗り換えなしで往復", "乗り換えれば往復", "滞在が短ければ", "片道だけ", "歩いて行ける"]);
// × の行も凡例の語「行けない」で始める（11/28 回 6 の F4）。続く文が理由を言うので、行には語だけ。一部の層は今までどおり（PART_LABEL）
const showVlabel = (kind) => SHOW_VLABEL.has(kind) || (kind === "行けない" && !PART);
const rowLabel = (kind) => (kind === "行けない" && !PART ? "行けない" : vlabel(kind));
// 一覧の行に見える文字で出す判定の言葉（11/23、住民役「判定の言葉が読み上げ専用で見えない。○ を『行ける』と読みそう」）
function vlabel(kind) {
  if (PART && PART_LABEL[kind]) return PART_LABEL[kind]();
  // 11/28 回 6 の F4：凡例の語（行けない・滞在が短ければ）を先頭に足す。意味は変えない（一部の層の PART_LABEL は変えない）
  if (kind === "行けない") return `行けない（${noHomeStop() ? "家の近くに停留所なし" : state.t !== null ? "この時刻からは便なし" : "受付に間に合う便なし"}）`;
  return {
    "乗り換えなしで往復": "乗り換えなしで往復", "乗り換えれば往復": "乗り換えれば往復",
    "滞在が短ければ": "滞在が短ければ（1 時間なら往復）", "片道だけ": "片道だけ",
    "歩いて行ける": "歩いて行ける", "停留所が遠い": "病院の近くに停留所なし", "受付なし": "受付時間の情報なし", "受付は終わり": "受付は終わり",
    "位置の情報なし": "位置の情報なし",
  }[kind] ?? "";
}
// 一部の層（11/24 の追記 7）の判定の言葉：×・△・―・家の側の停留所なしは「時刻表データにある便では」と添え、言い切らない
const PART_LABEL = {
  "行けない": () => (noHomeStop() ? "家の近くに時刻表データの停留所なし" : state.t !== null ? "この時刻からは見つからない" : "受付に間に合う便が見つからない"),
  "片道だけ": () => "行きだけ見つかった",
  "停留所が遠い": () => "病院の近くに時刻表データの停留所なし",
};
// 一覧の見出しの数に出す判定の名前
function sumLabel(k) {
  if (k === "受付なし") return `受付時間の情報なし${state.dept ? `（${state.dept}）` : ""}`;
  if (PART && PART_LABEL[k]) return k === "行けない" ? (state.t !== null ? "この時刻からは見つからない" : "見つからない") : PART_LABEL[k]();
  if (k === "停留所が遠い") return "病院の近くに停留所なし";
  if (k === "行けない" && state.t !== null) return "この時刻からは行けない";
  return k;
}

function markerIcon(kind, sel, dim) {
  const k = KIND[kind];
  return L.divIcon({
    className: "",
    html: `<div class="marker-wrap${sel ? " sel" : ""}${dim ? " dim" : ""}"><span class="badge ${k.cls}">${k.glyph}</span></div>`,
    iconSize: [34, 34],
  });
}

// 行きと帰りの時刻だけ太く・濃く（11/28 回 7 の R6、住民役「大事な 2 つの時刻が細い灰色の 1 行に詰まっている」）。
// subline の文の中で TM() で囲んだ所を、esc の後に <b class="tm"> にする（文の字は変えない）
const TM = (t) => `\u0001${t}\u0002`;
const tmHtml = (x) => x.replace(/\u0001/g, '<b class="tm">').replace(/\u0002/g, "</b>");
function subline(h, i, j, r) {
  const a = state.base.assumptions;
  switch (j.kind) {
    case "位置の情報なし": return "医療情報ネットに病院の位置が無いため判定していません";
    case "未設定": return windowsText(h);
    case "受付なし": return `${state.day}曜日${state.dept ? "・" + state.dept : ""}の受付時間の情報なし`;   // 意味は一覧の上に 1 回書く（listNote、11/23）
    case "歩いて行ける": return `家から約 ${Math.round(r.m / 10) * 10}m（歩いて約 ${minutes(r.m * a.detour / a.walk_m_per_min * 60)} 分）`;
    case "停留所が遠い": {
      // nearest_m は 500m 以内の停留所からしか出していない（無ければ null）ので、遠いときは緯度経度から測る
      const [name, m] = nearestStop(h);
      return `病院から ${a.hospital_stop_m}m 以内に${PART ? "時刻表データの" : ""}停留所なし（いちばん近いのは「${name}」で、直線で約 ${Math.round(m / 10) * 10}m）`;
    }
    case "受付は終わり": return `受付は ${j.windows.map(({ w }) => w[1]).sort().pop()} まで（${fmt(state.t)} には終わっている）`;
    case "行けない": if (noHomeStop()) return `家の近く（${a.home_m}m 以内）に${PART ? "時刻表データの" : ""}バス停・電停が無い`;
      if (PART) return state.t === null ? `受付（〜${j.best.w[1]}）に間に合うバスは、時刻表データにある便では見つからない`
        : `${fmt(state.t)} に家を出て受付（〜${j.best.w[1]}）に間に合うバスは、時刻表データにある便では見つからない`;
      return state.t === null ? `受付（〜${j.best.w[1]}）に間に合うバスがない`
      : `${fmt(state.t)} に家を出ても、受付（〜${j.best.w[1]}）に間に合うバスがない`;
    default: {
      // 乗り換えなしで往復なら、時刻も乗り換えなしの便（go1・a1・d1）で出す。それ以外は乗り換えを含めた最もよい値
      const w = j.best.w;
      const one = j.kind === "乗り換えなしで往復";
      const [a, d] = one ? [r.a1, r.d1] : [r.a, r.d];
      // 乗り換えのあり・なしは行の頭の判定の言葉（vlabel）で分かるので、ここでは繰り返さない（11/23、行を短くする）
      const how = "";
      // 最も早い便でも受付の締めの近くにしか着けないとき（TIGHT_S、11/22 深夜）
      const m = hm(w[1]) - a;
      const tight = m < TIGHT_S ? `・${state.t === null ? "最も早い便でも" : ""}${marginText(a, w[1])}` : "";
      const tail = tight + `・帰りは病院を ${TM(fmt(d))} までに出る`;
      // 時刻を決めたときは「その時刻に出ると何時に着くか」、決めないときは「受付に間に合う、家を出る最も遅い時刻」。
      // 病院にいられる時間は、着く時刻から数える（着く時刻が分かる、時刻を決めたときだけ。決めないときは病院を開くと道のりの下に出す）
      if (state.t !== null) return `受付 ${w[0]}〜${w[1]}：${fmt(state.t)} に家を出ると、${how}${TM(fmt(a))} に着く` + tail + stayText(a, d, "・") + burdenText(h);
      const go = one ? r.go1[w[1]] : r.go[w[1]];
      // 受付の終わりに間に合う最も遅い便だと、帰りの最終までに 3 時間いられないことがある（終日の枠など、11/22）。
      // 受付の終わりが「3 時間いられる着く時刻」より後の枠には、着く時刻の目安を添える（その便の着く時刻は表に無いので、
      // 足りるかどうかは分からない。足りる組にも付くが、◎・乗 を「受付の終わりに着いても 3 時間いられる」と読ませないため）
      const stayLong = state.base.assumptions.stay_long_s, stayBy = d - stayLong;
      const note = (j.kind === "乗り換えなしで往復" || j.kind === "乗り換えれば往復") && stayBy < hm(w[1])
        ? `（${stayLong / 3600} 時間いるなら、もっと早い便で病院に ${fmt(stayBy)} までに着く）` : "";   // 11/23、住民役「16:45 に出るのに 16:43 までに着く」と矛盾に読めた
      // 今日の一日を見ているとき、その時刻が今より前なら書き添える（11/22 夜、見直し役が過ぎた時刻を今の助言と読んだ）
      const now = jstNow();
      const past = state.date === now.ymd && go !== null && go < now.sec ? "（今日はもう過ぎています）" : "";
      // 停留所の近くを仮の家にしたときは、本当の家から歩く分を引いた時刻も書く（11/23、住民役「停留所から出る時刻で、歩く 53 分が入っていない」）
      const real = state.nearFrom && go !== null ? `（本当の家からは ${fmt(go - state.nearFrom.walk * 60)} ごろ）` : "";
      return `受付 ${w[0]}〜${w[1]}：${how}遅くとも家を ${TM(fmt(go))} に出る${real}${past}${note}` + tail + burdenText(h);
    }
  }
}
// ---------- 片道 最短（地区ごとの表示と同じ数え方、11/22 夜） ----------
// ◎・乗 だけでは道のりの長さが分からず、地区ごとの表示（area.json）の「30 分以内に着ける病院の数」とも食い違って見えたので、
// 内科のときは同じ式（site/burden.js、scripts/area_tables.py）で家の位置の片道の最短所要を一覧に添える。表は初めて要るときに読む
function updateBurden() {
  if (KUMA || !state.comp || state.dept !== "内科") return;   // 片道 最短の表（burden.json）は高知市だけ
  if (!state.burden) {
    state.burdenP ??= fetch("data/burden.json").then((r) => r.json()).then((j) => { state.burden = prepBurden(j); render(); })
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
// 一覧の上の説明（11/23）：片道 最短の数え方と、仮の家のとき。行ごとには書かない
// 一覧の見出しのすぐ下の「家：…（家を変える ↑）」（11/28 回 7 の R5）。家を決めると一覧の見出しが画面の上に来るので、家がどこかをここで見せる。
// 名前が無いとき（地図で押した・リンクで開いた）は、いちばん近い停留所を添える
function homeLine() {
  const el = $("home-line");
  if (!state.comp) { el.hidden = true; return; }
  const hs = state.comp.stops;
  const near = hs.length ? state.base.stops[hs.reduce((x, y) => (y[2] < x[2] ? y : x))[1]][0] : null;
  const name = state.nearFrom ? `「${state.nearFrom.name}」の近く（仮の家）` : state.homeName || "選んだ場所";
  el.innerHTML = `家：<b>${esc(name)}</b>${!state.homeName && !state.nearFrom && near ? `（いちばん近い停留所「${esc(near)}」）` : ""}` +
    `<button type="button" class="link-btn" data-tofind>家を変える ↑</button>`;
  el.hidden = false;
}
// 11/28 回 7（R4、見直し役・住民役「一覧の頭の説明が長く 1 行目が遠い」）：仮の家の注意だけ出したままにし、数え方・並び・言葉の説明は畳む
function listNote() {
  const el = $("list-note");
  const parts = [], keep = [];
  if (burdenOn() && state.t === null) parts.push("「片道 最短」は、どの曜日を選んでも水曜に、朝 8 時より後に家を出て午前の内科の受付に間に合う便での片道の時間（地区ごとの表示と同じ数え方）。水曜の午前に内科の受付が無い病院には出していません。");
  if (state.comp) parts.push("並びは判定の順（◎・乗換・○・△・× …）で、同じ判定の中は家から近い順です。");   // 住民役「並び順の説明が無い」（11/23）
  // 見直し役「内科が無いのかデータ欠けか分からない」（11/23）
  if (state.comp && state.base.hospitals.some((h, i) => judge(h, i).kind === "受付なし")) parts.push(`「受付時間の情報なし」は、医療情報ネットにその曜日${state.dept ? "・科" : ""}の外来受付の報告が無い病院です（その科が無いのか、報告が無いだけかは分かりません）。`);
  if (state.nearFrom) keep.push(`家は「${esc(state.nearFrom.name)}」の近くに仮に置いています。「本当の家からは」の時刻は、本当の家からここまで歩く約 ${state.nearFrom.walk} 分を引いたものです。`);
  const was = el.querySelector("details")?.open;   // 描き直しても、開いていたら開いたまま
  el.innerHTML = keep.map((x) => `<p>${x}</p>`).join("") +
    (parts.length ? `<details class="more-opts"${was ? " open" : ""}><summary>並び方と言葉の説明</summary><p>${parts.join("<br>")}</p></details>` : "");
  el.hidden = parts.length + keep.length === 0;
}
function burdenText(h) {
  // 時刻を決めた行（「15:00 に家を出ると…」）には朝の片道の最短を並べない（読み違えるので、一日で見るときだけ。11/22 夜）
  if (!burdenOn() || state.t !== null) return "";
  // 出さない病院にも理由を書く（11/22 深夜、見直し役「一部だけ片道 最短が出ない理由が分からない」）。地区ごとの表示と同じく水曜の午前の内科の受付で数える
  // 説明は一覧の上に 1 回だけ書く（listNote。11/23、一覧の 1 行が長いと見直し役 3 本）。出さない病院の理由もそこに書く
  if (!state.bt.has(h.id)) return "";
  const [, E] = state.burden.hospitals.find(([id]) => id === h.id);
  if (E === null) return "";
  const v = state.bt.get(h.id);
  if (v === 0) return "";
  // 分は切り上げ（「30 分以内」の数と食い違わないように。四捨五入だと 30 分 10 秒が「約 30 分」で 30 分以内に数えない）
  return v === null ? "・片道 最短 なし（8 時より後に出て午前の受付に間に合う便が無い）" : `・片道 最短 約 ${Math.ceil(v / 60)} 分`;
}

// 病院に着いてから、帰りの最終便に乗るために病院を出る時刻まで
const stayText = (arrive, leave, pre) => (arrive !== null && leave !== null && leave > arrive ? `${pre}着いてから帰りの最終便まで ${hours(leave - arrive)}` : "");
const noHomeStop = () => !!state.comp && state.comp.stops.length === 0;
// いちばん近い停留所（名前と直線の m）。時刻表の全部の標柱（tt.json、県内 2,253）の緯度経度から測る
function nearestStopTo(lat, lon) {
  let best = null;
  for (const [name, slat, slon] of state.tt.stops) {
    const m = distM(lat, lon, slat, slon);
    if (best === null || m < best[1]) best = [name, m, slat, slon];
  }
  return best;
}
const nearestStop = (h) => nearestStopTo(h.lat, h.lon);
const hours = (s) => `${Math.floor(s / 3600)} 時間${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} 分` : ""}`;
const windowsText = (h) => {
  const ws = windowsFor(h, state.day, state.dept);
  return ws.length ? `受付 ${ws.map((w) => `${w[0]}〜${w[1]}`).join("・")}` : "";
};

// ---------- 病院を開く ----------
function openHospital(id, fromMap) {
  const d = document.querySelector(`#list details[data-id="${id}"]`);
  if (!d) return;
  if (!d.open) d.open = true; else { selectHospital(id); fillBody(id); }
  // 11/21 まで block: "nearest" で、スマホでは説明が画面の下に隠れていた。病院の名前を画面の上に出す
  if (fromMap) d.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// 「地図で見る」（11/21）：開いた病院の道のりの線（無ければ病院と家）が入るように地図を寄せ、スマホでは地図までスクロールする。
// スマホでは地図の左下に「説明に戻る」を出す（地図と説明が 1 万 px ほど離れることがあるので）
// 線は経路の形を読んでから描く（drawRoute は非同期、11/22）ので、描き終わるのを待ってから寄せる
async function showOnMap(id) {
  const h = state.base.hospitals.find((x) => x.id === id);
  if (state.sel !== id) { selectHospital(id); await fillBody(id); }
  if (state.routeP) await state.routeP.catch(() => {});
  if (state.sel !== id) return;
  const pts = noPos(h) ? [] : [[h.lat, h.lon]];
  if (state.home) pts.push([state.home.lat, state.home.lon]);
  if (!pts.length) return;
  layers.route.eachLayer((l) => { if (l.getLatLngs) pts.push(...l.getLatLngs()); });
  map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
  showMapOnPhone();
}
const backCtl = L.control({ position: "bottomleft" });
backCtl.onAdd = () => {
  const b = L.DomUtil.create("button", "back-to-detail");
  b.type = "button";
  b.hidden = true;
  L.DomEvent.disableClickPropagation(b);
  b.addEventListener("click", () => {
    const d = document.querySelector(`#list details[data-id="${state.sel}"]`);
    d?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
  return b;
};
backCtl.addTo(map);
function updateBack() {
  const b = backCtl.getContainer();
  const h = state.sel && state.base.hospitals.find((x) => x.id === state.sel);
  b.hidden = !h || state.view === "area";   // 地区ごとの表示では出さない（11/23、切り替えた後も地図に残っていた）
  b.textContent = "↓ 病院の説明に戻る";
  if (h) b.setAttribute("aria-label", `${h.name}の説明に戻る`);
}

// 開いた病院を選ぶ（地図の線は最後に開いた 1 件だけ）。前に開いたものは閉じない（modern-web-guidance の accordion：排他にしない）
function selectHospital(id) {
  state.sel = id;
  restyle();
}

async function loadDetail(id) {
  if (!state.detail.has(id)) state.detail.set(id, fetch(`data/h/${id}.json`).then((r) => r.json()));
  return state.detail.get(id);
}

async function fillBody(id) {
  const { base } = state;
  const i = base.hospitals.findIndex((h) => h.id === id);
  const h = base.hospitals[i];
  const el = document.querySelector(`[data-body="${id}"]`);
  const j = judge(h, i);
  const r = rOf(i);
  const addr = `<p class="small">${esc(h.address)}${h.url ? `　<a href="${esc(h.url)}" target="_blank" rel="noopener">病院の案内ページ</a>` : ""}</p>` +
    (PART && r ? `<p class="small caution">${esc(state.base.city_name)}は時刻表データが一部だけです。ここで「無い」「見つからない」と出る便も、データに無いバスで行けることがあります。</p>` : "");
  // 病院の情報（公表）と Google マップは、道のりの後に置く（11/22 深夜、住民役「乗る停留所と時刻が救急車の件数や料金の下にある」）
  const pub = publicInfoHtml(h) + gmapsHtml(h);
  // 家が無いとき（地図で病院の印を押したときなど）は、先頭で家を先に決めるよう促し、探す欄へ戻るボタンを出す（11/28 回 6 の F8）
  const needHome = !state.comp ? `<p class="need-home"><b>先に家の場所を決めてください。</b>家が決まると、この病院へ行き帰りするバスを調べます。` +
    ` <button type="button" class="link-btn" data-tofind>家の場所を探す欄へ ↑</button></p>` : "";
  if (!r || noHomeStop() || ["受付なし", "歩いて行ける", "停留所が遠い", "受付は終わり", "位置の情報なし"].includes(j.kind)) {
    el.innerHTML = needHome + addr + (j.kind === "位置の情報なし" ? `<p>医療情報ネットに病院の位置が無いため、バスで行き来できるかを判定していません。</p>` : "") + pub + (j.windows.length ? `<p>受付：${j.windows.map(({ w }) => `${w[0]}〜${w[1]}`).join("・")}</p>` : "") +
      (!r && j.kind !== "位置の情報なし" ? `<p>家の場所を選ぶと、行きと帰りのバスを調べます。</p>` : "") +
      (r && noHomeStop() && j.kind === "行けない" ? (PART ? `<p>家の近く（${base.assumptions.home_m}m 以内）に時刻表データのバス停・電停が無いので、この地図では行き来を調べられません。家の場所が違うときは、地図を押して直してください。</p>`
        : `<p>家の近く（${base.assumptions.home_m}m 以内）にバス停・電停が無いので、バスでは行き来できません。家の場所が違うときは、地図を押して直してください。</p>`) : "");
    if (state.sel === id) layers.route.clearLayers();
    return;
  }
  el.innerHTML = addr + (KUMA ? "<p>道のりを計算しています…</p>" : "<p>道のりを読み込んでいます…</p>");
  // 熊本市（試し）は道のりの表（data/h）が無く、時刻表から出す（数百 ms かかるので、先に「計算しています…」を描かせる）
  const det = KUMA ? null : await loadDetail(id);
  if (KUMA) await new Promise((res) => setTimeout(res, 30));
  if (!el.isConnected) return;
  const a = base.assumptions;
  const hs = state.comp.stops;
  const T = state.tt;
  const best = j.best;
  const one = best && best.v === "乗り換えなしで往復";   // 乗り換えなしで往復なら、例も乗り換えなしの便
  const ok = best && best.v !== "行けない";
  let goDraw = null, backDraw = null;
  let html = answerHtml(h, j, r) + addr, goHtml = "", arr = null;
  if (state.t !== null) {
    // 家を出る時刻を決めたとき：その時刻に出て最も早く着く便と、乗り換えなしで最も早く着く便。家を出る時刻は、その便に間に合う最も遅い時刻
    // 見出しは「15:00 より後の最初の便」（11/28 回 6 の F3。「15:00 に家を出ると」の下に「家を 16:00 に出る」が並び、矛盾して読めた）
    goHtml += `<h3>行き（${fmt(state.t)} より後の最初の便）</h3>`;
    if (r.a === null) goHtml += `<p>その日のうちに病院に着くバスがありません。</p>`;
    else {
      const o = latestLeave(T, h, hs, state.t, r.a, T.slack);
      const o1 = r.a1 === null ? null : latestLeave(T, h, hs, state.t, r.a1, NO_TRANSFER);
      const same = o && o1 && o.rides === 1 && o.leave === o1.leave && o.arrive === o1.arrive;
      const opts = (one ? [o1, same ? null : o] : [o, same ? null : o1]).filter(Boolean);
      // 線を描くときも便の番号は tt.json の並び（src: "tt"）。11/22 深夜まで src を渡さず、base の並びで経路の形を引いて
      // 直線に戻る区間があった（見比べの見直し役が「同じ路線が行きだけ山を直線で横切る」と挙げた）
      goDraw = opts[0] ? { ...opts[0], src: "tt" } : null;
      arr = opts[0] ? opts[0].arrive : null;
      for (const x of opts) goHtml += optionHtml("go", { t: x.leave, rides: x.rides, stop: x.stop, walk: x.walk, legs: x.legs, arrive: x.arrive, src: "tt" }, h, x === opts[0], true);
      if (ok && opts.length) {
        const wait = hm(best.w[0]) - (one ? r.a1 : r.a);
        if (wait > 0) goHtml += `<p class="small">受付の始まり（${best.w[0]}）まで、病院で約 ${wait >= 3600 ? hours(wait) : `${minutes(wait)} 分`}待ちます。</p>`;
      }
    }
    if (ok) {
      const g = (one ? r.go1 : r.go)[best.w[1]];
      if (g !== null && g >= state.t) goHtml += `<p class="small">受付 〜${best.w[1]} に${one ? "乗り換えなしで" : ""}間に合うには、遅くとも家を ${fmt(g)} に出ます。</p>`;
    }
  }
  html += `<h3>受付の枠（${state.date ? mdw(state.date) : `${state.day}曜日`}${state.dept ? "・" + esc(state.dept) : ""}）</h3><ul class="wins">` +
    j.windows.map(({ w, v }) => `<li>${badge(v)}<span>${w[0]}〜${w[1]}　${v}` +
      (state.dept ? "" : `<span class="small">　（${esc(w[2].slice(0, 4).join("・"))}${w[2].length > 4 ? ` ほか ${w[2].length - 4} 科` : ""}）</span>`) +
      `</span></li>`).join("") + "</ul>";
  html += goHtml;

  // 通院の例（11/22 深夜、site/now.js の exampleVisit）：行きは受付の始まりまでに着く便、帰りは判定と同じ時間（◎・乗 3 時間、○ 1 時間）
  // 病院にいたあとに家に最も早く着く便。今までの「受付の締めに間に合う最も遅い便」と「帰りの最終」は、下に畳んで残す
  // 行きは、受付の終わりまでに着ける最も少ない乗る回数までの便に限る（11/23、表 data/h の go の最少。now.js の exampleVisit）
  const goOptsEnd = !KUMA && state.t === null && ok ? bestByRides(det.go[best.w[1]] || {}, hs, a.max_rides, true) : [];
  // 熊本市（試し）は表が無いので、同じ最少の乗る回数を時刻表から出す（now.js の fewestRides。高知市の表と家 150 の全組で
  // 食い違い 0 を確かめてから使う、tests/js_kmin_check.mjs）
  const kMin = !KUMA ? (goOptsEnd.length ? goOptsEnd[0].rides : null)
    : state.t === null && ok ? fewestRides(T, h, hs, hm(best.w[1]), T.slack, a.max_rides) : null;
  const ex = ok ? exampleVisit(T, a, h, hs, best.v, best.w, one ? r.a1 : r.a, state.t, one, kMin) : null;
  // 高知市で、受付の締めに間に合う最も遅い便・帰りの最終便（乗る回数ごとの案）があるときは、地図にはそれを描き、通院の例は描かない
  // （11/28 回 7 の R3、見直し役「地図の線の時刻（例の 7:40）がカードの答え（11:18）と食い違って見える」）。熊本市・全国の束は今までどおり例を描く
  const latestGo = !KUMA && state.t === null && ok ? (one ? goOptsEnd.find((o) => o.rides === 1) : goOptsEnd[goOptsEnd.length - 1]) || null : null;
  const backOpts = KUMA ? [] : bestByRides(det.back || {}, hs, a.max_rides, false);
  const lastBack = (one ? backOpts.find((o) => o.rides === 1) : backOpts[backOpts.length - 1]) || null;
  const stayH = best ? (best.v === "滞在が短ければ" ? a.stay_short_s : a.stay_long_s) / 3600 : 0;
  const start = best ? hm(best.w[0]) : 0;
  let exHtml = "", howHtml = "";   // howHtml：畳んだ「この例の決め方」。締めの近くの注意の後に置く
  if (ex && ex.back && (state.t !== null || ex.go)) {
    if (state.t === null) {
      arr = ex.go.arrive;
      exHtml += `<h3>通院の例 <span class="small h-cond">（${ex.late ? `受付の始まり ${best.w[0]} の後に着く便で行き` : arr <= start ? `受付の始まり ${best.w[0]} までに着き` : ex.k !== null && !one ? "乗る回数の少ない便でいちばん早く着き" : "いちばん早く着く便で行き"}、${stayH} 時間いて帰る）</span></h3>`;
      if (ex.late) exHtml += `<p class="small">受付の始まりまでに着く便だと、病院で 1 時間以上待つため、その後の便にしています。</p>`;
      const exGo = { t: ex.go.leave, rides: ex.go.rides, stop: ex.go.stop, walk: ex.go.walk, legs: ex.go.legs, arrive: ex.go.arrive, src: "tt" };
      if (!latestGo) goDraw = exGo;
      exHtml += optionHtml("go", exGo, h, !latestGo, true);
      if (start - arr >= 20 * 60) exHtml += `<p class="small">受付の始まり（${best.w[0]}）まで、病院で約 ${start - arr >= 3600 ? hours(start - arr) : `${minutes(start - arr)} 分`}待ちます。</p>`;
    } else exHtml += `<h3>帰り（病院に ${stayH} 時間いたあと）</h3>`;
    if (!lastBack) backDraw = ex.back;
    exHtml += optionHtml("back", ex.back, h, !lastBack, true);
    // 待ちと、仮の家から本当の家を出る時刻は出したまま。例の決め方の説明は畳む（11/25）
    if (ex.back.t - ex.X >= 20 * 60) exHtml += `<p class="small">${stayH} 時間いたあと（${fmt(ex.X)}）から帰りの便まで、病院で約 ${ex.back.t - ex.X >= 3600 ? hours(ex.back.t - ex.X) : `${minutes(ex.back.t - ex.X)} 分`}待ちます。</p>`;
    if (state.nearFrom && ex.go) exHtml += `<p class="small">家は「${esc(state.nearFrom.name)}」の近くに仮に置いています。本当の家からは約 ${state.nearFrom.walk} 分歩くので、本当の家を出るのは ${fmt(ex.go.leave - state.nearFrom.walk * 60)} ごろです。</p>`;
    howHtml = `<details class="more-opts"><summary>この例の決め方</summary><p class="small">${arr < start ? `受付の始まり（${best.w[0]}）` : `病院に着いた ${fmt(arr)} `}から ${stayH} 時間いて、${fmt(ex.X)} より後に病院を出る便です。帰りの最終は ${fmt(one ? r.d1 : r.d)} に病院を出る便です。` +
      (state.t === null ? `一覧の「遅くとも家を ${fmt((one ? r.go1 : r.go)[best.w[1]])} に出る」は、受付の締めに間に合う最後の時刻です${KUMA ? "" : "（上の「受付の締めに間に合う最も遅い便」）"}。` : "") + `</p></details>`;
  }
  // 受付の締めの近くにしか着けないとき（最も早い便で、締めの 10 分前より後。10 分は 11/22 深夜に結果を見る前に決めた）。
  // 高知市で通院の例を畳むときも、この注意は畳みの外に出す（tightHtml、11/28 回 7 の R7）
  let tightHtml = "";
  if (ok) {
    const m = hm(best.w[1]) - (one ? r.a1 : r.a);
    if (m < TIGHT_S) tightHtml = `<p class="small caution">${state.t === null ? "最も早い便でも、" : ""}${marginText(one ? r.a1 : r.a, best.w[1])}（〜${best.w[1]}）です。バスが遅れると間に合わないことがあります。</p>`;
  }
  const exHead = exHtml.match(/^<h3>(.*?)<\/h3>/);   // 畳むときは、例の見出しを畳みの見出しにする
  exHtml += (KUMA ? tightHtml : "") + howHtml;

  // 受付の締めに間に合う最も遅い便と、帰りの最終（乗る回数ごと）。通院の例があれば畳む
  let more = "";
  if (KUMA) {
    // 熊本市（試し）：乗る回数ごとの案（data/h の表）は出さない（決め事の B4・B5）。△（片道だけ）は、通院の例の行きと、
    // 帰りの最終便（d に病院を出る便。now.js の earliestReturn、d に出ると便があることは高知で確かめた）を 1 本ずつ
    if (ok && !(ex && ex.back) && best.v === "片道だけ") {
      if (state.t === null && ex && ex.go) {
        goDraw = { t: ex.go.leave, rides: ex.go.rides, stop: ex.go.stop, walk: ex.go.walk, legs: ex.go.legs, arrive: ex.go.arrive, src: "tt" };
        more += `<h3>行き（${ex.go.arrive <= start ? `受付の始まり ${best.w[0]} までに着く便` : "いちばん早く着く便"}）</h3>` + optionHtml("go", goDraw, h, true, true);
        const wait = start - ex.go.arrive;
        if (wait >= 20 * 60) more += `<p class="small">受付の始まり（${best.w[0]}）まで、病院で約 ${wait >= 3600 ? hours(wait) : `${minutes(wait)} 分`}待ちます。</p>`;
      }
      const lb = r.d === null ? null : earliestReturn(T, h, hs, r.d, T.slack, a.end_of_day_s);
      more += `<h3>帰り（病院を出る最後の便）</h3>`;
      if (lb) { backDraw = lb; more += optionHtml("back", lb, h, true, true); }
      const from = state.t === null ? (ex && ex.go ? Math.max(ex.go.arrive, start) : null) : Math.max(r.a, start);
      more += `<p class="small">${r.d === null ? "その日のうちに家の近くへ帰るバスがありません。"
        : `帰りの最終は ${fmt(r.d)} に病院を出る便です。${from !== null ? `${from > start ? `病院に着いた ${fmt(from)} ` : `受付の始まり（${best.w[0]}）`}から ${a.stay_short_s / 3600} 時間いると、この便に間に合いません。` : ""}`}</p>`;
    }
  } else {
  if (state.t === null && ok) {
    const end = best.w[1];
    const goOpts = goOptsEnd;
    if (!goDraw) goDraw = latestGo;
    more += `<h3>行き（受付 〜${end} に間に合う最も遅い便）</h3>`;
    if (goOpts.length === 0) more += `<p>乗り換え ${a.max_rides - 1} 回までの道のりはありません。</p>`;
    for (const o of goOpts) more += optionHtml("go", o, h, o === goDraw);
    const goAll = r.go[end];
    if (goOpts.length && goAll !== null && goAll > goOpts[goOpts.length - 1].t) {
      more += `<p class="small">乗り換えを ${a.max_rides} 回以上すれば、家を ${fmt(goAll)} まで遅らせられます。</p>`;
    }
  }
  if (!backDraw) backDraw = lastBack;
  more += `<h3>帰り（病院を出る最後の便）</h3>`;
  if (backOpts.length === 0) more += `<p>その日のうちに家の近くへ帰るバスがありません（乗り換え ${a.max_rides - 1} 回まで）。</p>`;
  for (const o of backOpts) more += optionHtml("back", o, h, o === backDraw);
  if (backOpts.length && r.d !== null && r.d > backOpts[backOpts.length - 1].t) {
    more += `<p class="small">乗り換えを ${a.max_rides} 回以上すれば、${fmt(r.d)} まで病院にいられます。</p>`;
  }
  }
  const since = state.t === null ? "その日に" : `${fmt(state.t)} に家を出て`;
  more += `<p class="small">${since}最も早く着けるのは ${fmt(r.a)}、病院を出て帰れる最後は ${fmt(r.d)}。` +
    `乗り換えなしだけなら、${r.a1 === null ? "着く便はありません" : `最も早く着くのは ${fmt(r.a1)}`}、` +
    `${r.d1 === null ? "帰る便はありません" : `帰れる最後は ${fmt(r.d1)}`}。</p>`;
  // 高知市：最も遅い便・帰りの最終便は初めから開いて、通院の例の上に置く（11/28 回 6 の F3、答えの時刻が畳みの奥にあった）。熊本市・全国の束は今までの並び
  // 11/28 回 7（R7、家族役「開いた中が長く 2 院目が遠い」）：高知市の通院の例は畳む（答えの枠・最も遅い便・帰りの最終便・締めの近くの注意は出したまま）
  const exFold = exHtml && ex && ex.back
    ? `<details class="more-opts ex-d"><summary>${exHead ? exHead[1].replace(/<span class="small h-cond">/, '<span class="h-cond">') : "通院の例"}</summary>${exHtml.replace(/^<h3>.*?<\/h3>/, "")}</details>` : exHtml;
  html += KUMA ? exHtml + more
    : tightHtml + (exHtml && ex.back ? `<details class="more-opts" open><summary>受付の締めに間に合う最も遅い便・帰りの最終便</summary>${more}</details>` : more) + exFold;
  html += pub;
  // 「出かける前に確かめて」は出したまま、時刻と地図の線の仕組みは畳む（11/25）
  const before = `出かける前に、時刻表と病院の受付時間（初診は受付の終わりが早いことがあります）を確かめてください。`;
  if (KUMA) html += `<p class="small">${ttChecked() ? `時刻は時刻表データからの自動計算です（事業者の Web の時刻表と ${ttChecked()[0]} 区間を照らし、照らせた区間はすべて同じでした）。` : "時刻は時刻表データからの自動計算で、事業者の時刻表との照合はしていません。"}${before}</p>` +
    `<details class="more-opts"><summary>時刻と地図の線について</summary><p class="small">時刻は ${ymd(base.day)}（${esc(base.weekday_of_day)}）の時刻表データで計算しています（${esc(base.weekday_rule.text)}）。` +
    `地図の線（青が行き、紫が帰り）は、乗る区間を便が停まる停留所の順に直線で結んだものです（${esc(CITY_NAME)}は経路の形のデータを入れていません）。歩く所は点線です。</p></details>`;
  else html += `<p class="small">${before}</p>` +
    `<details class="more-opts"><summary>時刻と地図の線について</summary><p class="small">時刻は平日の時刻表データで計算しています（月〜金は同じ便。データの代表の日は ${ymd(base.day)}（${esc(base.weekday_of_day)}）で、同じ便が走る日だけ日付を選べます）。地図の線（青が行き、紫が帰り）は、乗る区間をバスや電車の通る道（時刻表データの経路の形）で描いています。経路の形が使えない区間は乗る所と降りる所を直線で結び、歩く所は点線です。</p></details>`;
  el.innerHTML = html;
  if (state.sel === id) state.routeP = drawRoute(h, goDraw, backDraw);
}

// 病院を開いた中の先頭の答え（11/28 回 6 の F3、見直し役 3 本「遅くとも出る時刻と最終便が畳みの奥、例の時刻が先に目立つ」）。
// 値は一覧の行（subline）と同じ：乗り換えなしで往復は乗り換えなしの値、片道だけは行きだけ、行けない・停留所なしは出さない
function answerHtml(h, j, r) {
  if (!r || !j.best || noHomeStop() || !VERDICTS5.includes(j.kind) || j.kind === "行けない") return "";
  const w = j.best.w;
  const one = j.kind === "乗り換えなしで往復";
  const [a, d] = one ? [r.a1, r.d1] : [r.a, r.d];
  const lines = [];
  if (state.t !== null) {
    if (a !== null) lines.push(`${fmt(state.t)} に家を出ると、病院に <b>${fmt(a)}</b> に着く（受付 〜${w[1]}）`);
  } else {
    const go = (one ? r.go1 : r.go)[w[1]];
    const real = state.nearFrom && go !== null ? `（本当の家からは ${fmt(go - state.nearFrom.walk * 60)} ごろ）` : "";
    if (go !== null) lines.push(`遅くとも家を <b>${fmt(go)}</b> に出る${real}（受付の締め ${w[1]} に${one ? "乗り換えなしで" : ""}間に合う最後）`);
  }
  if (j.kind !== "片道だけ" && d !== null) lines.push(`帰りの最終は、病院を <b>${fmt(d)}</b> に出る便${one ? "（乗り換えなし）" : ""}`);
  return lines.length ? `<div class="answer">${lines.map((x) => `<p>${x}</p>`).join("")}</div>` : "";
}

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

// fold が真なら、番号つきの乗り方の手順を <details> に畳む（11/25、「文字が多くてびっくりする」と言われた）。要約の 1 行・線の見本・
// 乗り換えの長い待ちは畳まずに出す（読む人の動きが変わるので）
function optionHtml(dir, o, h, drawn, fold) {
  const S = state.tt.stops;   // 先頭は base.json の stops と同じ並び（h/<ID>.json の道のりもそのまま引ける）
  const legs = rideSpan(o.legs);
  const n = legs.filter((l) => l.length === 5).length;
  const tag = n === 1 ? "乗り換えなし" : `乗り換え ${n - 1} 回`;
  const items = [];
  if (dir === "go") {
    const first = legs[0][0];
    items.push(`家から「${esc(S[first][0])}」まで歩いて約 ${minutes(first === o.stop ? o.walk : homeWalk(first))} 分`);
  } else {
    const first = legs[0][0];
    items.push(`病院から「${esc(S[first][0])}」まで歩いて約 ${minutes(hospWalk(h, first))} 分`);
  }
  // 乗り換えの待ちが長いときは、その手前に「約 N 分待ちます」を出す（11/22 夜、2 時間待つ道のりも往復できる扱いで、
  // 手順からは待ちが読めなかった。判定は変えない）
  let at = null;
  const waits = [];
  for (const l of legs) {
    if (l.length === 5) {
      if (at !== null && l[2] - at >= 20 * 60) waits.push(`「${esc(S[l[0]][0])}」で約 ${l[2] - at >= 3600 ? hours(l[2] - at) : `${minutes(l[2] - at)} 分`}`);
      if (at !== null && l[2] - at >= 20 * 60) items.push(`<span class="wait">「${esc(S[l[0]][0])}」で約 ${l[2] - at >= 3600 ? hours(l[2] - at) : `${minutes(l[2] - at)} 分`}待ちます</span>`);
      items.push(`<span class="line">「${esc(S[l[0]][0])}」${fmt(l[2])} 発 → 「${esc(S[l[1]][0])}」${fmt(l[3])} 着</span><br>${esc(rideName(l[4], o.src))}`);
      at = l[3];
    } else {
      if (at !== null) at += l[2];
      items.push(S[l[0]][0] === S[l[1]][0]
        ? `「${esc(S[l[0]][0])}」の別の乗り場へ歩いて約 ${minutes(l[2])} 分`
        : `「${esc(S[l[0]][0])}」から「${esc(S[l[1]][0])}」へ歩いて約 ${minutes(l[2])} 分`);
    }
  }
  const last = legs[legs.length - 1][1];
  if (dir === "go") items.push(`「${esc(S[last][0])}」から病院まで歩いて約 ${minutes(hospWalk(h, last))} 分`);
  else items.push(`「${esc(S[last][0])}」から家まで歩いて約 ${minutes(homeWalk(last))} 分`);
  const head = (dir === "go" ? `${tag}：家を ${fmt(o.t)} に出る・病院に ${fmt(goArrive(h, o))} 着`
    : `${tag}：病院を ${fmt(o.t)} に出る${o.home !== undefined ? `・家に ${fmt(o.home)} 着` : ""}`) +
    (drawn ? `<span class="drawn ${dir}">地図に${dir === "go" ? "青" : "紫"}の線で表示</span>` : "");   // 押せる札に見えないよう、線の見本と文字だけ（11/21）
  const ol = `<ol class="legs">${items.map((x) => `<li>${x}</li>`).join("")}</ol>`;
  if (!fold) return `<div class="opt"><div class="head">${head}</div>${ol}</div>`;
  return `<div class="opt"><div class="head">${head}</div>` +
    (waits.length ? `<p class="small"><span class="wait">途中、${waits.join("、")}待ちます。</span></p>` : "") +
    `<details class="more-opts legs-d"><summary>乗り方を見る（${items.length} 段）</summary>${ol}</details></div>`;
}

function homeWalk(stopIdx) {
  const s = state.comp.stops.find(([, i]) => i === stopIdx);
  if (s) return s[2];
  const [, lat, lon] = state.tt.stops[stopIdx];   // 家から 500m より遠い停留所（端の歩きを除いたとき）は緯度経度から測る
  return walkSec(distM(state.home.lat, state.home.lon, lat, lon), state.base.assumptions);
}

// 乗る区間は時刻表データの経路の形で描く（11/22、shape.js。形が使えない区間は直線）。歩く区間は点線の直線
// 熊本市（試し）は経路の形（shapes.json）が無いので、乗る区間を、便が停まる停留所の順に直線で結ぶ（tt.json の区間をたどる）
const tripConns = new Map();
function stopChain(l) {
  const T = state.tt, S = T.stops;
  const [from, to, dep, arrT, tr] = l;
  if (!tripConns.has(tr)) {
    const xs = [];
    for (let i = 0; i < T.n; i++) if (T.trip[i] === tr) xs.push(i);
    tripConns.set(tr, xs);
  }
  const xs = tripConns.get(tr);
  const pts = [[S[from][1], S[from][2]]];
  let at = from, t = dep;
  const used = new Set();
  for (let guard = 0; guard < xs.length && !(at === to && t >= arrT); guard++) {
    const i = xs.find((k) => !used.has(k) && T.from[k] === at && T.dep[k] >= t);
    if (i === undefined) break;
    used.add(i);
    at = T.to[i]; t = T.arr[i];
    pts.push([S[at][1], S[at][2]]);
  }
  return at === to ? pts : [[S[from][1], S[from][2]], [S[to][1], S[to][2]]];   // たどれなければ乗る所と降りる所の直線
}

async function drawRoute(h, go, back) {
  const P = KUMA ? null : await loadShapes();
  if (state.sel !== h.id) return;
  layers.route.clearLayers();
  const S = state.tt.stops;
  const draw = (o, color, dash) => {
    if (!o) return;
    let prev = [state.home.lat, state.home.lon];
    const pts = [];
    for (const l of rideSpan(o.legs)) {
      const a = [S[l[0]][1], S[l[0]][2]], b = [S[l[1]][1], S[l[1]][2]];
      const cut = P && l.length === 5 ? cutLeg(P, S, l[0], l[1], l[4], o.src) : null;
      const line = KUMA && l.length === 5 ? stopChain(l) : cut ? [a, ...cut.pts, b] : [a, b];
      pts.push(...line);
      L.polyline(line, { color, weight: l.length === 5 ? 4 : 2, dashArray: l.length === 5 ? null : "3 5", opacity: 0.9, interactive: false }).addTo(layers.route);
      if (l.length === 5) {
        L.marker(a, { icon: L.divIcon({ className: "", html: `<span class="leg-label">${esc(S[l[0]][0])} ${fmt(l[2])}</span>`, iconSize: null, iconAnchor: [-6, 10] }), interactive: false }).addTo(layers.route);
      }
      prev = b;
    }
    return pts;
  };
  const pts = [...(draw(go, "#1f5fbf") || []), ...(draw(back, "#7a3fb0") || [])];
  if (pts.length) {
    pts.push([state.home.lat, state.home.lon], [h.lat, h.lon]);
    map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
  }
}

// ---------- 地区ごとの通いやすさ（11/22） ----------
// 250m の地域メッシュごとに、朝 8 時より後に家（メッシュの中心）を出て、水曜の内科の最初の受付（終わりが 12:00 より後なら 12:00）に
// 間に合い、片道 30 分（または 60 分）以内に着ける病院の数を塗る。作るのは scripts/area_tables.py。段の境と 30 分は色を塗る前に決めた
// （docs/地区の見方.md）。色は 1 色の濃淡（明るい表示と暗い表示で別の並び。dataviz の検査で隣の段の明るさの差と背景との差を確かめた）
// 段の並び（0 院 … 40 院以上）に対して、通える病院が少ない地区ほど目立つ色（明るい表示では濃く、暗い表示では明るく）。
// 11/22 夜に向きを逆にした（多いほど濃いと、取り残された地区が淡くなって目立たない、と見直し役 2 本）
const AREA_RAMP = {
  light: ["#082850", "#104281", "#1c5cab", "#2a78d6", "#5598e7", "#86b6ef"],
  dark: ["#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95"],
};
const AREA_CLASSES = [["0 院", 0, 0], ["1〜9 院", 1, 9], ["10〜19 院", 10, 19], ["20〜29 院", 20, 29], ["30〜39 院", 30, 39], ["40 院以上", 40, Infinity]];
const AREA_COL = { 30: 5, 45: 6, 60: 7 };   // area.json の cells の列：[番号, 緯度, 経度, 住所の点, 停留所なし, c30, c45, c60, 人口, 65 歳以上, 75 歳以上]
const darkMQ = matchMedia("(prefers-color-scheme: dark)");
const area = { data: null, layer: null, L: 30 };
const areaClass = (c) => AREA_CLASSES.findIndex(([, lo, hi]) => lo <= c && c <= hi);
const areaColor = (k) => AREA_RAMP[darkMQ.matches ? "dark" : "light"][k];
// 地区の色の層の濃さ（11/25：0.72 では中心部の地名・駅・道が読めなかった。凡例の色見本も同じ濃さで出す。停留所が無い地区の橙は 0.6 のまま）
const AREA_OPACITY = 0.55;
const NOSTOP_COLOR = () => (darkMQ.matches ? "#d95926" : "#eb6834");
const pct = (x) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;

function setupArea() {
  document.querySelectorAll('input[name="view"]').forEach((r) => r.addEventListener("change", (e) => setView(e.target.value)));
  document.querySelectorAll('input[name="areaL"]').forEach((r) => r.addEventListener("change", (e) => { area.L = Number(e.target.value); drawArea(); fillArea(); }));
  darkMQ.addEventListener("change", () => { if (state.view === "area") { drawArea(); fillArea(); } });
  $("area-csv").addEventListener("click", saveAreaCsv);
  // 地区の吹き出しの「ここを家にして病院を見る」
  map.on("popupopen", (e) => {
    const b = e.popup.getElement()?.querySelector("[data-home]");
    if (b) b.addEventListener("click", () => {
      const [lat, lon] = b.dataset.home.split(",").map(Number);
      map.closePopup();
      document.querySelector('input[name="view"][value="hosp"]').checked = true;
      setView("hosp");
      setHome(lat, lon);
      showResult();
    });
  });
}

async function setView(v) {
  state.view = v;
  document.body.classList.toggle("view-area", v === "area");
  $("area").hidden = v !== "area";
  fillQuick();
  updateBack();
  for (const l of [layers.hosp, layers.route, layers.home]) {
    if (v === "area") map.removeLayer(l); else if (!map.hasLayer(l)) l.addTo(map);
  }
  if (v !== "area") { if (area.layer) map.removeLayer(area.layer); return; }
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
  drawArea();
  fillArea();
  const cs = area.data.cells;
  map.fitBounds(L.latLngBounds(cs.map((c) => [c[1], c[2]])), { padding: [10, 10] });
}

function drawArea() {
  if (!area.data) return;
  if (area.layer) map.removeLayer(area.layer);
  const col = AREA_COL[area.L];
  // tolerance：押した所が地区の縁から 6px 以内なら、その地区の吹き出しを出す（11/28 回 7 の R8、家族役「橙の地区を押しても何も出ない」。
  // 山あいの橙の地区は 1 マスずつ離れていて、地図を引いた縮尺では 10px ほどしかなく、押した所がマスの間に落ちていた）
  const renderer = L.canvas({ padding: 0.5, tolerance: 6 });
  const dLat = 1 / 960, dLon = 1 / 640;   // 4 分の 1 地域メッシュ：緯度 7.5 秒・経度 11.25 秒の半分
  const surface = darkMQ.matches ? "#1a1a19" : "#fcfcfb";
  const g = L.layerGroup();
  for (const c of area.data.cells) {
    const [, lat, lon, , nostop] = c;
    const style = nostop
      // 近くに停留所が無い地区は青の段と別の色（橙、dataviz の分類の 2 番）で塗る（11/23。灰色の薄い網では課題の本体がいちばん目立たない、と
      // 見直し役 3 本。青の 6 段のどれとも見分けられ、背景との差は 3:1 以上を検査で確かめた）。点線の縁は残す（色に頼らない手がかり）
      ? { renderer, color: darkMQ.matches ? "#f0a07c" : "#8a3a17", weight: 1, dashArray: "2 3", fillColor: NOSTOP_COLOR(), fillOpacity: 0.6 }
      : { renderer, color: surface, weight: 0.6, opacity: 0.8, fillColor: areaColor(areaClass(c[col])), fillOpacity: AREA_OPACITY };
    L.rectangle([[lat - dLat, lon - dLon], [lat + dLat, lon + dLon]], style).bindPopup(() => areaPopup(c)).addTo(g);
  }
  area.layer = g.addTo(map);
}

function areaPopup(c) {
  const [, lat, lon, , nostop, c30, , c60, pop, p65] = c;
  const n = area.data.hospitals_total;
  const people = `人口 ${pop} 人（65 歳以上 約 ${p65} 人、令和 2 年）`;
  const body = nostop
    ? `<b>この地区は、500m 以内にバス停・電停がありません</b>（地区の真ん中から測っています）。${c30 ? `歩いて行ける病院が ${c30} 院あります。` : ""}`
    : `朝 8 時より後に家を出て、内科の午前の受付に間に合い、<b>片道 30 分以内</b>に着ける病院：<b>${c30} 院</b>（60 分以内なら ${c60} 院、${n} 院中）`;
  return `<div class="area-pop"><p>${body}</p><p class="small">${people}。地区（250m 四方）の真ん中の位置で計算しています。` +
    `病院ごとの表示は「その日のうちに行って帰れるか」（片道の時間は問わない）なので、印の数はこの数と違います。</p>` +
    `<button type="button" data-home="${lat},${lon}">ここを家にして病院を見る</button></div>`;
}

function fillArea() {
  if (!area.data) return;
  const cs = area.data.cells, col = AREA_COL[area.L];
  const sum = (f, w) => cs.reduce((t, c) => t + (f(c) ? c[w] : 0), 0);
  const P = sum(() => true, 8), P65 = sum(() => true, 9);
  const ns = (w) => sum((c) => c[4], w);
  const low = (w) => sum((c) => c[col] <= 9, w);
  const none = (w) => sum((c) => c[col] === 0, w);
  $("area-lead").innerHTML =
    `高知市の 65 歳以上 約 ${Math.round(P65 / 1000) / 10} 万人のうち <b>${pct(none(9) / P65)}</b> は、朝 8 時より後に家を出て片道 ${area.L} 分以内に着ける内科の病院が 1 院も無い地区に住んでいます（そのうち家から 500m 以内にバス停・電停が無い地区が ${pct(sum((c) => c[col] === 0 && c[4], 9) / P65)}。停留所が無い地区は全部で ${pct(ns(9) / P65)} で、歩いて行ける病院がある所は 0 院に入りません）。` +
    `9 院以下まで広げると <b>${pct(low(9) / P65)}</b> です。地区を押すと数が出ます。`;
  const rows = AREA_CLASSES.map(([name, lo, hi], k) => {
    const f = (c) => !c[4] && lo <= c[col] && c[col] <= hi;
    return `<li><span class="sw" style="background:${areaColor(k)};opacity:${AREA_OPACITY}" aria-hidden="true"></span><span><b>${name}</b>　人口の ${pct(sum(f, 8) / P)}（65 歳以上の ${pct(sum(f, 9) / P65)}）</span></li>`;
  });
  rows.push(`<li><span class="sw nostop" aria-hidden="true"></span><span><b>近くにバス停・電停が無い</b>（500m 以内）　人口の ${pct(ns(8) / P)}（65 歳以上の ${pct(ns(9) / P65)}）</span></li>`);
  $("area-legend").innerHTML = rows.join("");
  $("area-note").innerHTML =
    `色が${darkMQ.matches ? "明るい" : "濃い"}地区ほど、通える病院が少ない地区です。` +
    `片道 ${area.L} 分以内に着ける、水曜に内科の受付がある病院の数（${area.data.hospitals_total} 院中。歩いて行ける病院も数える）。` +
    `受付は内科の最初の枠で、終わりが 12:00 より後なら 12:00 まで。帰りのバスは数に入れていません（11/21 の計測では、停留所の周りの 450 か所・片道 45 分で「着いて 3 時間後に帰れる」を足しても足さなくても、家ごとの数の相関係数は 1.00 でした。今の決まりと 30 分では数え直していません）。` +
    `片道の時間は家から病院の入口までで、家を出る時刻をバスに合わせたときの値です（最初の停留所で待つ時間はほぼ入らず、乗り換えの待ちは入ります）。` +
    `地区は 250m 四方の地域メッシュで、人の住む（国勢調査で人口のある）地区だけを塗っています。同じ地区でも、家の場所で数は変わります。` +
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
  const el = $("headline");
  // 11/28 回 7（R2、見直し役・家族役「PC の最初の画面に冒頭の数字と『地図に出すもの』が無い」）：PC では 1 文目と「地区ごとに見る」だけを出し、
  // 2 文目からは「続きを読む」で開く（.hl-rest、style.css）。文と数は変えない。スマホは今までどおり全部出す
  el.innerHTML = `<span class="hl-lead">高知市の 65 歳以上 約 ${Math.round(P65 / 1000) / 10} 万人のうち <b>${pct(none / P65)}（約 ${(Math.round(none / 100) * 100).toLocaleString("ja-JP")} 人）</b>は、朝 8 時より後に家を出て片道 30 分以内に着ける内科の病院が 1 院も無い地区に住んでいます。</span>` +
    `<span class="hl-rest" id="hl-rest">そのうち ${pct(noneNs / P65)} は家から 500m 以内にバス停・電停が無い地区、${pct((none - noneNs) / P65)} は停留所があっても 30 分以内に着ける便が無い地区です。` +
    // 試作 V1（11/24 夜）：家を出る時刻で答えが変わることを冒頭で示す。数は 11/22 深夜に式を先に決めて
    // 数えた値（data/base.json・area.json は 11/22 19:05 から変わっていない）。
    // 27.3% には ○（1 時間なら往復）の 6.0% が入るので「3 時間いて往復できない」と書く（見比べ役）。地区ごとの表示では隠す
    `<span class="hl-time"><br>同じ家でも、家を出る時刻で答えが変わります。水曜に家を 13 時に出ると、バスで着ける内科の病院のうち <b>27.3%</b> には、3 時間いて往復することができません（うち 18.5% は受付がもう終わっている病院。65 歳以上の人数で重み）。</span></span>` +
    ` <button type="button" class="link-btn hl-more-btn" aria-expanded="false" aria-controls="hl-rest">続きを読む</button>` +
    ` <button type="button" class="link-btn" data-toarea>地区ごとに見る</button>`;
  el.hidden = false;
  el.querySelector(".hl-more-btn").addEventListener("click", (e) => {
    const open = el.classList.toggle("hl-open");
    e.currentTarget.setAttribute("aria-expanded", String(open));
    e.currentTarget.textContent = open ? "続きを閉じる" : "続きを読む";
  });
  el.querySelector("[data-toarea]").addEventListener("click", () => {
    document.querySelector('input[name="view"][value="area"]').checked = true;
    setView("area");
    showMapOnPhone();
  });
}

// 家を置いたら、地図のすぐ下に結果の要約（11/22 夜、要約が地図から 1,900px 下にあった）
function fillQuick() {
  const el = $("quick");
  if (!state.comp || state.view === "area") { el.hidden = true; return; }
  const near = state.nearFrom ? `<br><span class="near-note">「${esc(state.nearFrom.name)}」の近くを仮の家にした結果です（本当の家から歩いて約 ${state.nearFrom.walk} 分）。</span>` : "";
  // 「片道 30 分以内に着ける内科の病院 N 院」は外した（11/28 回 6 の F5。一覧の数と食い違って見えた。地区ごとの表示には残る）
  el.innerHTML = `<b>結果</b>：${esc($("summary").textContent)}${near} <button type="button" class="link-btn" data-tolist>病院の一覧へ ↓</button>`;
  el.hidden = false;
}

// 近い停留所を仮の家にしたときの注意（家の欄の先頭と結果の要約）
function showNearNote() {
  const f = state.nearFrom;
  if (!f) return;
  $("home").insertAdjacentHTML("afterbegin", `<span class="near-note">家は「${esc(f.name)}」の近くに仮に置いています。本当の家からはここまで歩いて約 ${f.walk} 分かかるので、家を出る時刻はその分早くなります。</span><br>`);
}
