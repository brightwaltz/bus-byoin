# -*- coding: utf-8 -*-
"""全国 N0 の 1 段目（11/23 夜）：取ったフィード（data/raw/gtfs-all/*.zip と、11/24 から data/raw/gtfs-extra/*.zip）を 1 本ずつ zip のまま読み、数えるのに要るものを出す。
決め事：作業メモ（非公開）の追記 3。

使い方: python3 -I scripts/nation_scan.py [日 YYYYMMDD（既定 20261209）]
出力（data/work/nation/<日>/、git の外）:
  feeds_scan.json   フィードごと：ライセンス・文の当たり（制限の語）・読めない形の数（frequencies・時刻の空き・乗り降り 2/3）・
                    その日の service・便・使う便・標柱の数・読めなかった理由
  stops_active.tsv  その日に乗るか降りるかできる便のある標柱（feed・stop_id・緯度・経度・乗れる・降りられる）
決まりは ingest と同じ：services_on（calendar と calendar_dates）、location_type が空か 0 の標柱、pickup_type／drop_off_type が 1 なら不可。
N0 では frequencies.txt に載った便と、時刻が両方空の行を含む便を使わない（今の ingest は読めない）。2・3（電話・合図）は乗り降りできるとする。
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from nation_src import all_zips  # noqa: E402   gtfs-all と gtfs-extra（11/24、追記 8）
WORDS = ["禁止", "許可", "許諾", "登録", "承認", "問い合わせ", "問合せ", "無断", "転載", "商用"]   # 熊本の検査 2 の語（「問合せ」は表記ゆれ）
NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def open_feed(z: zipfile.ZipFile) -> dict[str, str]:
    """zip の中の GTFS のファイル名 → zip の中の道。フォルダに入っている形も読む（stops.txt のあるフォルダ）。"""
    names = [n for n in z.namelist() if not n.endswith("/") and "__MACOSX" not in n]
    stops = [n for n in names if n.split("/")[-1] == "stops.txt"]
    if not stops:
        return {}
    base = stops[0][: -len("stops.txt")]
    return {n[len(base):]: n for n in names if n.startswith(base) and "/" not in n[len(base):]}


def rows(z: zipfile.ZipFile, files: dict, name: str):
    if name not in files:
        return
    raw = z.read(files[name])
    for enc in ("utf-8-sig", "cp932"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        text = raw.decode("utf-8", errors="replace")
    r = csv.DictReader(io.StringIO(text))
    r.fieldnames = [f.strip() for f in (r.fieldnames or [])]
    for row in r:
        yield {k: (v or "").strip() for k, v in row.items() if k is not None}


def text_hits(z, files) -> list[dict]:
    out = []
    for name in ("feed_info.txt", "agency.txt", "attributions.txt", "agency_jp.txt"):
        if name not in files:
            continue
        raw = z.read(files[name])
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp932", errors="replace")
        for line in text.splitlines():
            ws = [w for w in WORDS if w in line]
            if ws:
                out.append({"file": name, "words": ws, "line": line[:400]})
    return out


def services_on(z, files, day: dt.date) -> set[str]:
    ymd, wd = day.strftime("%Y%m%d"), day.weekday()
    on = {r["service_id"] for r in rows(z, files, "calendar.txt")
          if r.get("start_date", "9") <= ymd <= r.get("end_date", "") and r.get(NAMES[wd]) == "1"}
    for r in rows(z, files, "calendar_dates.txt"):
        if r.get("date") == ymd:
            (on.add if r.get("exception_type") == "1" else on.discard)(r["service_id"])
    return on


def scan(path: Path, day: dt.date, out_stops) -> dict:
    org, fid = path.stem.split("__", 1)
    res = {"org": org, "feed": fid, "zip_bytes": path.stat().st_size}
    try:
        z = zipfile.ZipFile(path)
    except zipfile.BadZipFile as e:
        res["error"] = f"zip が読めない：{e}"
        return res
    files = open_feed(z)
    if not files or "stop_times.txt" not in files or "trips.txt" not in files:
        res["error"] = f"stops・trips・stop_times のどれかが無い（{sorted(files)[:12]}）"
        return res
    res["files"] = sorted(files)
    res["hits"] = text_hits(z, files)
    info = next(rows(z, files, "feed_info.txt"), {}) or {}
    res["feed_info"] = {k: info.get(k, "") for k in ("feed_publisher_name", "feed_version", "feed_start_date", "feed_end_date")}
    res["agencies"] = [a.get("agency_name", "") for a in rows(z, files, "agency.txt")]
    on = services_on(z, files, day)
    res["services_on"] = len(on)
    freq_trips = {r["trip_id"] for r in rows(z, files, "frequencies.txt")}
    res["frequencies_rows"] = sum(1 for _ in rows(z, files, "frequencies.txt"))
    trips = {r["trip_id"]: r for r in rows(z, files, "trips.txt") if r.get("service_id") in on}
    res["trips_on_day"] = len(trips)
    res["trips_freq_on_day"] = len(freq_trips & set(trips))
    blank_trips, n23 = set(), Counter()
    use = {}   # stop_id -> [乗れる, 降りられる]
    per_trip = {}
    for st in rows(z, files, "stop_times.txt"):
        t = st.get("trip_id")
        if t not in trips or t in freq_trips:
            continue
        if not st.get("arrival_time") and not st.get("departure_time"):
            blank_trips.add(t)
        pu, do = st.get("pickup_type") or "0", st.get("drop_off_type") or "0"
        if pu in ("2", "3"):
            n23["pickup"] += 1
        if do in ("2", "3"):
            n23["drop_off"] += 1
        per_trip.setdefault(t, []).append((int(float(st.get("stop_sequence") or 0)), st["stop_id"], pu != "1", do != "1"))
    res["trips_blank_time"] = len(blank_trips)
    res["rows_23"] = dict(n23)
    for t, sts in per_trip.items():
        if t in blank_trips or len(sts) < 2:
            continue
        sts.sort()
        # 区間 a→b で乗れるのは a の pickup、降りられるのは b の drop（ingest と同じ）。最初の停留所は降りるだけ、最後は乗るだけには使わない
        for i, (_, sid, pu, do) in enumerate(sts):
            u = use.setdefault(sid, [False, False])
            if i < len(sts) - 1 and pu:
                u[0] = True
            if i > 0 and do:
                u[1] = True
    res["trips_used"] = sum(1 for t in per_trip if t not in blank_trips and len(per_trip[t]) >= 2)
    n = 0
    for s in rows(z, files, "stops.txt"):
        if s.get("location_type", "0") not in ("", "0"):
            continue
        u = use.get(s["stop_id"])
        if not u or not (u[0] or u[1]):
            continue
        try:
            lat, lon = float(s["stop_lat"]), float(s["stop_lon"])
        except (KeyError, ValueError):
            continue
        out_stops.write(f"{org}__{fid}\t{s['stop_id']}\t{lat:.6f}\t{lon:.6f}\t{int(u[0])}\t{int(u[1])}\n")
        n += 1
    res["stops_active"] = n
    return res


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    day = dt.datetime.strptime(ymd, "%Y%m%d").date()
    out = ROOT / "data/work/nation" / ymd
    out.mkdir(parents=True, exist_ok=True)
    zips = all_zips()
    res = []
    with open(out / "stops_active.tsv", "w", encoding="utf-8") as fs:
        for i, p in enumerate(zips):
            try:
                r = scan(p, day, fs)
            except Exception as e:   # 1 本の壊れた形で全体を止めない。理由は残す
                r = {"org": p.stem.split("__")[0], "feed": p.stem.split("__", 1)[-1], "error": f"{type(e).__name__}: {e}"[:300]}
            res.append(r)
            if (i + 1) % 50 == 0:
                print(f"{i + 1}/{len(zips)}", flush=True)
    (out / "feeds_scan.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    err = [r for r in res if r.get("error")]
    print(f"フィード {len(res)}・読めなかった {len(err)}・文の当たりのあるもの {sum(1 for r in res if r.get('hits'))}・"
          f"frequencies のあるもの {sum(1 for r in res if r.get('frequencies_rows'))}・時刻の空いた便のあるもの {sum(1 for r in res if r.get('trips_blank_time'))}・"
          f"2/3 の行のあるもの {sum(1 for r in res if r.get('rows_23'))}・その日の便 0 のもの {sum(1 for r in res if not r.get('error') and not r.get('trips_on_day'))}")


if __name__ == "__main__":
    main()
