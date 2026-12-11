"""見本の家（docs/見本の家.md、12/10）：名前を出す 10 市の束から、市ごとに 2 つの見本の家を規則で選び、site/samples.js に書く。

使い方: python3 -I scripts/sample_homes.py   （束を作り直したら流し直す。tests/test_samples.py が規則どおりかを確かめる）
入力:  site/data/<束>/ の tt.json（時刻表）・base.json（病院・家の側の標柱）・city.json（市の境界）・towns.json（町字・丁目の代表点）
出力:  site/samples.js  export const SAMPLES_BY_CITY = {"<束>": [{"label", "lat", "lon", "deps"|"far_m"}, ...], ...};

1 つ目「<停留所の名前>（中心部）」：市の境界の内側の標柱で、その日に乗れる発（conns の flags の 1）を名前ごとに足し、最も多い名前。
  位置はその名前の標柱のうち発が最も多い標柱。
2 つ目「<町字・丁目の名前>（病院が遠い）」：市の境界の内側で、500m 以内に家の側の標柱がある代表点のうち、
  いちばん近い病院（位置のあるもの、市の外も含む）までの直線距離が最も長いもの。
同点は表の並び（tt.json の stops・towns.json の towns の順）で先。時刻（t）は付けない。
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
BUNDLES = ["m06201", "m23100", "m24201", "m30201", "m33100", "m34100", "m36201", "m41201", "kumamoto", "m44201"]
HOME_M = 500   # 家から停留所までの直線の上限（画面の assumptions.home_m と同じ）


def dist_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """site/calc.js の distM と同じ式。"""
    r = math.pi / 180
    la1, lo1, la2, lo2 = lat1 * r, lon1 * r, lat2 * r, lon2 * r
    x = (lo2 - lo1) * math.cos((la1 + la2) / 2)
    return 6371000 * math.sqrt(x * x + (la2 - la1) * (la2 - la1))


def point_in_ring(lon: float, lat: float, ring: list) -> bool:
    """site/calc.js の pointInRing と同じ。"""
    c = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def read(d: Path, name: str):
    return json.loads((d / name).read_text(encoding="utf-8"))


def center(tt: dict, ring: list) -> dict:
    """1 つ目「中心部」：発の最も多い停留所の名前と、その名前の中で発の最も多い標柱。"""
    stops, conns = tt["stops"], tt["conns"]
    deps = [0] * len(stops)
    for k in range(0, len(conns), 6):
        if conns[k + 5] & 1:
            deps[conns[k + 2]] += 1
    inside = [i for i, s in enumerate(stops) if point_in_ring(s[2], s[1], ring)]
    total: dict = {}
    for i in inside:
        total[stops[i][0]] = total.get(stops[i][0], 0) + deps[i]
    name = None
    for i in inside:   # 同点は表の並びで先
        if name is None or total[stops[i][0]] > total[name]:
            name = stops[i][0]
    pole = None
    for i in inside:
        if stops[i][0] == name and (pole is None or deps[i] > deps[pole]):
            pole = i
    return {"label": f"{name}（中心部）", "lat": stops[pole][1], "lon": stops[pole][2], "deps": total[name]}


def far(base: dict, towns: list, ring: list) -> dict:
    """2 つ目「病院が遠い」：家の側の標柱が 500m 以内にある代表点のうち、いちばん近い病院が最も遠いもの。"""
    hs = [(base["stops"][i][1], base["stops"][i][2]) for i in base["home_stops"]]
    hp = [(h["lat"], h["lon"]) for h in base["hospitals"] if h.get("lat") is not None and h.get("lon") is not None]
    best = None
    for _ward, oaza, chome, _kana, lat, lon in towns:
        if not point_in_ring(lon, lat, ring):
            continue
        if not any(dist_m(lat, lon, a, b) <= HOME_M for a, b in hs):
            continue
        m = min(dist_m(lat, lon, a, b) for a, b in hp)
        if best is None or m > best[0]:   # 同点は表の並びで先
            best = (m, oaza + (f"{chome}丁目" if chome else ""), lat, lon)
    m, name, lat, lon = best
    return {"label": f"{name}（病院が遠い）", "lat": lat, "lon": lon, "far_m": round(m)}


def main() -> None:
    out = {}
    for b in BUNDLES:
        d = SITE / "data" / b
        ring = read(d, "city.json")
        out[b] = [center(read(d, "tt.json"), ring), far(read(d, "base.json"), read(d, "towns.json")["towns"], ring)]
        print(b, *(f"{s['label']} {s['lat']},{s['lon']} {s.get('deps', s.get('far_m'))}" for s in out[b]), sep="\t")
    body = json.dumps(out, ensure_ascii=False, indent=2)
    (SITE / "samples.js").write_text(
        "// 見本の家（docs/見本の家.md、12/10）。scripts/sample_homes.py が束から規則で選んで書く（手で直さない）。\n"
        "// 高知市の 5 つは app.js の SAMPLES。deps は 1 つ目の発の数、far_m は 2 つ目のいちばん近い病院までの距離（m）\n"
        f"export const SAMPLES_BY_CITY = {body};\n", encoding="utf-8")


if __name__ == "__main__":
    main()
