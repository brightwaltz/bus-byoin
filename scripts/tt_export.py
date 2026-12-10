"""「今から」のための時刻表（site/data/tt.json）。ブラウザが、家の位置と家を出る時刻から前向きの CSA を流す（site/now.js）。

使い方: python3 scripts/tt_export.py [日 YYYYMMDD]   （home_tables.py の後。数秒）
入力:  data/work/<日>/（connections.csv・transfers.json・stops.json）、data/raw/unz-kochi/（便の名前と calendar。ingest.SKIP_FEEDS は除く）、
       site/data/base.json（標柱の並び）
出力:  site/data/tt.json、site/data/shapes.json（地図の線の形。scripts/shapes.py、11/22。data/work/<日>/base_trip_ids.json も読む）
  stops  [[名前, 緯度, 経度], ...]  先頭は base.json の stops と同じ並び（同じ番号で引ける）。その後に残りの標柱
  conns  [dep, arr, from, to, trip, flags] を平らに並べたもの。csa.order_key（dep・arr・seq）の順。
         flags は 1＝from で乗れる、2＝to で降りられる
  trips  [[事業者, 路線, 行き先], ...]（conns の trip の番号で引く）
  foot   [[a, b, 秒], ...]（両方向に当てる。秒は roundtrip.load と同じ式）
  dates  計算に入れた全フィードで走る service_id の集合が <日> と同じ日。画面はこの日だけ「日」に選べる（違う日は便が違う）
  slack  乗り換えの余裕（秒）
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import order_key  # noqa: E402
from home_tables import trip_names  # noqa: E402
from ingest import feed_dirs, services_on  # noqa: E402
from roundtrip import SLACK, WALK_M_PER_MIN, load  # noqa: E402
import shapes  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site/data"


def same_service_dates(day: dt.date) -> list[str]:
    feeds = feed_dirs()   # ingest.SKIP_FEEDS は除く
    ref = {f.name: services_on(f, day) for f in feeds}
    info = json.loads((ROOT / "data/work" / day.strftime("%Y%m%d") / "feeds.json").read_text())["feeds"]
    lo = min(dt.datetime.strptime(f["start"], "%Y%m%d").date() for f in info)
    hi = max(dt.datetime.strptime(f["end"], "%Y%m%d").date() for f in info)
    out, d = [], lo
    while d <= hi:
        if {f.name: services_on(f, d) for f in feeds} == ref:
            out.append(d.strftime("%Y%m%d"))
        d += dt.timedelta(days=1)
    return out


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    work = ROOT / "data/work" / ymd
    conns, _, _, stops, _ = load(work)
    base = json.loads((SITE / "base.json").read_text())
    ids = list(base["stop_ids"])
    used = {c.frm for c in conns} | {c.to for c in conns}
    transfers = json.loads((work / "transfers.json").read_text())
    used |= {a for a, _, _ in transfers} | {b for _, b, _ in transfers}
    ids += sorted(used - set(ids))
    idx = {s: i for i, s in enumerate(ids)}
    out_stops = [list(base["stops"][i]) for i in range(len(base["stop_ids"]))]
    out_stops += [[stops[s]["name"], round(stops[s]["lat"], 6), round(stops[s]["lon"], 6)] for s in ids[len(base["stop_ids"]):]]
    trip_ids = sorted({c.trip for c in conns})
    tidx = {t: i for i, t in enumerate(trip_ids)}
    names = trip_names(set(trip_ids))
    flat = []
    conns = sorted(conns, key=order_key)
    for c in conns:
        flat += [c.dep, c.arr, idx[c.frm], idx[c.to], tidx[c.trip], (1 if c.pickup else 0) | (2 if c.drop else 0)]
    foot = [[idx[a], idx[b], round(m / WALK_M_PER_MIN * 60)] for a, b, m in transfers]
    dates = same_service_dates(dt.datetime.strptime(ymd, "%Y%m%d").date())
    assert ymd in dates
    out = {"day": ymd, "dates": dates, "slack": SLACK, "stops": out_stops, "conns": flat,
           "trips": [names.get(t, ["", "", ""]) for t in trip_ids], "foot": foot}
    (SITE / "tt.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    missing = sum(1 for t in trip_ids if t not in names)
    print(f"tt.json：標柱 {len(out_stops)}（base と同じ並び {len(base['stop_ids'])}）・区間 {len(conns)}・便 {len(trip_ids)}"
          f"（名前なし {missing}）・徒歩 {len(foot)}・同じ便の日 {len(dates)}（{dates[0]}〜{dates[-1]}）・"
          f"{(SITE / 'tt.json').stat().st_size / 1e6:.1f}MB")
    print(shapes.export(SITE, conns, stops, idx, trip_ids, json.loads((work / "base_trip_ids.json").read_text())))


if __name__ == "__main__":
    main()
