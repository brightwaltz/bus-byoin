"""停留所と家の側のまとまりに、どの市町村にあるかを付ける（国土数値情報 行政区域 N03、2025-01-01 版）。

使い方: python3 scripts/city.py [日 YYYYMMDD]   （roundtrip.py の後）
入力:  data/raw/n03/x/N03-20250101_39.geojson、data/work/<日>/stops.json・groups.json
出力:  data/work/<日>/stop_city.json   {"stops": {停留所: 市町村コード}, "groups": {まとまり: 市町村コード}, "names": {コード: 名前}}
       data/work/<日>/kochi_city.geojson  高知市の境界だけ（地図用）
まとまりの市町村は、その中の標柱の中で多い方（同数なら最初の標柱）。県外・海上などで当たらない標柱は "" にする。
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
N03 = ROOT / "data/raw/n03/x/N03-20250101_39.geojson"


def inside(pt, ring) -> bool:
    x, y = pt
    c = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    work = ROOT / "data/work" / ymd
    feats = json.loads(N03.read_text())["features"]
    polys = []
    names = {}
    for f in feats:
        code = f["properties"]["N03_007"]
        if not code:
            continue
        names[code] = f["properties"]["N03_004"] or ""
        rings = f["geometry"]["coordinates"]
        xs = [p[0] for p in rings[0]]
        ys = [p[1] for p in rings[0]]
        polys.append((min(xs), min(ys), max(xs), max(ys), rings, code))
    stops = json.loads((work / "stops.json").read_text())
    sc = {}
    for sid, s in stops.items():
        pt = (s["lon"], s["lat"])
        hit = ""
        for x0, y0, x1, y1, rings, code in polys:
            if x0 <= pt[0] <= x1 and y0 <= pt[1] <= y1 and inside(pt, rings[0]) \
                    and not any(inside(pt, h) for h in rings[1:]):
                hit = code
                break
        sc[sid] = hit
    groups = json.loads((work / "groups.json").read_text())
    gc = {}
    for g, v in groups.items():
        cnt = Counter(sc[s] for s in v["stops"])
        best = max(cnt.values())
        gc[g] = next(sc[s] for s in v["stops"] if cnt[sc[s]] == best)
    (work / "stop_city.json").write_text(json.dumps({"stops": sc, "groups": gc, "names": names}, ensure_ascii=False))
    kochi = {"type": "FeatureCollection",
             "features": [{"type": "Feature", "properties": {"code": "39201", "name": "高知市"},
                           "geometry": f["geometry"]} for f in feats if f["properties"]["N03_007"] == "39201"]}
    (work / "kochi_city.geojson").write_text(json.dumps(kochi, separators=(",", ":")))
    c = Counter(names.get(v, "（当たらない）") for v in gc.values())
    print(f"まとまり {len(gc)}：" + "・".join(f"{k} {n}" for k, n in c.most_common(12)))
    print(f"標柱 {len(sc)}・当たらない {sum(1 for v in sc.values() if not v)}")


if __name__ == "__main__":
    main()
