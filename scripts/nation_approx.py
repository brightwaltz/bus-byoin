# -*- coding: utf-8 -*-
"""全国 N1：--stops の標本を作る前に選ぶための、市区町村ごとの時刻表データの標柱の数（近似）。nation_build_all.py の並び順にも使う。

使い方: python3 -I scripts/nation_approx.py
- 対象は停留所の近い病院がある市区町村（11/24 の追記 7 から、そろいの線では絞らない）。
- 標柱の市区町村は、町字の代表点の最寄りで近似する（11/23 の sample_pick.py と同じ）。
出力: data/work/nation/<日>/approx_by_city.json  {"<5 桁>": {"stops": 数, "feeds": [...]}}
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nation_count import ABR, Grid, city_map, csv_zip  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
W = ROOT / "data/work/nation/20261209"


def main() -> None:
    c = json.loads((W / "count.json").read_text(encoding="utf-8"))
    good = {x["city"]: x for x in c["cities"] if x["near"] > 0}
    use = {f["feed"] for f in c["feeds"] if f["use"]}
    cmap = city_map()
    tp = []
    for zp in sorted(ABR.glob("mt_town_pos_pref*.csv.zip")):
        for r in csv_zip(zp):
            cc = cmap.get(r["lg_code"][:5])
            if r["rep_lat"] and cc:
                tp.append((float(r["rep_lat"]), float(r["rep_lon"]), cc[2]))
    tg = Grid(tp, cell=0.02)
    nst, feeds = defaultdict(int), defaultdict(set)
    for line in open(W / "stops_active.tsv", encoding="utf-8"):
        f, sid, la, lo, _, _ = line.rstrip("\n").split("\t")
        if f not in use:
            continue
        t, _ = tg.nearest(float(la), float(lo))
        if t and t[2] in good:
            nst[t[2]] += 1
            feeds[t[2]].add(f)
    out = {k: {"stops": nst[k], "feeds": sorted(feeds[k])} for k in good}
    (W / "approx_by_city.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    seirei = sorted({m for code, (_, _, m) in cmap.items() if code != m})
    part = [k for k, x in good.items() if x["ratio"] is None or x["ratio"] < 0.8]
    print(f"市区町村 {len(out)}（一部の層 {len(part)}）")
    for k in sorted((k for k in part if k in seirei), key=lambda k: -nst[k]):
        print("政令市", k, good[k]["name"], "標柱", nst[k], "フィード", len(feeds[k]), "病院", good[k]["near"], "そろい", good[k]["ratio"])


if __name__ == "__main__":
    main()
