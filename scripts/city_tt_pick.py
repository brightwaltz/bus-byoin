"""時刻表の照合（名前を出す 10 市）で照らす区間を、決めた規則で選ぶ（12/10、docs/時刻表の照合_10市.md）。

使い方: python3 -I scripts/city_tt_pick.py [出力の置き場]   （既定 data/work/ttcheck/20261210）
出力:  picks.json（市ごとの 10 区間）・picks.md（照らす人向けの表）
規則:  市の画面が読む tt.json の区間（conns の 1 つ）のうち、乗る停留所が市の境界（city.json）の内側で、乗れて降りられるもの。
       （発・着・便・乗る停留所・降りる停留所）で並べ、種 20261210 で並べ替えて先頭から、同じ便は 1 つまで、10 区間。
"""
from __future__ import annotations

import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEED = 20261210
N = 10
CITIES = [  # (画面の束, 市の名前)
    ("m06201", "山形市"), ("m23100", "名古屋市"), ("m24201", "津市"), ("m30201", "和歌山市"), ("m33100", "岡山市"),
    ("m34100", "広島市"), ("m36201", "徳島市"), ("m41201", "佐賀市"), ("kumamoto", "熊本市"), ("m44201", "大分市"),
]


def inside(lon: float, lat: float, ring: list) -> bool:
    """点が多角形の内側か（偶奇の規則）。ring は [[lon, lat], ...]。"""
    ok = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            ok = not ok
        j = i
    return ok


def rings(city) -> list:
    """city.json は 1 つの輪（[[lon, lat], ...]）か、輪の並び。"""
    if city and isinstance(city[0][0], (int, float)):
        return [city]
    return city


def hhmmss(s: int) -> str:
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def pick(bundle: str) -> tuple[list, int]:
    d = ROOT / "site/data" / bundle
    tt = json.loads((d / "tt.json").read_text(encoding="utf-8"))
    rs = rings(json.loads((d / "city.json").read_text(encoding="utf-8")))
    stops, trips, c = tt["stops"], tt["trips"], tt["conns"]
    ins = [any(inside(s[2], s[1], r) for r in rs) for s in stops]
    pop = []
    for k in range(0, len(c), 6):
        dep, arr, fr, to, trip, flags = c[k:k + 6]
        if ins[fr] and flags & 1 and flags & 2:
            pop.append((dep, arr, trip, fr, to))
    pop.sort()
    rng = random.Random(SEED)
    order = list(range(len(pop)))
    rng.shuffle(order)
    out, used = [], set()
    for i in order:
        dep, arr, trip, fr, to = pop[i]
        if trip in used:
            continue
        used.add(trip)
        op, route, head = trips[trip]
        out.append({
            "dep": hhmmss(dep), "arr": hhmmss(arr), "operator": op, "route": route, "headsign": head,
            "from": stops[fr][0], "from_latlon": stops[fr][1:3], "to": stops[to][0], "to_latlon": stops[to][1:3],
            "trip_index": trip,
        })
        if len(out) == N:
            break
    return out, len(pop)


def main() -> None:
    outdir = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data/work/ttcheck/20261210"
    outdir.mkdir(parents=True, exist_ok=True)
    res, md = {}, ["# 照らす区間（12/9 水の時刻表、種 20261210）", ""]
    for bundle, name in CITIES:
        rows, n = pick(bundle)
        res[bundle] = {"city": name, "population": n, "picks": rows}
        md += [f"## {name}（{bundle}、母集団 {n} 区間）", "", "| # | 事業者 | 路線 | 行き先 | 乗る停留所 | 発 | 降りる停留所 | 着 |", "|---|---|---|---|---|---|---|---|"]
        for i, r in enumerate(rows, 1):
            md.append(f"| {i} | {r['operator']} | {r['route']} | {r['headsign']} | {r['from']} | {r['dep']} | {r['to']} | {r['arr']} |")
        md.append("")
        print(f"{name}：母集団 {n} 区間、選んだ {len(rows)}")
    (outdir / "picks.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    (outdir / "picks.md").write_text("\n".join(md), encoding="utf-8")
    print(outdir / "picks.md")


if __name__ == "__main__":
    main()
