"""地図の病院（ナビイ 2026-06-01 版）を、地方厚生局の「コード内容別医療機関一覧表」（医科）と照らし、一覧に無い病院（閉院の可能性）を挙げる。

決め事は docs/閉院の照合.md。手元の data/raw/kouseikyoku（git の外）を読み、data/work/closure/<日>/ に書く。
一覧の開設者・管理者の列（F・G、個人の名前が入る）は読み込まない。読むのは A（項番）・B（番号）・C（名称）・D（所在地）・I（病床・診療科）・J（区分・状態）だけ。

使い方:
  python3 scripts/closure_check.py kochi-check   高知市・南国市の 68 院（外す前のナビイ）を四国 11/1 の一覧と照らす（台本の確かめ）
  python3 scripts/closure_check.py cities        名前を出す 10 市の束の病院を、府県ごとの 12/1 の一覧と照らす
"""
from __future__ import annotations

import csv
import difflib
import json
import re
import sys
import unicodedata
import warnings
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore")
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw/kouseikyoku"
NAVII_CSV = ROOT / "data/raw/navii/01-1_hospital_facility_info_20260601.csv"
OUT = ROOT / "data/work/closure/20261210"
KEEP = (0, 1, 2, 3, 8, 9)   # A B C D I J（F・G は読まない）

# 名前を出す 10 市：(市区町村コード, 市の名前, 府県, 一覧のファイル（, シート名）)
CITIES = [
    ("06201", "山形市", "山形県", [("yamagata_20261201_shitei-touhoku-ika-r0812.xlsx", "山形県")], "東北厚生局"),
    ("23100", "名古屋市", "愛知県", [("aichi_20261201_2612（愛知医科）コード内容別医療機関一覧表.xlsx", None)], "東海北陸厚生局"),
    ("24201", "津市", "三重県", [("mie_20261201_2612（三重医科）コード内容別医療機関一覧表.xlsx", None)], "東海北陸厚生局"),
    ("30201", "和歌山市", "和歌山県", [("wakayama_20261201_2026.12_kikanzentai_wakayama_ika.xlsx", None),
                                   ("wakayama_20261201_2026.12_kikanzentai_wakayama_ikaheisetu.xlsx", None)], "近畿厚生局"),
    ("33100", "岡山市", "岡山県", [("okayama_20261201_医科_33_岡山_コード内容別医療機関一覧表.xlsx", None)], "中国四国厚生局"),
    ("34100", "広島市", "広島県", [("hiroshima_20261201_医科_34_広島_コード内容別医療機関一覧表.xlsx", None)], "中国四国厚生局"),
    ("36201", "徳島市", "徳島県", [("tokushima_20261201_01_04_徳島 医科 コード内容別医療機関一覧表.xlsx", None)], "四国厚生支局"),
    ("41201", "佐賀市", "佐賀県", [("saga_20261201_r8_12_saga_ika_02.xlsx", None)], "九州厚生局"),
    ("43100", "熊本市", "熊本県", [("kumamoto_20261201_r8_12_kumamoto_ika_02.xlsx", None)], "九州厚生局"),
    ("44201", "大分市", "大分県", [("oita_20261201_r8_12_ooita_ika_02.xlsx", None)], "九州厚生局"),
]

KANSUJI = {"〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def kan2num(s: str) -> str:
    """漢数字（十・百まで）を算用数字に"""
    def one(m):
        t = m.group(0)
        n, cur = 0, 0
        for ch in t:
            if ch in KANSUJI:
                cur = KANSUJI[ch]
            elif ch == "十":
                n += (cur or 1) * 10
                cur = 0
            elif ch == "百":
                n += (cur or 1) * 100
                cur = 0
        return str(n + cur)
    return re.sub(r"[〇一二三四五六七八九十百]+", one, s)


def nfkc(s) -> str:
    return unicodedata.normalize("NFKC", str(s or "")).strip()


def name_full(s) -> str:
    return re.sub(r"\s+", "", nfkc(s))


def name_core(s) -> str:
    """法人名を除いた名前：空白で区切った最後の部分。区切りが無ければ、法人の種類の語の後ろを外す"""
    t = nfkc(s)
    parts = [p for p in re.split(r"\s+", t) if p]
    if len(parts) > 1:
        return parts[-1]
    t = parts[0] if parts else ""
    m = re.match(r"^(?:.*?(?:医療法人|社会医療法人|特定医療法人|一般財団法人|公益財団法人|一般社団法人|公益社団法人|社会福祉法人|"
                 r"独立行政法人|地方独立行政法人|国立大学法人|学校法人|医療生活協同組合|生活協同組合)[^\s]*?(?:会|団|機構|社|連合会|組合|大学))(.+病院.*)$", t)
    return m.group(1) if m else t


def addr_norm(s, pref: str = "") -> str:
    t = nfkc(s)
    t = re.sub(r"^〒?\s*\d{3}\s*[-‐－ー−]?\s*\d{4}", "", t)
    t = re.sub(r"\s+", "", t)
    if pref and t.startswith(pref):
        t = t[len(pref):]
    t = kan2num(t)
    t = re.sub(r"丁目|番地の?|番の?|号|の", "-", t)
    t = re.sub(r"[‐－ー−―]", "-", t)
    t = re.sub(r"-+", "-", t).strip("-")
    return t


def addr_loose(s, pref: str = "") -> tuple:
    """表記の揺れ（字名の有無・異体字・かなと漢字）に強い粗い鍵：(市区町村の名前, 末尾の番地の数字)"""
    t = addr_norm(s, pref)
    m = re.match(r"^(.+?[市郡])", t)
    num = re.search(r"(\d+(?:-\d+)*)$", t)
    return (m.group(1) if m else "", num.group(1) if num else "")


def read_list(path: Path, sheet=None) -> list[dict]:
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb[sheet] if sheet else wb.worksheets[0]
    recs, cur = [], None
    for row in ws.iter_rows(values_only=True):
        v = [nfkc(row[k]) if k < len(row) and row[k] is not None else "" for k in KEEP]
        a, b, c, d, i, j = v
        if a:
            if a.isdigit() and c:
                cur = {"no": a, "code": re.sub(r"\D", "", b), "name": c, "addr": d, "J": [], "beds": [], "file": path.name}
                recs.append(cur)
            else:
                cur = None   # 表題・ページの頭などの行
                continue
        if cur is None:
            continue
        if j:
            cur["J"].append(j)
        if i:
            cur["beds"].append(i)
    for r in recs:
        r["kind"] = next((x for x in r["J"] if x in ("病院", "診療所")), "")
        r["status"] = next((x for x in r["J"] if x in ("現存", "休止")), "")
        del r["J"]
    return recs


def match(hosps: list[dict], recs: list[dict], pref: str, city: str) -> list[dict]:
    by_full, by_core, by_addr = {}, {}, {}
    for r in recs:
        by_full.setdefault(name_full(r["name"]), []).append(r)
        by_core.setdefault(name_core(r["name"]), []).append(r)
        by_addr.setdefault(addr_norm(r["addr"], pref), []).append(r)
    cores = list(by_core)
    out = []
    for h in hosps:
        nf, nc, ad = name_full(h["name"]), name_core(h["name"]), addr_norm(h["address"], pref)
        cand = by_full.get(nf) or by_core.get(nc) or []
        if not cand:   # 片方だけ法人名に空白が無い形（例「新松田会愛宕病院」と「医療法人 新松田会 愛宕病院」）：法人名を除いた名前が相手の末尾
            cand = [r for r in recs if (len(name_core(r["name"])) >= 4 and nf.endswith(name_core(r["name"])))
                    or (len(nc) >= 4 and name_full(r["name"]).endswith(nc))]
        same_addr = by_addr.get(ad, [])
        if cand:
            both = [r for r in cand if addr_norm(r["addr"], pref) == ad]
            loose = [r for r in cand if addr_loose(r["addr"], pref) == addr_loose(h["address"], pref) != ("", "")]
            if both:
                res, pick = "一致", both[0]
            elif loose:
                res, pick = "一致（住所は市と番地の数字で一致）", loose[0]
            else:
                res, pick = "名前だけ一致（住所が違う）", cand[0]
        elif same_addr:
            res, pick = "候補：住所だけ一致", same_addr[0]
        else:
            sim = difflib.get_close_matches(nc, cores, n=1, cutoff=0.8)
            if sim:
                res, pick = "候補：名前が似ている", by_core[sim[0]][0]
            else:
                res, pick = "一覧に無い", None
        e = {"id": h["id"], "name": h["name"], "address": h["address"], "result": res}
        if pick:
            e["list"] = {"name": pick["name"], "addr": re.sub(r"^〒?\s*\d{3}\s*[-‐－ー−]?\s*\d{4}", "", pick["addr"]),
                         "kind": pick["kind"], "status": pick["status"], "code": pick["code"], "file": pick["file"],
                         "in_city": city in pick["addr"]}
            flags = []
            if pick["kind"] != "病院":
                flags.append(f"一覧では{pick['kind'] or '区分なし'}")
            if pick["status"] != "現存":
                flags.append(f"一覧では{pick['status'] or '状態なし'}")
            if not e["list"]["in_city"]:
                flags.append("一覧の住所が市の外")
            e["flags"] = flags
        out.append(e)
    return out


def bundle_hospitals(code: str) -> list[dict]:
    if code == "43100":
        return json.loads((ROOT / "site/data/kumamoto/base.json").read_text(encoding="utf-8"))["hospitals"]
    idx = json.loads((ROOT / "site/data/nation/index.json").read_text(encoding="utf-8"))
    pack = idx["cities"][code][7]
    return json.loads((ROOT / "site/data/nation" / pack).read_text(encoding="utf-8"))[code]["base"]["hospitals"]


def summary_line(city, res):
    n = len(res)
    ok = sum(1 for e in res if e["result"].startswith("一致"))
    other = {}
    for e in res:
        if not e["result"].startswith("一致"):
            other[e["result"]] = other.get(e["result"], 0) + 1
    flagged = sum(1 for e in res if e.get("flags"))
    return f"{city}：{n} 院中 {ok} 院が名前と住所で一致" + (f"・{other}" if other else "") + (f"・状態などの注意 {flagged}" if flagged else "")


def kochi_check():
    with NAVII_CSV.open(encoding="utf-8-sig") as f:
        rows = [r for r in csv.DictReader(f) if (r["都道府県コード"], r["市区町村コード"]) in {("39", "201"), ("39", "204")}]
    hosps = [{"id": r["ID"], "name": r["正式名称"], "address": r["所在地"]} for r in rows]
    recs = read_list(ROOT / "data/raw/hospital_check/shikoku_excel_unz/01_10 高知 医科 コード内容別医療機関一覧表.xlsx")
    res = match(hosps, recs, "高知県", "高知市")
    # 南国市の病院は市の名前が違うので in_city の注意は高知市の分だけ見る
    for e in res:
        if "南国市" in e["address"] and e.get("list") and "南国市" in e["list"]["addr"]:
            e["flags"] = [x for x in e["flags"] if x != "一覧の住所が市の外"]
    print(summary_line("高知市・南国市（四国 2026-11-01）", res))
    for e in res:
        if not e["result"].startswith("一致") or e.get("flags"):
            print(" ", e["id"], e["name"], "→", e["result"], e.get("list", {}).get("name", ""), e.get("flags", ""))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "kochi_check.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


def cities():
    OUT.mkdir(parents=True, exist_ok=True)
    allres = {}
    for code, city, pref, files, bureau in CITIES:
        recs = []
        for fn, sheet in files:
            recs += read_list(RAW / fn, sheet)
        hosps = bundle_hospitals(code)
        res = match(hosps, recs, pref, city)
        allres[code] = {"city": city, "pref": pref, "bureau": bureau, "n_list": len(recs),
                        "n_list_hosp": sum(1 for r in recs if r["kind"] == "病院"), "hospitals": res}
        print(summary_line(city, res), f"（一覧の機関 {len(recs)}、うち病院 {allres[code]['n_list_hosp']}）")
    (OUT / "cities.json").write_text(json.dumps(allres, ensure_ascii=False, indent=1), encoding="utf-8")
    print("書いた:", OUT / "cities.json")


if __name__ == "__main__":
    {"kochi-check": kochi_check, "cities": cities}[sys.argv[1]]()
