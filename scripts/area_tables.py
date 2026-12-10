"""地区の見方（S2）：4 分の 1 地域メッシュ（250m）ごとに、朝 8 時より後に家を出て内科の午前の受付に間に合い、片道 L 分以内に
着ける病院の数を出す（水曜、内科の受付がある病院）。決め事は docs/地区の見方.md（地図を見る前に決めた）。

使い方: python3 scripts/area_tables.py [--work DIR] [--site DIR] [--out FILE] [--burden FILE] [--pop FILE] [--procs N]
          （home_tables.py・addr_export.py の後。既定は data/work/20261209・site/data・site/data/area.json・site/data/burden.json）
入力:  <site>/base.json（標柱・病院・受付の枠）、<site>/addr/（ABR の住所の点）、<site>/kochi_city.json（無ければ <work>/kochi_city.geojson）、
       <work>/connections.csv・transfers.json（csa.forward に渡す時刻表）
       <pop>（data/raw/estat/tblT001142Q5033.txt）令和 2 年国勢調査の 4 分の 1 地域メッシュの人口・65 歳以上・75 歳以上
出力:  <out>  {"mesh": "quarter", ..., "cells": [[メッシュコード, 中心の緯度, 経度, 住所の点の数, 停留所なし(0/1), c30, c45, c60,
              人口, 65 歳以上, 75 歳以上], ...]}
       <burden>  病院の一覧の「片道 最短 約 N 分」の表（11/22 夜）。地区の数と同じ表（下の per_stop）を、家の側の標柱の全部
              （base.json の home_stops の並び）について書く。画面（site/burden.js）が家の位置で同じ式を引く
              {"hospitals": [[ナビイ ID, E（秒）か null], ...], "stops": [標柱ごとに [病院ごとに [dτ, d所要, dτ, d所要, ...]]]}
              τ は 30 秒単位（発車時刻は全部 30 秒の倍数）、所要は秒。どちらも前の組との差（初めは τ＝8:00・所要＝0 から）
       <work>/burden_samples.json  確かめ用：home_samples.json の家ごとの病院ごとの最短所要（Python の表から。tests/js_burden_check.mjs）
       <work>/area_report.txt  数の控え

決め事のとおりにしたこと
  受付：水曜の内科（科の名前がそのまま「内科」）の枠のうち最初の枠。終わりが 12:00 より後なら 12:00 で打ち切る。
        最初の枠が 12:00 以降に始まる病院（午前の内科の受付が無い）は数えない（歩いて行けても数えない）。
  家：メッシュの中心。500m 以内の標柱、毎分 50m×1.3（home_compose.home_stops と同じ）。
  メッシュ：JIS X 0410 の 4 分の 1 地域メッシュ（1 次 4 桁・2 次 2 桁・3 次 2 桁・2 分の 1 の 1 桁・4 分の 1 の 1 桁、計 10 桁）。
        中心が高知市の輪の中にあり、国勢調査（令和 2 年）の人口が 1 人以上のメッシュ（11/22 に替えた。初めは ABR の住所の点
        （住居表示の住居 "r" と地番 "p"）が 1 つ以上あるメッシュにしたが、地番の点には畑・山林の筆も入って人の住まない山あいが
        「停留所なし」を膨らませ、逆に住所の点の無いメッシュに市の人口 32.6 万のうち約 10.7 万人が住んでいた）。住所の点の数は控えに残す。
        65 歳以上・75 歳以上は、秘匿で合算されたメッシュ（HTKSYORI＝2）では合算先の値を人口（総数）の割合で配る。
        街区の代表点 "b" と町字の代表点は数えない（点の代わりの位置で、そこに住所の点があるとは限らないため）。
  停留所なし：中心から 500m 以内に標柱が無いメッシュ（nostop＝1）。数は歩いて行ける病院だけになる。
  歩いて行ける病院（中心から直線 500m 以内）は、時刻によらず着けるとして数える（地図の「歩いて行ける」と同じ）。
  帰りの条件は入れない。

計算（S1 の burden.py の M4 と同じ式。違いは 12:00 の打ち切りと家の位置だけ）
  標柱 s で乗れる発車時刻 τ（8:00〜12:00）ごとに csa.forward を流し（walk_from_sources=False、s に立っているのは着いたと数えない。
  病院の側は 500m 以内の停留所で直接降りる＝Forward.direct、11/22）、
  a_s(τ)＝τ 以降に s で乗って病院の入口に着く最も早い時刻。病院 h ごとに a_s(τ) ≤ 受付の終わり（12:00 で打ち切り）の組だけ残し、
  所要 a_s(τ)−τ の後ろからの最小（パレートの並び）を表にする。家は
    最短所要 ＝ min_s min_{τ ≥ 8:00 + w_s} (a_s(τ) − τ) + w_s
  で、最短所要 ≤ L 分なら数える。時刻表は τ〜12:00 に出る区間だけ渡す（12:00 より後に出る区間は 12:00 までの到着に効かない）。
"""
from __future__ import annotations

import argparse
import bisect
import json
import math
import multiprocessing as mp
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import INF, forward  # noqa: E402
from home_compose import dist_m, hm, home_stops  # noqa: E402
from roundtrip import SLACK, load  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DAY = "水"
DEPT = "内科"
T8 = 8 * 3600
CAP = 12 * 3600
THRESHOLDS = [30, 45, 60]

G = {}   # fork で子に渡す


# ---- メッシュ（JIS X 0410） ----
# 4 分の 1 地域メッシュの大きさ：緯度 7.5 秒＝1/480 度、経度 11.25 秒＝1/320 度。整数の番号で割り算して桁を出す
def mesh_ij(lat: float, lon: float) -> tuple[int, int]:
    return int(math.floor(lat * 480)), int(math.floor((lon - 100) * 320))


def mesh_code(i: int, j: int) -> str:
    """1 次（緯度 2/3 度×経度 1 度）＝320 個、2 次＝40 個、3 次＝4 個、2 分の 1＝2 個、4 分の 1＝1 個分。"""
    half = (i % 4) // 2 * 2 + (j % 4) // 2 + 1     # 南西 1・南東 2・北西 3・北東 4
    quarter = (i % 2) * 2 + (j % 2) + 1
    return (f"{i // 320:02d}{j // 320:02d}{(i % 320) // 40}{(j % 320) // 40}"
            f"{(i % 40) // 4}{(j % 40) // 4}{half}{quarter}")


def code_ij(code: str) -> tuple[int, int]:
    """mesh_code の逆。"""
    a, b, c, d, e, f, h, q = int(code[0:2]), int(code[2:4]), int(code[4]), int(code[5]), int(code[6]), int(code[7]), int(code[8]), int(code[9])
    return (a * 320 + c * 40 + e * 4 + (h - 1) // 2 * 2 + (q - 1) // 2,
            b * 320 + d * 40 + f * 4 + (h - 1) % 2 * 2 + (q - 1) % 2)


def mesh_center(i: int, j: int) -> tuple[float, float]:
    return (i + 0.5) / 480, 100 + (j + 0.5) / 320


# ---- 高知市の輪 ----
class Ring:
    """点が輪の中か（home_check.inside と同じ偶奇の数え方）。辺を緯度の帯に分けておき、帯の辺だけ見る。"""

    def __init__(self, ring: list, band: float = 0.002):
        self.band = band
        self.edges = defaultdict(list)
        n = len(ring)
        for k in range(n):
            xi, yi = ring[k]
            xj, yj = ring[k - 1]
            for b in range(int(math.floor(min(yi, yj) / band)), int(math.floor(max(yi, yj) / band)) + 1):
                self.edges[b].append((xi, yi, xj, yj))

    def inside(self, lon: float, lat: float) -> bool:
        c = False
        for xi, yi, xj, yj in self.edges.get(int(math.floor(lat / self.band)), ()):
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                c = not c
        return c


def load_ring(site: Path, work: Path) -> tuple[list, str]:
    p = site / "kochi_city.json"
    if p.exists():
        return json.loads(p.read_text()), str(p)
    g = json.loads((work / "kochi_city.geojson").read_text())
    return g["features"][0]["geometry"]["coordinates"][0], str(work / "kochi_city.geojson")


def addr_points(site: Path):
    """(町字 ID, 種類 "r"/"p", 緯度, 経度) を順に返す。"""
    for f in sorted((site / "addr/t").glob("*.json")):
        t = json.loads(f.read_text())
        for blk in t["r"].values():
            for lat, lon in blk.values():
                yield f.stem, "r", lat, lon
        for lat, lon in t["p"].values():
            yield f.stem, "p", lat, lon


# ---- 病院と表 ----
def hospitals(base: dict) -> list[dict]:
    """水曜に内科の枠がある病院。最初の枠の終わりを 12:00 で打ち切る（E）。最初の枠が 12:00 以降に始まれば E＝None。"""
    ids = base["stop_ids"]
    H = []
    for k, h in enumerate(base["hospitals"]):
        ws = [w for w in h["windows"][DAY] if DEPT in w[2]]
        if not ws:
            continue
        st, en = hm(ws[0][0]), hm(ws[0][1])
        H.append({"k": k, "id": h["id"], "name": h["name"], "lat": h["lat"], "lon": h["lon"],
                  "start": ws[0][0], "end": ws[0][1], "E": None if st >= CAP else min(en, CAP),
                  "near_ids": [(ids[x], w) for x, w in h["near"]]})
    return H


def per_stop(s: str):
    """標柱 s：病院ごとに、所要 a_s(τ)−τ のパレートの並び（τ の昇順、所要は増えていく）。"""
    conns, starts, H = G["conns"], G["starts"], G["H"]
    rows = []
    for tau in G["deps"].get(s, []):
        lo = bisect.bisect_left(starts, tau)
        fw = forward(conns[lo:G["hi"]], {s: tau}, G["foot"], SLACK, walk_from_sources=False)
        row = []
        for h in H:
            best = None
            for x, wx in h["near_ids"]:
                if x in fw.direct and fw.dparent.get(x) != ("src",) and fw.direct[x] < INF:
                    v = fw.direct[x] + wx
                    if best is None or v < best:
                        best = v
            row.append(best)
        rows.append((tau, row))
    tab = []
    for hi, h in enumerate(H):
        par = []   # 後ろから見て、所要が今までの最小より小さい τ だけ残す
        m = None
        for tau, row in reversed(rows):
            a = row[hi]
            if a is None or h["E"] is None or a > h["E"]:
                continue
            if m is None or a - tau < m:
                m = a - tau
                par.append((tau, m))
        par.reverse()
        tab.append(([p[0] for p in par], [p[1] for p in par]))
    return s, tab


def build_tables(conns, foot, H, need: list, procs: int) -> dict:
    starts = [c.dep for c in conns]
    hi = bisect.bisect_right(starts, CAP)
    deps = defaultdict(set)
    for c in conns:
        if c.pickup and T8 <= c.dep <= CAP:
            deps[c.frm].add(c.dep)
    G.update(conns=conns, starts=starts, hi=hi, foot=foot, H=H, deps={s: sorted(v) for s, v in deps.items()})
    if procs > 1:
        with mp.get_context("fork").Pool(procs) as pool:
            res = pool.map(per_stop, need, chunksize=4)
    else:
        res = [per_stop(s) for s in need]
    return dict(res), sum(len(G["deps"].get(s, ())) for s in need)


def dmin_for(TAB: dict, ids: list, hs: list, hi: int):
    """家（標柱 hs＝[(j, 停留所の番号, 歩く秒)]）から病院 hi への最短所要（8:00 以降に出る、受付の終わりまでに着く）。"""
    best = None
    for _, i, w in hs:
        taus, durs = TAB[ids[i]][hi]
        k = bisect.bisect_left(taus, T8 + w)
        if k < len(taus):
            v = durs[k] + w
            if best is None or v < best:
                best = v
    return best


def evaluate(base: dict, H: list, TAB: dict, lat: float, lon: float):
    """家の位置で、病院ごとの最短所要（歩いて行ける＝0、着けない＝None）と、標柱の数。"""
    asm = base["assumptions"]
    hs = home_stops(base, lat, lon)
    out = []
    for hi, h in enumerate(H):
        if h["E"] is None:
            out.append(None)
        elif dist_m(lat, lon, h["lat"], h["lon"]) <= asm["home_m"]:
            out.append(0)
        else:
            out.append(dmin_for(TAB, base["stop_ids"], hs, hi))
    return out, len(hs)


TAU_UNIT = 30


def burden_json(base: dict, H: list, TAB: dict) -> dict:
    """家の側の標柱の全部（home_stops の並び）について、per_stop のパレートの並びを差で詰めて書く（site/burden.js が戻す）。"""
    ids = base["stop_ids"]
    stops = []
    for i in base["home_stops"]:
        row = []
        for taus, durs in TAB[ids[i]]:
            flat, pt, pd = [], T8 // TAU_UNIT, 0
            for t, d in zip(taus, durs):
                # 差が負にならない（τ は 8:00 以降で増えていき、所要も増えていく）。発車時刻が 30 秒の倍数でなければ止める
                assert t % TAU_UNIT == 0 and t // TAU_UNIT >= pt and d >= pd and (not flat or (t // TAU_UNIT > pt and d > pd)), (ids[i], t, d)
                flat += [t // TAU_UNIT - pt, d - pd]
                pt, pd = t // TAU_UNIT, d
            row.append(flat)
        stops.append(row)
    return {"day": base["day"], "weekday": DAY, "dept": DEPT, "depart_after": T8, "cap": CAP, "tau_unit": TAU_UNIT,
            "hospitals": [[h["id"], h["E"]] for h in H], "stops": stops,
            "notes": ("area.json の c30・c45・c60 と同じ表。標柱ごと・病院ごとに、τ（その標柱で乗る発車時刻、tau_unit 秒単位）と所要"
                      "（τ から病院の入口に着くまでの秒）のパレートの並びを、前の組との差で並べる（初めは τ＝depart_after・所要＝0 から）。"
                      "家は 最短所要＝min_標柱 [τ ≥ depart_after＋歩く秒 の最初の組の所要]＋歩く秒。E が null の病院は数えない。")}


def counts(dm: list) -> list[int]:
    return [sum(1 for d in dm if d is not None and d <= L * 60) for L in THRESHOLDS]


def qs(xs, ps=(0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100)):
    xs = sorted(xs)
    out = []
    for p in ps:
        k = (len(xs) - 1) * p / 100
        lo, hi = math.floor(k), math.ceil(k)
        out.append(xs[lo] + (xs[hi] - xs[lo]) * (k - lo))
    return out


def wqs(pairs, ps=(10, 20, 30, 40, 50, 60, 70, 80, 90)):
    """重み付きの十分位（値, 重み）：重みの累計が p% を超える最初の値。"""
    pairs = sorted(pairs)
    tot = sum(w for _, w in pairs)
    out, acc, k = [], 0, 0
    for p in ps:
        while k < len(pairs) and acc + pairs[k][1] < tot * p / 100:
            acc += pairs[k][1]
            k += 1
        out.append(pairs[min(k, len(pairs) - 1)][0])
    return out


CLASSES = [("0", 0, 0), ("1〜9", 1, 9), ("10〜19", 10, 19), ("20〜29", 20, 29), ("30〜39", 30, 39), ("40 以上", 40, 10 ** 9)]


def klass(c: int) -> str:
    return next(name for name, lo, hi in CLASSES if lo <= c <= hi)


def load_pop(path: Path) -> dict:
    """メッシュ番号 → [人口, 65 歳以上, 75 歳以上]（秘匿で合算されたメッシュは、合算先の年齢の値を人口の割合で配る）。"""
    import csv
    rows = list(csv.reader(path.read_text(encoding="shift_jis").splitlines()))
    head = rows[0]
    k_tot, k65, k75 = head.index("T001142001"), head.index("T001142019"), head.index("T001142022")
    num = lambda v: int(v) if v.strip().isdigit() else None   # noqa: E731
    rec = {}
    for r in rows[2:]:
        if not r or not r[0].strip():
            continue
        rec[r[0]] = {"tot": num(r[k_tot]) or 0, "p65": num(r[k65]), "p75": num(r[k75]), "how": r[1].strip(), "to": r[2].strip(),
                     "group": [x for x in r[3].split(";") if x]}
    out = {}
    for code, x in rec.items():
        if x["how"] == "1":   # 合算先：年齢の値は自分と合算したメッシュの合計
            members = [code] + [m for m in x["group"] if m in rec]
            tot = sum(rec[m]["tot"] for m in members)
            for m in members:
                share = rec[m]["tot"] / tot if tot else 0
                out[m] = [rec[m]["tot"], (x["p65"] or 0) * share, (x["p75"] or 0) * share]
    for code, x in rec.items():
        if code not in out:
            out[code] = [x["tot"], x["p65"] or 0, x["p75"] or 0]
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", type=Path, default=ROOT / "data/work/20261209")
    ap.add_argument("--site", type=Path, default=ROOT / "site/data")
    ap.add_argument("--out", type=Path, default=ROOT / "site/data/area.json")
    ap.add_argument("--burden", type=Path, default=ROOT / "site/data/burden.json")
    ap.add_argument("--pop", type=Path, default=ROOT / "data/raw/estat/tblT001142Q5033.txt")
    ap.add_argument("--procs", type=int, default=max(1, (mp.cpu_count() or 2) - 2))
    args = ap.parse_args()
    t0 = time.time()

    base = json.loads((args.site / "base.json").read_text())
    ids = base["stop_ids"]
    ring, ring_src = load_ring(args.site, args.work)
    R = Ring(ring)
    towns = {t[0]: t[1] for t in json.loads((args.site / "addr/towns.json").read_text())}

    # メッシュごとの住所の点
    n_pts = Counter()
    n_kind = Counter()
    town_in = defaultdict(Counter)
    out_ring = 0
    for tid, kind, lat, lon in addr_points(args.site):
        if not R.inside(lon, lat):
            out_ring += 1
            continue
        ij = mesh_ij(lat, lon)
        n_pts[ij] += 1
        n_kind[kind] += 1
        town_in[ij][tid] += 1
    POP = load_pop(args.pop)
    by_ij = {}
    for code, v in POP.items():
        ij = code_ij(code)
        if v[0] > 0 and R.inside(*mesh_center(*ij)[::-1]):
            by_ij[ij] = v
    no_pop = [ij for ij in n_pts if ij not in by_ij]
    cells_ij = sorted(by_ij)
    pop_city = sum(v[0] for v in by_ij.values())
    print(f"人口のあるメッシュ（中心が輪の中）{len(cells_ij)}・人口 {pop_city:.0f}・うち住所の点の無いメッシュ "
          f"{sum(1 for ij in cells_ij if not n_pts[ij])}（人口 {sum(by_ij[ij][0] for ij in cells_ij if not n_pts[ij]):.0f}）・"
          f"住所の点はあるが人口 0 または中心が輪の外のメッシュ {len(no_pop)}（その点 {sum(n_pts[ij] for ij in no_pop)}）", flush=True)
    print(f"住所の点 {sum(n_pts.values())}（住居 {n_kind['r']}・地番 {n_kind['p']}、輪の外 {out_ring}）・メッシュ {len(cells_ij)}"
          f"（{time.time() - t0:.0f} 秒）", flush=True)

    # 表
    conns, _desc, foot, _stops, _hosp = load(args.work)
    H = hospitals(base)
    HS = {ij: home_stops(base, *mesh_center(*ij)) for ij in cells_ij}
    need_mesh = {ids[i] for hs in HS.values() for _, i, _ in hs}
    # 表は家の側の標柱の全部について作る（一覧の「片道 最短」で家をどこに置いても引けるように、11/22 夜）。
    # 標柱ごとに独立なので、地区の数は地区の真ん中の標柱だけで作ったときと同じ
    need = sorted(need_mesh | {ids[i] for i in base["home_stops"]})
    TAB, n_fw = build_tables(conns, foot, H, need, args.procs)
    print(f"病院 {len(H)}（午前の内科の受付なし {sum(h['E'] is None for h in H)}）・標柱 {len(need)}（地区の真ん中から {len(need_mesh)}）・forward {n_fw}"
          f"（{time.time() - t0:.0f} 秒）", flush=True)

    cells = []
    for ij in cells_ij:
        lat, lon = mesh_center(*ij)
        dm, ns = evaluate(base, H, TAB, lat, lon)
        pp = by_ij[ij]
        cells.append([mesh_code(*ij), round(lat, 6), round(lon, 6), n_pts[ij], int(ns == 0)] + counts(dm) +
                     [pp[0], round(pp[1]), round(pp[2])])

    cap_n = sum(1 for h in H if h["E"] is not None and hm(h["end"]) > CAP)
    out = {"mesh": "quarter", "day": base["day"], "weekday": DAY, "dept": DEPT, "cap": "12:00", "depart_after": "08:00",
           "thresholds": THRESHOLDS, "hospitals_total": len(H),
           "cells": cells,
           "notes": ("c30・c45・c60＝8:00 以降に家（メッシュの中心）を出て、水曜の内科の最初の受付の枠（終わりは 12:00 で打ち切り）の"
                     "終わりまでに、片道 30・45・60 分以内で着ける病院の数。歩いて行ける病院（直線 500m 以内）も数える。"
                     f"最初の内科の枠が 12:00 以降に始まる病院（{', '.join(h['name'] for h in H if h['E'] is None)}）は数えない。"
                     f"12:00 で打ち切った病院 {cap_n}。nostop＝1 は中心から 500m 以内に標柱が無い（数は歩いて行ける病院だけ）。"
                     "住所の点＝ABR の住居表示の住居と地番の点（高知市の輪の中）。街区・町字の代表点は数えない。"
                     "メッシュは中心が高知市の中で人口 1 人以上のもの。人口＝令和 2 年国勢調査 地域メッシュ統計（政府統計の総合窓口 e-Stat）。"),
           "pop_source": "出典：政府統計の総合窓口（e-Stat）、令和 2 年国勢調査 地域メッシュ統計を加工して作成"}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    args.burden.parent.mkdir(parents=True, exist_ok=True)
    args.burden.write_text(json.dumps(burden_json(base, H, TAB), ensure_ascii=False, separators=(",", ":")))
    hsp = args.work / "home_samples.json"
    if hsp.exists():   # 確かめ用（tests/js_burden_check.mjs）。家は home_check.py の無作為の家
        bs = [{"lat": x["lat"], "lon": x["lon"], "dmin": evaluate(base, H, TAB, x["lat"], x["lon"])[0]}
              for x in json.loads(hsp.read_text())]
        (args.work / "burden_samples.json").write_text(json.dumps(bs, separators=(",", ":")))

    # 控え
    L = []
    L.append(f"地区の見方（S2）  {base['day']}（{DAY}）・{DEPT}・8:00 以降に出る・受付の終わりは 12:00 で打ち切り・{time.time() - t0:.0f} 秒")
    L.append(f"入力: base {args.site / 'base.json'}・addr {args.site / 'addr'}・輪 {ring_src}・時刻表 {args.work}")
    L.append(f"出力: {args.out}（{args.out.stat().st_size / 1000:.0f}KB）・{args.burden}（{args.burden.stat().st_size / 1000:.0f}KB）")
    L.append(f"病院 {len(H)}（12:00 で打ち切り {cap_n}、午前の内科の受付なし {sum(h['E'] is None for h in H)}）・"
             f"標柱 {len(need)}（地区の真ん中から {len(need_mesh)}）・forward {n_fw}")
    tot = sum(n_pts.values())
    L.append(f"住所の点 {tot}（住居 {n_kind['r']}・地番 {n_kind['p']}、輪の外で除いた点 {out_ring}）・メッシュ {len(cells)}")
    ns_cells = [c for c in cells if c[4]]
    ns_pts = sum(c[3] for c in ns_cells)
    L.append(f"停留所なし：メッシュ {len(ns_cells)}／{len(cells)}・住所の点 {ns_pts}／{tot}（{ns_pts / tot * 100:.1f}%）")
    for Lm, col in zip(THRESHOLDS, (5, 6, 7)):
        L.append(f"\n段ごと（{Lm} 分）：段  メッシュ  住所の点（割合）")
        for name, lo, hi in CLASSES:
            cs = [c for c in cells if not c[4] and lo <= c[col] <= hi]
            p = sum(c[3] for c in cs)
            L.append(f"  {name:8s} {len(cs):6d} {p:8d}（{p / tot * 100:5.1f}%）")
        L.append(f"  停留所なし {len(ns_cells):6d} {ns_pts:8d}（{ns_pts / tot * 100:5.1f}%）")
    for wi, wname in ((8, "人口"), (9, "65 歳以上"), (10, "75 歳以上")):
        W = sum(c[wi] for c in cells)
        L.append(f"\n{wname}で数える（計 {W:.0f}）：")
        L.append(f"  停留所なし {sum(c[wi] for c in ns_cells):.0f}（{sum(c[wi] for c in ns_cells) / W * 100:.1f}%）")
        for Lm, col in zip(THRESHOLDS, (5, 6, 7)):
            parts = []
            for name, lo, hi in CLASSES:
                v = sum(c[wi] for c in cells if not c[4] and lo <= c[col] <= hi)
                parts.append(f"{name} {v / W * 100:.1f}%")
            L.append(f"  {Lm} 分：" + "・".join(parts))
    for tag, cs in (("全メッシュ", cells), ("停留所ありのメッシュ", [c for c in cells if not c[4]])):
        L.append(f"\nc45 の分位（{tag}、0・10…100%）：" + " ".join(f"{v:.0f}" for v in qs([c[6] for c in cs])))
        L.append(f"c45 の十分位（{tag}、住所の点で重み、10…90%）：" + " ".join(str(v) for v in wqs([(c[6], c[3]) for c in cs])))
    L.append("\n停留所なしのメッシュ（住所の点の多い順、上位 30。町字はメッシュの中で点の最も多いもの）")
    by_code = {mesh_code(*ij): ij for ij in cells_ij}
    for c in sorted(ns_cells, key=lambda c: -c[3])[:30]:
        tc = town_in[by_code[c[0]]]
        L.append(f"  {c[0]}  点 {c[3]:4d}  c45 {c[6]}  " + "・".join(f"{towns.get(t, t)} {n}" for t, n in tc.most_common(2)))
    by_town = Counter()
    for c in ns_cells:
        for t, n in town_in[by_code[c[0]]].items():
            by_town[towns.get(t, t)] += n
    L.append("停留所なしの住所の点が多い町字（上位 20）：" + "・".join(f"{t} {n}" for t, n in by_town.most_common(20)))
    rep = args.work / "area_report.txt"   # 画面の data/ には置かない（公開の置き場に控えを出さない）
    rep.write_text("\n".join(L) + "\n")
    print("\n".join(L))


if __name__ == "__main__":
    main()
