"""T2：高知市・南国市の GTFS（5 フィード。SKIP_FEEDS の 2 つは外す）とナビイの病院を、経路の計算（T3）が読む形にそろえる。

使い方: python3 scripts/ingest.py [計算する日 YYYYMMDD]   （既定 20261209、水曜）
入力:  data/raw/unz-kochi/<フィード>/*.txt、data/raw/navii/01-1・01-2 の CSV
出力:  data/work/<日>/ に
  stops.json        停留所（フィードの名前を前に付けた ID・名前・緯度経度）
  connections.csv   その日に走る便の、隣り合う停留所の間の 1 区間ずつ（出発時刻の順）
  transfers.json    近い停留所どうしの徒歩の乗り換え（直線距離 ×1.3、300m まで。i<j の片方向だけ書くので、読む側で両方向にする）
  hospitals.json    行き先の病院（高知市と南国市。excluded.py の病院は外す）と、曜日ごとの外来受付の枠、500m 以内の停留所
  feeds.json        使ったフィードの版と有効期間、その日に走る便の数、外したフィード（skipped_feeds）と理由
  report.txt        数の控え

ここでは判定をしない。歩く速さ・滞在時間などの仮定は T3 で幅として当てる。
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from excluded import EXCLUDE  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
GTFS = ROOT / "data/raw/unz-kochi"
# 計算に入れないフィード（data/raw には残す。tt_export・home_tables もここを読む）。
# どちらも高知市の家・病院の近くに標柱が無く判定を変えない。入れると、日付の選べる範囲（tt.json の dates）が
# そのフィードの版の期限や運行日の違いで縮む（高陵交通の版は 12/30 まで）。外しても base.json・病院ごとの道のり・
# now_check は同じ答えだった（11/21）。嶺北観光も足して試したが、判定 68,480 件中 0 件しか変わらず入れていない。
SKIP_FEEDS = {
    "GTFS-Koryotraffic_Localbus": "高知高陵交通：高知市の家・病院の近くに標柱が無く判定を変えない。入れると日付の選べる範囲が版の期限（20261230）で縮む",
    "GTFS-JRbus_Otochi": "ジェイアール四国バス 大栃線：高知市の家・病院の近くに標柱が無く判定を変えない。入れると日付の選べる範囲が縮む",
}
NAVII = ROOT / "data/raw/navii"
# 行き先に入れる市（高知市・南国市）。南国市は高知大学医学部附属病院と JA 高知病院があるため（T2 で決めた）
CITIES = {("39", "201"): "高知市", ("39", "204"): "南国市"}
NEAR_M = 500       # 病院から停留所までの直線距離の上限
TRANSFER_M = 300   # 徒歩の乗り換えを作る直線距離の上限
DETOUR = 1.3       # 直線距離から道のりへの係数【仮】
DAYS = ["月", "火", "水", "木", "金", "土", "日"]


def rows(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        r = csv.DictReader(f)
        # 列名の前後の空白は落とす（11/24、柳川市のフィードの stop_times.txt が「 arrival_time」。nation_scan.py と同じ）
        r.fieldnames = [k.strip() for k in (r.fieldnames or [])]
        return list(r)


def secs(t: str) -> int:
    h, m, s = (int(x) for x in t.strip().split(":"))
    return h * 3600 + m * 60 + s


def dist_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    x = (lo2 - lo1) * math.cos((la1 + la2) / 2)
    return 6371000 * math.hypot(x, la2 - la1)


def services_on(feed: Path, day: dt.date) -> set[str]:
    ymd, wd = day.strftime("%Y%m%d"), day.weekday()
    names = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    on = {r["service_id"] for r in rows(feed / "calendar.txt")
          if r["start_date"] <= ymd <= r["end_date"] and r[names[wd]] == "1"}
    for r in rows(feed / "calendar_dates.txt"):
        if r["date"] == ymd:
            (on.add if r["exception_type"] == "1" else on.discard)(r["service_id"])
    return on


def feed_dirs() -> list[Path]:
    """計算に入れるフィードのフォルダ（SKIP_FEEDS を除く）。"""
    return sorted(p for p in GTFS.iterdir() if p.is_dir() and p.name not in SKIP_FEEDS)


def load_gtfs(day: dt.date):
    stops, conns, feeds = {}, [], []
    for feed in feed_dirs():
        tag = feed.name.removeprefix("GTFS-") if hasattr(str, "removeprefix") else feed.name[5:]
        info = (rows(feed / "feed_info.txt") or [{}])[0]
        for s in rows(feed / "stops.txt"):
            if s.get("location_type", "0") not in ("", "0"):
                continue  # 駅舎などの親は乗り降りしない
            stops[f"{tag}:{s['stop_id']}"] = {"name": s["stop_name"], "lat": float(s["stop_lat"]),
                                             "lon": float(s["stop_lon"]), "feed": tag}
        on = services_on(feed, day)
        trips = {t["trip_id"]: t for t in rows(feed / "trips.txt") if t["service_id"] in on}
        by_trip = defaultdict(list)
        for st in rows(feed / "stop_times.txt"):
            if st["trip_id"] in trips:
                by_trip[st["trip_id"]].append(st)
        n_conn = 0
        for tid, sts in by_trip.items():
            sts.sort(key=lambda x: int(x["stop_sequence"]))
            for a, b in zip(sts, sts[1:]):
                dep = secs(a["departure_time"] or a["arrival_time"])
                arr = secs(b["arrival_time"] or b["departure_time"])
                # pickup：a で乗れるか、drop：b で降りられるか（1＝不可）
                conns.append((dep, arr, f"{tag}:{a['stop_id']}", f"{tag}:{b['stop_id']}", f"{tag}:{tid}",
                              trips[tid]["route_id"], int(a.get("pickup_type") or 0) != 1,
                              int(b.get("drop_off_type") or 0) != 1, int(a["stop_sequence"])))
                n_conn += 1
        feeds.append({"feed": tag, "publisher": info.get("feed_publisher_name", ""),
                      "version": info.get("feed_version", ""), "start": info.get("feed_start_date", ""),
                      "end": info.get("feed_end_date", ""), "trips_on_day": len(by_trip), "connections": n_conn})
    conns.sort(key=lambda c: (c[0], c[1], c[8]))
    return stops, conns, feeds


def load_hospitals(stops: dict) -> list[dict]:
    fac = rows(NAVII / "01-1_hospital_facility_info_20260601.csv")
    keep = {}
    for r in fac:
        city = CITIES.get((r["都道府県コード"], r["市区町村コード"]))
        if not city or r["ID"] in EXCLUDE:
            continue
        lat, lon = r["所在地座標（緯度）"], r["所在地座標（経度）"]
        keep[r["ID"]] = {
            "id": r["ID"], "name": r["正式名称"], "city": city, "address": r["所在地"],
            "lat": float(lat) if lat else None, "lon": float(lon) if lon else None,
            "url": r["案内用ホームページアドレス"], "beds": r["合計病床数"],
            # 定義書：「毎週決まった曜日に休診」「祝日に休診」は 0＝休診・1＝診療（列名と逆の向きなので注意）
            "open_weekly": [d for d in DAYS if r[f"毎週決まった曜日に休診（{d}）"] == "1"],
            "open_holiday": r["祝日に休診"] == "1",
            "departments": {},
        }
    for r in rows(NAVII / "01-2_hospital_speciality_hours_20260601.csv"):
        h = keep.get(r["ID"])
        if not h:
            continue
        dep = h["departments"].setdefault(r["診療科目名"], {"code": r["診療科目コード"], "slots": []})
        slot = {"slot": r["診療時間帯"], "reception": {}, "consult": {}}
        for d in DAYS + ["祝"]:
            a, b = r[f"{d}_外来受付開始時間"], r[f"{d}_外来受付終了時間"]
            if a or b:
                slot["reception"][d] = [a, b]
            a, b = r[f"{d}_診療開始時間"], r[f"{d}_診療終了時間"]
            if a or b:
                slot["consult"][d] = [a, b]
        dep["slots"].append(slot)
    out = []
    for h in keep.values():
        near = []
        if h["lat"] is not None:
            p = (h["lat"], h["lon"])
            near = sorted(({"stop": sid, "name": s["name"], "feed": s["feed"], "m": round(dist_m(p, (s["lat"], s["lon"])))}
                           for sid, s in stops.items() if dist_m(p, (s["lat"], s["lon"])) <= NEAR_M), key=lambda x: x["m"])
        h["near_stops"] = near
        out.append(h)
    return sorted(out, key=lambda h: (h["city"] != "高知市", h["id"]))


def transfers(stops: dict) -> list[list]:
    ids = list(stops)
    out = []
    # 0.01 度（約 1km）の升で近いものだけ比べる
    grid = defaultdict(list)
    for i in ids:
        grid[(int(stops[i]["lat"] * 100), int(stops[i]["lon"] * 100))].append(i)
    for i in ids:
        a = stops[i]
        gy, gx = int(a["lat"] * 100), int(a["lon"] * 100)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for j in grid.get((gy + dy, gx + dx), []):
                    if j <= i:
                        continue
                    d = dist_m((a["lat"], a["lon"]), (stops[j]["lat"], stops[j]["lon"]))
                    if d <= TRANSFER_M:
                        out.append([i, j, round(d * DETOUR)])
    return out


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    day = dt.datetime.strptime(ymd, "%Y%m%d").date()
    out = ROOT / "data/work" / ymd
    out.mkdir(parents=True, exist_ok=True)
    stops, conns, feeds = load_gtfs(day)
    # 同じ週の月〜金で走る service の集合が同じなら「平日」とみなせる
    monday = day - dt.timedelta(days=day.weekday())
    week = [{f.name: sorted(services_on(f, monday + dt.timedelta(days=i))) for f in feed_dirs()}
            for i in range(5)]
    same_weekdays = all(w == week[0] for w in week)
    hosp = load_hospitals(stops)
    tr = transfers(stops)
    (out / "stops.json").write_text(json.dumps(stops, ensure_ascii=False))
    with (out / "connections.csv").open("w", newline="") as f:
        w = csv.writer(f)
        # seq：便の中の順番。同じ分に続く区間（0 分で着く）を、便の順に並べるために要る
        w.writerow(["dep", "arr", "from", "to", "trip", "route", "pickup", "drop", "seq"])
        conns = [c[:6] + (int(c[6]), int(c[7]), c[8]) for c in conns]
        w.writerows(conns)
    (out / "transfers.json").write_text(json.dumps(tr, ensure_ascii=False))
    (out / "hospitals.json").write_text(json.dumps(hosp, ensure_ascii=False, indent=1))
    (out / "feeds.json").write_text(json.dumps({"day": ymd, "weekday": DAYS[day.weekday()],
                                                "same_services_mon_to_fri": same_weekdays, "feeds": feeds,
                                                "skipped_feeds": [{"feed": k[5:], "why": v} for k, v in SKIP_FEEDS.items()]},
                                               ensure_ascii=False, indent=1))
    lines = [f"計算する日 {ymd}（{DAYS[day.weekday()]}）・同じ週の月〜金で走る service が同じ：{'はい' if same_weekdays else 'いいえ'}", f"停留所 {len(stops)}・区間 {len(conns)}・徒歩の乗り換え {len(tr)}"]
    for fd in feeds:
        lines.append(f"  {fd['feed']}: 便 {fd['trips_on_day']}・区間 {fd['connections']}・有効 {fd['start']}〜{fd['end']}")
    for k, why in SKIP_FEEDS.items():
        lines.append(f"外したフィード {k[5:]}：{why}")
    for city in CITIES.values():
        hs = [h for h in hosp if h["city"] == city]
        lines.append(f"{city}の病院 {len(hs)}：座標なし {sum(h['lat'] is None for h in hs)}・"
                     f"500m 以内に停留所なし {sum(h['lat'] is not None and not h['near_stops'] for h in hs)}・"
                     f"受付の時刻が平日のどこかにある {sum(any(any(d in s['reception'] for d in DAYS[:5]) for dp in h['departments'].values() for s in dp['slots']) for h in hs)}")
    for hid, why in EXCLUDE.items():
        lines.append(f"外した病院 {hid}：{why}")
    for h in hosp:
        if h["city"] != "高知市" or not h["near_stops"]:
            tag = "停留所なし" if not h["near_stops"] else f"最寄り {h['near_stops'][0]['name']}（{h['near_stops'][0]['feed']}）{h['near_stops'][0]['m']}m"
            lines.append(f"  [{h['city']}] {h['name']}：{tag}")
    (out / "report.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
