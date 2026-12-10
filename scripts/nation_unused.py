# -*- coding: utf-8 -*-
"""全国（11/24）：GTFS データリポジトリの一覧にあるのに、判定に使っていないフィードの表。「公開されているものは全国を対象にカバーする」ための材料。

使い方: python3 -I scripts/nation_unused.py
出力: data/work/nation/<日>/unused_feeds.json と、理由ごとの本数（標準出力）
- 「その日に使える標柱 0」は、12/7（月）〜12/13（日）の曜日ごとの便の数で分ける（水曜だけ無い・平日に無い・期限切れ など）。
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import zipfile
from collections import Counter
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nation_src import raw_zip  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DAY = "20261209"
W = ROOT / "data/work/nation" / DAY
WD = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
JA = "月火水木金土日"


def rows(zf: zipfile.ZipFile, name: str) -> list[dict]:
    n = [x for x in zf.namelist() if x.split("/")[-1] == name]
    return list(csv.DictReader(io.TextIOWrapper(zf.open(n[0]), encoding="utf-8-sig"))) if n else []


def week(zp: Path) -> tuple[dict, str]:
    zf = zipfile.ZipFile(zp)
    cal, cd, trips = rows(zf, "calendar.txt"), rows(zf, "calendar_dates.txt"), rows(zf, "trips.txt")
    out = {}
    for k in range(7):
        d = dt.date(2026, 12, 7) + dt.timedelta(k)
        ds = d.strftime("%Y%m%d")
        s = {r["service_id"] for r in cal if r["start_date"] <= ds <= r["end_date"] and r[WD[d.weekday()]] == "1"}
        for r in cd:
            if r["date"] == ds:
                (s.add if r["exception_type"] == "1" else s.discard)(r["service_id"])
        out[JA[k]] = sum(1 for t in trips if t["service_id"] in s)
    last = max([r["end_date"] for r in cal] + [r["date"] for r in cd if r["exception_type"] == "1"], default="")
    return out, last


def main() -> None:
    c = json.loads((W / "count.json").read_text(encoding="utf-8"))
    res = []
    for f in c["feeds"]:
        if f["use"]:
            continue
        r = {"feed": f["feed"], "pref": f["pref"], "license": f["license"], "why": f["why"]}
        if f["why"] == "その日に使える標柱 0":
            wk, last = week(raw_zip(f["feed"]))
            r["week"], r["last"] = wk, last
            wkd = sum(wk[x] for x in "月火水木金")
            r["kind"] = ("期限が 12/9 より前" if last and last < DAY else
                         "水曜は無いが、ほかの平日に走る" if wkd and not wk["水"] else
                         "水曜に走るが、時刻が空いている" if wk["水"] else
                         "土日だけ走る" if wk["土"] or wk["日"] else "12/7〜12/13 に走る便が無い")
        else:
            r["kind"] = f["why"]
        res.append(r)
    (W / "unused_feeds.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"使っていないフィード {len(res)} 本（一覧 {len(c['feeds'])} 本中）")
    for k, n in Counter(r["kind"] for r in res).most_common():
        print(f"  {k}：{n} 本　" + "・".join(r["feed"] for r in res if r["kind"] == k))


if __name__ == "__main__":
    main()
