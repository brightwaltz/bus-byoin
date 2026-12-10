# -*- coding: utf-8 -*-
"""全国 N0 の 2 段目（11/23 夜）：判定を出せる病院を数える。決め事：作業メモ（非公開）の追記 3。

使い方: python3 -I scripts/nation_count.py [日 YYYYMMDD（既定 20261209）]
入力:
  data/work/nation/<日>/feeds_scan.json・stops_active.tsv（scripts/nation_scan.py）
  data/work/nation/<日>/feed_decisions.json  文の当たりを人が読んで決めたもの {"<org>__<feed>": {"use": true/false, "why": "…"}}
  data/raw/gtfs-all/listing_20261123.json ＋ data/raw/gtfs-extra/listing_extra.json（11/24、scripts/nation_src.py）
                                            ライセンス（「CC-BY」は feed_license_url で版を決める）
  data/raw/navii（病院・受付の枠）、data/raw/p11/P11-22_*_GML.zip（バス停、2022 年度、CC BY 4.0）、
  data/raw/abr/all（市区町村の名前と区、町字の代表点）
出力: data/work/nation/<日>/count.json（市区町村ごとの数）と、画面に要約
決まり:
  病院    座標あり・平日のどれかに使える受付の枠（roundtrip.window_kind が空）・scripts/excluded.py で外すものを除く
  近い    その日に乗るか降りるかできる標柱が直線 500m 以内（使うフィードだけ）
  市区町村 ナビイの 都道府県コード＋市区町村コード。政令市は区をまとめる（ABR の市の一覧で区のある市。東京 23 区は 1 区ずつ）
  そろい  P11 の停留所のうち 民間路線バス(1)・公営路線バス(2) の系統を持つもの → 町字の代表点で最も近いものの市区町村に入れ、
          150m 以内に使う標柱があれば「ある」。そろい＝ある÷全部。線は 80%（70%・90% も並べる）
  検査    高知市（39201）・熊本市（43100）のそろいが 80% 未満なら「物差しが悪い」と出して止まる（線は動かさない）
"""
from __future__ import annotations

import csv
import io
import json
import math
import re
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from excluded import EXCLUDE  # noqa: E402
from roundtrip import window_kind  # noqa: E402

NAV = ROOT / "data/raw/navii"
ABR = ROOT / "data/raw/abr/all"
P11 = ROOT / "data/raw/p11"
DAYS = ["月", "火", "水", "木", "金"]
LICENSES = {"CC BY 4.0", "CC0 1.0", "CC BY 2.1 JP"}
NEAR_M, MATCH_M = 500, 150
LINES = (0.7, 0.8, 0.9)
LINE = 0.8
CHECK = {"39201": "高知市", "43100": "熊本市"}


def dist_m(a, b) -> float:
    la = math.radians((a[0] + b[0]) / 2)
    dy = (a[0] - b[0]) * 111_320
    dx = (a[1] - b[1]) * 111_320 * math.cos(la)
    return math.hypot(dx, dy)


class Grid:
    """緯度経度の升目（0.01 度）で近いものを引く"""
    def __init__(self, pts, cell=0.01):
        self.c, self.g = cell, defaultdict(list)
        for p in pts:
            self.g[(int(p[0] // cell), int(p[1] // cell))].append(p)

    def near(self, lat, lon, r_m):
        k = int(math.ceil(r_m / (111_320 * self.c * 0.8))) + 0
        i, j = int(lat // self.c), int(lon // self.c)
        for di in range(-k - 1, k + 2):
            for dj in range(-k - 1, k + 2):
                for p in self.g.get((i + di, j + dj), ()):
                    if dist_m((lat, lon), p) <= r_m:
                        yield p

    def nearest(self, lat, lon, max_ring=60):
        i, j = int(lat // self.c), int(lon // self.c)
        best, bd = None, 1e18
        for ring in range(max_ring):
            for di in range(-ring, ring + 1):
                for dj in range(-ring, ring + 1):
                    if max(abs(di), abs(dj)) != ring:
                        continue
                    for p in self.g.get((i + di, j + dj), ()):
                        d = dist_m((lat, lon), p)
                        if d < bd:
                            best, bd = p, d
            if best is not None and bd < (ring) * 111_320 * self.c * 0.8:
                break
        return best, bd


def csv_zip(path: Path):
    z = zipfile.ZipFile(path)
    return csv.DictReader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8"))


def rows(p: Path):
    with open(p, encoding="utf-8-sig") as f:
        yield from csv.DictReader(f)


def city_map():
    """ABR の市の一覧 → {5 桁: (都道府県, 市の名前, まとめた 5 桁)}。政令市の区は市にまとめる（東京都の特別区は区のまま）"""
    recs = [r for r in csv_zip(ABR / "mt_city_all.csv.zip")]
    base = {(r["pref"], r["county"], r["city"]): r["lg_code"][:5] for r in recs if not r["ward"]}
    out = {}
    for r in recs:
        code = r["lg_code"][:5]
        if r["ward"] and r["pref"] != "東京都":
            out[code] = (r["pref"], r["city"], base.get((r["pref"], r["county"], r["city"]), code))
        else:
            out[code] = (r["pref"], r["city"] + (r["ward"] if r["pref"] == "東京都" else ""), code)
    return out


def load_p11():
    """P11 の停留所（民間・公営の路線バスの系統を持つもの）の (lat, lon) の並び"""
    pt_re = re.compile(r'<gml:Point gml:id="([^"]+)">\s*<gml:pos>([\d.]+) ([\d.]+)</gml:pos>')
    bs_re = re.compile(r'<ksj:BusStop gml:id="[^"]+">(.*?)</ksj:BusStop>', re.S)
    loc_re = re.compile(r'<ksj:loc xlink:href="#([^"]+)"/>')
    brt_re = re.compile(r"<ksj:brt>(\d)</ksj:brt>")
    out, n_all, files = [], 0, 0
    for zp in sorted(P11.glob("P11-22_*_GML.zip")):
        z = zipfile.ZipFile(zp)
        name = [n for n in z.namelist() if re.fullmatch(r"P11-22_\d\d\.xml", n.split("/")[-1])][0]   # KS-META-… は別のファイル（Shift_JIS）
        s = z.read(name).decode("utf-8")
        pts = {m.group(1): (float(m.group(2)), float(m.group(3))) for m in pt_re.finditer(s)}
        for m in bs_re.finditer(s):
            n_all += 1
            body = m.group(1)
            kinds = set(brt_re.findall(body))
            if kinds & {"1", "2"}:
                lm = loc_re.search(body)
                if lm and lm.group(1) in pts:
                    out.append(pts[lm.group(1)])
        files += 1
    return out, n_all, files


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    work = ROOT / "data/work/nation" / ymd
    scan = json.loads((work / "feeds_scan.json").read_text(encoding="utf-8"))
    dec_p = work / "feed_decisions.json"
    dec = json.loads(dec_p.read_text(encoding="utf-8")) if dec_p.exists() else {}
    from nation_src import listing as load_listing   # gtfs-data.jp の一覧＋それ以外の公開元（11/24、追記 8）
    listing = load_listing()

    # 使うフィード
    use, why_out = set(), Counter()
    feed_rows = []
    for r in scan:
        key = f"{r['org']}__{r['feed']}"
        meta = listing.get((r["org"], r["feed"]), {})
        lic = (meta.get("feed_license") or "").strip()
        url = meta.get("feed_license_url") or ""
        if lic == "CC-BY":
            lic = "CC BY 4.0" if "/by/4.0" in url else ("CC BY 2.1 JP" if "/by/2.1/jp" in url else "CC-BY（版が決まらない）")
        why = ""
        if r.get("error"):
            why = "読めない"
        elif lic not in LICENSES:
            why = f"ライセンス {lic}"
        elif r.get("hits") and not dec.get(key, {}).get("use", False):
            why = "文の当たり（外す／未仕分け）"
        elif not r.get("stops_active"):
            why = "その日に使える標柱 0"
        if why:
            why_out[why] += 1
        else:
            use.add(key)
        feed_rows.append({"feed": key, "license": lic, "pref": meta.get("feed_pref_id"), "use": not why, "why": why,
                          "stops_active": r.get("stops_active", 0)})
    unsorted = [f"{r['org']}__{r['feed']}" for r in scan if r.get("hits") and f"{r['org']}__{r['feed']}" not in dec]
    print(f"フィード {len(scan)} 本・使う {len(use)} 本・外す {dict(why_out)}・文の当たりで未仕分け {len(unsorted)} 本")

    stops = []
    with open(work / "stops_active.tsv", encoding="utf-8") as f:
        for line in f:
            feed, sid, lat, lon, b, a = line.rstrip("\n").split("\t")
            if feed in use:
                stops.append((float(lat), float(lon)))
    sg = Grid(stops)
    print(f"使う標柱 {len(stops)}")

    cmap = city_map()
    # 町字の代表点 → まとめた市区町村
    tpts = []
    for zp in sorted(ABR.glob("mt_town_pos_pref*.csv.zip")):
        for r in csv_zip(zp):
            if r["rep_lat"] and r["rep_lon"]:
                c = cmap.get(r["lg_code"][:5])
                if c:
                    tpts.append((float(r["rep_lat"]), float(r["rep_lon"]), c[2]))
    tg = Grid(tpts, cell=0.02)

    p11, p11_all, p11_files = load_p11()
    print(f"P11 の都道府県ファイル {p11_files}・停留所 {p11_all}・うち民間／公営の路線バス {len(p11)}")
    cov = defaultdict(lambda: [0, 0])
    for lat, lon in p11:
        t, _ = tg.nearest(lat, lon)
        if t is None:
            continue
        c = cov[t[2]]
        c[0] += 1
        if any(True for _ in sg.near(lat, lon, MATCH_M)):
            c[1] += 1

    # 病院
    fac = {r["ID"]: r for r in rows(NAV / "01-1_hospital_facility_info_20260601.csv")}
    ok = set()
    for r in rows(NAV / "01-2_hospital_speciality_hours_20260601.csv"):
        for d in DAYS:
            a, b = r[f"{d}_外来受付開始時間"], r[f"{d}_外来受付終了時間"]
            if a and b and not window_kind(a, b):
                ok.add(r["ID"])
                break
    hosp = []
    for i in ok:
        f = fac.get(i)
        if not f or i in EXCLUDE or not f["所在地座標（緯度）"]:
            continue
        code5 = f["都道府県コード"] + f["市区町村コード"]
        c = cmap.get(code5)
        city = c[2] if c else code5
        lat, lon = float(f["所在地座標（緯度）"]), float(f["所在地座標（経度）"])
        near = any(True for _ in sg.near(lat, lon, NEAR_M))
        hosp.append((i, city, near))

    by = defaultdict(lambda: {"hosp": 0, "near": 0})
    for _, city, near in hosp:
        by[city]["hosp"] += 1
        by[city]["near"] += near
    names = {}
    for code, (pref, name, merged) in cmap.items():
        if code == merged:
            names[merged] = pref + name
    out = []
    for city in sorted(set(by) | set(cov)):
        p, m = cov.get(city, [0, 0])
        out.append({"city": city, "name": names.get(city, city), "hosp": by[city]["hosp"] if city in by else 0,
                    "near": by[city]["near"] if city in by else 0, "p11": p, "p11_matched": m,
                    "ratio": round(m / p, 4) if p else None})
    (work / "count.json").write_text(json.dumps({"feeds": feed_rows, "cities": out}, ensure_ascii=False, indent=1), encoding="utf-8")

    stop = False
    for code, nm in CHECK.items():
        p, m = cov.get(code, [0, 0])
        r = m / p if p else 0
        print(f"検査 {nm}（{code}）：そろい {m}/{p} = {r:.1%}")
        if r < LINE:
            stop = True
    if stop:
        print("物差しが悪い（高知市か熊本市が 80% 未満）。決め事のとおり、ここで止める")
        return
    total = len(hosp)
    print(f"病院（座標あり・平日の受付の枠あり）{total}・停留所が 500m 以内 {sum(1 for h in hosp if h[2])}")
    for line in LINES:
        good = {c["city"] for c in out if c["ratio"] is not None and c["ratio"] >= line}
        usable = [h for h in hosp if h[2] and h[1] in good]
        near_bad = [h for h in hosp if h[2] and h[1] not in good]
        cities = {h[1] for h in usable}
        prefs = {c[:2] for c in cities}
        print(f"線 {line:.0%}：判定を出せる病院 {len(usable)}（{len(cities)} 市区町村・都道府県 {len(prefs)}）・"
              f"停留所は近いがそろわない {len(near_bad)}・停留所が近くない {sum(1 for h in hosp if not h[2])}")


if __name__ == "__main__":
    main()
