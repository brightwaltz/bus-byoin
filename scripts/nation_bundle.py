# -*- coding: utf-8 -*-
"""全国 N1（11/23 夜〜）：市区町村 1 つ（政令市は区をまとめた市）の束を作る。形と決まりは scripts/city_bundle.py（熊本）と同じ。
決め事：作業メモ（非公開）の追記 3。

使い方: python3 -I scripts/nation_bundle.py <5 桁の市区町村コード（政令市は市のコード。例 43100）>   （scripts/nation_count.py の後）
熊本（city_bundle.py）との違い：
  - 設定を手で書かず、ABR の市の一覧・ナビイ・数えた結果（data/work/nation/<日>/count.json の「使う」フィード）から作る。
  - 入れるフィードは、使うフィードのうち「その日に使える標柱」（stops_active.tsv）が、市区町村の中・境界から HOME_M 以内・
    市区町村の病院から NEAR_M 以内のどれかにあるもの。
  - フィードは zip から data/raw/unz-all/GTFS-<組織>__<フィード>/ に 1 回だけ展開し、市区町村ごとの入れ物
    （data/work/<鍵>/feeds/）からは記号のリンクで指す。
  - 便は、家の側の標柱か病院の近くの標柱に 1 回でも停まるものだけ残す（県全体を走る事業者の便を全部は入れない）。
    市区町村の外だけを走る便を乗り継ぎの間に挟む道（3 本乗る道の真ん中など）は落ちる。正解（city_truth.py）も同じ束から出す。
  - 選べる日付を探す範囲は 11/24 から、入れたフィードの一覧の有効期限の最も早い日（2027-03-31 を上限）まで。
  - 鍵（ファイルの置き場の名前）は m<5 桁>（例 m43100）。熊本の試し（kumamoto）とは別に作る。
出力は city_bundle.py と同じ（site/data/<鍵>/・data/work/<鍵>/<日>/）。設定は data/work/<鍵>/config.json に残す（city_towns.py が読む）。
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os
import random
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ingest  # noqa: E402
from city import inside  # noqa: E402
from city_bundle import (N_SAMPLES, SAMPLE_SEED, active_trips, home_stops, ring_area, tag_of, trip_names,  # noqa: E402
                         trips_by_service, union_outline)
from csa import order_key  # noqa: E402
from home_tables import HOME_M, K, WEEKDAYS, seg_dist_m  # noqa: E402
from nation_count import city_map, dist_m  # noqa: E402
from nation_src import download_rows, listing as load_listing, raw_zip  # noqa: E402
from roundtrip import (DETOUR, END_OF_DAY, SLACK, STAY_LONG, STAY_SHORT, WALK_M_PER_MIN, load,  # noqa: E402
                       walk_s, windows)

ROOT = Path(__file__).resolve().parent.parent
DAY = "20261209"
RANGE_FROM, RANGE_CAP = "20261124", "20270331"
UNZ = ROOT / "data/raw/unz-all"
NOTE = "自動計算・事業者の時刻表との照合なし"


def extract(key: str) -> Path:
    """zip の GTFS のファイルだけを UNZ/GTFS-<key>/ に平らに展開する（展開済みなら何もしない）。"""
    out = UNZ / f"GTFS-{key}"
    if (out / ".done").exists():
        return out
    out.mkdir(parents=True, exist_ok=True)
    z = zipfile.ZipFile(raw_zip(key))   # gtfs-all か gtfs-extra（11/24、追記 8）
    names = [n for n in z.namelist() if not n.endswith("/") and "__MACOSX" not in n]
    st = [n for n in names if n.split("/")[-1] == "stops.txt"][0]
    base = st[: -len("stops.txt")]
    for n in names:
        if n.startswith(base) and "/" not in n[len(base):] and n.endswith(".txt"):
            (out / n[len(base):]).write_bytes(z.read(n))
    (out / ".done").write_text("")
    return out


def trip_sigs(feed: Path) -> dict:
    """便 → 中身の印（路線・停まる順の標柱・着く時刻・出る時刻・乗り降りの印）。曜日ごとに便の ID を振り直すフィードがあるので
    （熊本の産交バスは水曜の便 2,401 本のうち 1,987 本の ID が月曜に無い。時刻は同じ）、曜日と日付は ID ではなく中身で比べる（追記 5、11/23 夜）"""
    trips = {t["trip_id"]: t.get("route_id", "") for t in ingest.rows(feed / "trips.txt")}
    by = defaultdict(list)
    for st in ingest.rows(feed / "stop_times.txt"):
        by[st["trip_id"]].append((float(st.get("stop_sequence") or 0), st["stop_id"], st.get("arrival_time", ""),
                                  st.get("departure_time", ""), st.get("pickup_type") or "0", st.get("drop_off_type") or "0"))
    return {t: (trips[t], tuple(x[1:] for x in sorted(v))) for t, v in by.items() if t in trips}


def day_sigs(feed: Path, tbs: dict, sig: dict, d: dt.date) -> Counter:
    return Counter(sig.get(t, ("?", t)) for t in active_trips(feed, tbs, d))


def covers(big: Counter, small: Counter) -> bool:
    return all(big[k] >= n for k, n in small.items())


def holidays() -> set[str]:
    """内閣府「国民の祝日」の CSV（data/raw/holidays/syukujitsu.csv、Shift_JIS、11/23 取得）の日付 YYYYMMDD"""
    raw = (ROOT / "data/raw/holidays/syukujitsu.csv").read_bytes().decode("cp932")
    out = set()
    for line in raw.splitlines()[1:]:
        y, m, dd = (int(x) for x in line.split(",")[0].split("/"))
        out.add(f"{y:04d}{m:02d}{dd:02d}")
    return out


def listing_credit_name(credit_feeds: list) -> str:
    """出典に書く一覧の名前。12/3 の一覧から入れた行（11/23 の一覧と違う行、決め事 追記 13）を使う束だけ、その旨を足す。
    それ以外の束は前と同じ文になる（作り直さなくてよい）。"""
    raw = ROOT / "data/raw/gtfs-all"
    old = {(r["organization_id"], r["feed_id"]): r
           for r in json.loads((raw / "listing_20261123.json").read_text(encoding="utf-8"))["body"]}
    late = {f"{r['organization_id']}__{r['feed_id']}"
            for r in json.loads((raw / "listing_20261203_merged.json").read_text(encoding="utf-8"))["body"]
            if old.get((r["organization_id"], r["feed_id"])) != r}
    names = sorted({f["feed_name"] for f in credit_feeds if f["feed"] in late})
    tail = f"。{'・'.join(names)} は 2026-12-03 取得の一覧から" if names else ""
    return f"GTFS データリポジトリのフィードの一覧（2026-11-23 取得{tail}）"


def config(code5: str) -> dict:
    cmap = city_map()
    codes = sorted(c for c, (_, _, merged) in cmap.items() if merged == code5)
    assert codes, f"市区町村コード {code5} が ABR の市の一覧に無い"
    pref, name, _ = cmap[code5]
    pc = code5[:2]
    # 政令市は市の行（区なし）と区の行がある。N03・ナビイで使うのは区のコード（市の行のコードは使われない）
    if len(codes) > 1:
        codes = [c for c in codes if c != code5]
    return {
        "key": f"m{code5}", "code": code5, "name": name, "pref": pref, "codes": codes,
        "navii": [[c[:2], c[2:]] for c in codes],
        "n03": f"data/raw/n03/x{pc}/N03-20250101_{pc}.geojson",
        "n03_url": f"https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_{pc}_GML.zip",
        "day": DAY, "abr_towns": f"data/raw/abr/all/mt_town_pos_pref{pc}.csv.zip",
        "listing": "data/raw/gtfs-all/listing_20261203_merged.json（11/23 の一覧に 12/3 の 4 本を足したもの）＋ data/raw/gtfs-extra/listing_extra.json（scripts/nation_src.py）",
        "note": NOTE,
    }


def main() -> None:
    code5 = sys.argv[1]
    pick_only = "--pick-only" in sys.argv[2:]   # 入れるフィードだけを JSON で出して終わる（11/24、足した公開元で作り直す市区町村を選ぶ）
    C = config(code5)
    key, ymd = C["key"], C["day"]
    day = dt.datetime.strptime(ymd, "%Y%m%d").date()
    work_root = ROOT / "data/work" / key
    work = work_root / ymd
    site = ROOT / "site/data" / key
    work.mkdir(parents=True, exist_ok=True)
    site.mkdir(parents=True, exist_ok=True)
    codes = set(C["codes"])
    lines = [f"{C['pref']}{C['name']}（{key}、区のコード {len(codes)}）・計算する日 {ymd}（{ingest.DAYS[day.weekday()]}）"]

    # 0. 市区町村の境界（N03）と病院の位置（ナビイ）。フィードを選ぶのに使う
    feats = [f for f in json.loads((ROOT / C["n03"]).read_text())["features"] if f["properties"]["N03_007"] in codes]
    assert feats, f"N03 に {sorted(codes)} が無い"
    polys = []
    for f in feats:
        g = f["geometry"]
        parts = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        for rings in parts:
            xs = [p[0] for p in rings[0]]
            ys = [p[1] for p in rings[0]]
            polys.append((min(xs), min(ys), max(xs), max(ys), rings, f["properties"]["N03_007"]))
    outline, edge_counts = union_outline([p[4][0] for p in polys])
    outline.sort(key=ring_area, reverse=True)
    ring = [list(p) for p in outline[0]]
    bx0, by0 = min(p[0] for p in polys), min(p[1] for p in polys)
    bx1, by1 = max(p[2] for p in polys), max(p[3] for p in polys)
    pad = 0.01

    def in_city(lat, lon) -> str:
        if not (bx0 <= lon <= bx1 and by0 <= lat <= by1):
            return ""
        return next((code for x0, y0, x1, y1, rings, code in polys
                     if x0 <= lon <= x1 and y0 <= lat <= y1 and inside((lon, lat), rings[0])
                     and not any(inside((lon, lat), h) for h in rings[1:])), "")

    def near_ring(lat, lon) -> bool:
        if not (bx0 - pad <= lon <= bx1 + pad and by0 - pad <= lat <= by1 + pad):
            return False
        return any(seg_dist_m(lat, lon, a, b) <= HOME_M for a, b in zip(ring, ring[1:]))

    navii = {tuple(x) for x in C["navii"]}
    hpts = []
    with open(ROOT / "data/raw/navii/01-1_hospital_facility_info_20260601.csv", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if (r["都道府県コード"], r["市区町村コード"]) in navii and r["所在地座標（緯度）"]:
                hpts.append((float(r["所在地座標（緯度）"]), float(r["所在地座標（経度）"])))

    # 1. 入れるフィード
    nat = ROOT / "data/work/nation" / ymd
    use = {f["feed"] for f in json.loads((nat / "count.json").read_text())["feeds"] if f["use"]}
    scan = {f"{r['org']}__{r['feed']}": r for r in json.loads((nat / "feeds_scan.json").read_text())}
    pick, why = set(), Counter()
    with open(nat / "stops_active.tsv", encoding="utf-8") as f:
        for line in f:
            feed, sid, lat, lon, _, _ = line.rstrip("\n").split("\t")
            if feed not in use or feed in pick:
                continue
            la, lo = float(lat), float(lon)
            if in_city(la, lo):
                pick.add(feed)
                why["市区町村の中"] += 1
            elif near_ring(la, lo):
                pick.add(feed)
                why["境界から HOME_M 以内"] += 1
            elif any(dist_m((la, lo), h) <= ingest.NEAR_M for h in hpts):
                pick.add(feed)
                why["病院から NEAR_M 以内"] += 1
    # 時刻の空いた便・frequencies のあるフィードは、扱いを決めるまで入れない（決め事の追記 3：数を見てから決める）
    held = sorted(f for f in pick if scan[f].get("trips_blank_time") or scan[f].get("trips_freq_on_day"))
    pick -= set(held)
    if pick_only:
        print(json.dumps({"code": code5, "pick": sorted(pick), "held": held}, ensure_ascii=False))
        return
    assert pick, "入れるフィードが無い"
    lines.append(f"入れるフィード {len(pick)}（{dict(why)}）・保留（時刻の空き・frequencies）{held}")
    fd = work_root / "feeds"
    fd.mkdir(parents=True, exist_ok=True)
    for p in fd.iterdir():
        if p.is_symlink():
            p.unlink()
    for k in sorted(pick):
        os.symlink(extract(k), fd / f"GTFS-{k}")

    # 2. ingest と同じ（入れ物だけ差し替える）
    ingest.GTFS = fd
    ingest.SKIP_FEEDS = {}
    ingest.CITIES = {tuple(x): C["name"] for x in C["navii"]}
    feed_dirs = ingest.feed_dirs()
    stops, conns, feeds = ingest.load_gtfs(day)
    hosp = ingest.load_hospitals(stops)
    sc = {sid: in_city(s["lat"], s["lon"]) for sid, s in stops.items()}
    S = home_stops(stops, sc, codes, ring)
    region = set(S) | {x["stop"] for h in hosp for x in h["near_stops"]}
    keep = {c[4] for c in conns if c[2] in region or c[3] in region}
    n_all_conns, n_all_stops = len(conns), len(stops)
    conns = [c for c in conns if c[4] in keep]
    used = {c[2] for c in conns} | {c[3] for c in conns} | region
    stops = {s: v for s, v in stops.items() if s in used}
    for fdd in feeds:
        fdd["connections_kept"] = sum(1 for c in conns if c[4].startswith(fdd["feed"] + ":"))
    lines.append(f"便を絞った：区間 {n_all_conns} → {len(conns)}・標柱 {n_all_stops} → {len(stops)}"
                 f"（家の側の標柱か病院の近くの標柱に停まる便 {len(keep)}）")
    tr = ingest.transfers(stops)
    (work / "stops.json").write_text(json.dumps(stops, ensure_ascii=False))
    with (work / "connections.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["dep", "arr", "from", "to", "trip", "route", "pickup", "drop", "seq"])
        w.writerows([c[:6] + (int(c[6]), int(c[7]), c[8]) for c in conns])
    (work / "transfers.json").write_text(json.dumps(tr, ensure_ascii=False))
    (work / "hospitals.json").write_text(json.dumps(hosp, ensure_ascii=False, indent=1))

    # 3. 曜日（city_bundle.py の 2 と同じ）
    tbs = {f.name: trips_by_service(f) for f in feed_dirs}
    monday = day - dt.timedelta(days=day.weekday())
    week = [monday + dt.timedelta(days=i) for i in range(5)]
    sigs = {f.name: trip_sigs(f) for f in feed_dirs}
    week_trips = {f.name: [day_sigs(f, tbs[f.name], sigs[f.name], d) for d in week] for f in feed_dirs}
    same_trips = all(all(x == v[0] for x in v) for v in week_trips.values())
    same_services = all(len({frozenset(ingest.services_on(f, d)) for d in week}) == 1 for f in feed_dirs)
    by_weekday = {tag_of(f): {WEEKDAYS[i]: sum(week_trips[f.name][i].values()) for i in range(5)} for f in feed_dirs}
    differ = {t: v for t, v in by_weekday.items() if len(set(v.values())) > 1}
    # 曜日（追記 5、11/23 夜）：選べる曜日は、計算日（水）の便が全部走る曜日だけ（どのフィードでも、その曜日の便の集合が水曜の便の集合を含む）。
    # 便の多い曜日は水曜の時刻表で控えめに出す。走らない便がある曜日（例：あま市の循環バスは月・木に 0 便）は出さない
    wi = day.weekday()
    ok_days = [WEEKDAYS[i] for i in range(5)
               if all(covers(week_trips[f.name][i], week_trips[f.name][wi]) for f in feed_dirs)]
    more = [WEEKDAYS[i] for i in range(5) if WEEKDAYS[i] in ok_days and i != wi
            and any(week_trips[f.name][i] != week_trips[f.name][wi] for f in feed_dirs)]
    dropped = [w for w in WEEKDAYS if w not in ok_days]
    wd = ingest.DAYS[wi]
    text = (f"月〜金は同じ便です（{day.month}/{day.day}（{wd}）の時刻表で計算しています）" if same_trips else
            f"{'・'.join(ok_days)}曜日は {day.month}/{day.day}（{wd}）の時刻表で計算しています"
            + (f"（{'・'.join(more)}曜日は実際には便が少し多く、もっと通えることがあります）" if more else "")
            + (f"。{'・'.join(dropped)}曜日は、{wd}曜日の便の一部が走らないので出していません" if dropped else ""))
    weekday_rule = {
        "timetable_day": ymd, "timetable_weekday": wd,
        "same_trips_mon_to_fri": same_trips, "same_services_mon_to_fri": same_services,
        "week": [d.strftime("%Y%m%d") for d in week], "trips_by_weekday": by_weekday,
        "weekdays_ok": ok_days, "weekdays_more_trips": more, "weekdays_dropped": dropped, "text": text,
    }
    (work / "feeds.json").write_text(json.dumps({"day": ymd, "weekday": ingest.DAYS[day.weekday()],
                                                "same_services_mon_to_fri": same_services, "weekday_rule": weekday_rule,
                                                "feeds": feeds, "skipped_feeds": held}, ensure_ascii=False, indent=1))
    lines.append(f"同じ週の月〜金で走る便が同じ：{'はい' if same_trips else 'いいえ'}（service の集合が同じ：{'はい' if same_services else 'いいえ'}）"
                 f"・選べる曜日 {ok_days}・便の多い曜日 {more}・出さない曜日 {dropped}")
    for t, v in differ.items():
        lines.append(f"  曜日で便の数が違う {t}：" + "・".join(f"{d} {n}" for d, n in v.items()))

    # 4. 選べる日付（city_bundle.py の 3 と同じ。範囲は一覧の有効期限から）
    listing = load_listing()
    ends = [listing[tuple(k.split("__", 1))]["latest_feed_end_date"].replace("-", "") for k in pick]
    hi_s = min(min(ends), RANGE_CAP)
    ref = {f.name: day_sigs(f, tbs[f.name], sigs[f.name], day) for f in feed_dirs}
    lo, hi = (dt.datetime.strptime(x, "%Y%m%d").date() for x in (RANGE_FROM, hi_s))
    dates, d, why_not = [], lo, Counter()
    hol = holidays()
    while d <= hi:
        # 土日・祝日（内閣府の一覧）・年末年始（12/29〜1/3）は、便が水曜と同じでも選ばせない。病院の受付が平日と違うため
        # （追記 6、11/23 夜 22 時。便が毎日同じフィードだけの市区町村で、土日や祝日が選べる日付に入っていた）
        ds = d.strftime("%Y%m%d")
        if d.weekday() >= 5 or ds in hol or (d.month == 12 and d.day >= 29) or (d.month == 1 and d.day <= 3):
            why_not["土日・祝日・年末年始"] += 1
            d += dt.timedelta(days=1)
            continue
        diff = [f for f in feed_dirs if day_sigs(f, tbs[f.name], sigs[f.name], d) != ref[f.name]]
        if not diff:
            dates.append(d.strftime("%Y%m%d"))
        else:
            why_not[",".join(tag_of(f) for f in diff)[:200]] += 1
        d += dt.timedelta(days=1)
    assert ymd in dates
    lines.append(f"選べる日付（{RANGE_FROM}〜{hi_s}、全フィードの便の中身が {ymd} と同じ日）{len(dates)}：{' '.join(dates[:40])}")
    for k, n in why_not.most_common(5):
        lines.append(f"  違う日 {n} 日：{k}")

    # 5. 境界の記録
    lines.append(f"市区町村の境界：ポリゴン {len(polys)} → 外周 {len(outline)} 本（辺の出た回数の内訳 {dict(edge_counts)}）。"
                 f"使うのは最も大きい 1 本（点 {len(ring)}）")
    ring5 = [[round(p[0], 5), round(p[1], 5)] for p in ring]

    # 6. base.json（city_bundle.py の 5・6 と同じ）
    near = {h["id"]: {x["stop"]: walk_s(x["m"]) for x in h["near_stops"]} for h in hosp}
    stop_ids = sorted(set(S) | {x for nb in near.values() for x in nb})
    idx = {s: i for i, s in enumerate(stop_ids)}
    first_dep = min(c[0] for c in conns)
    assert first_dep > walk_s(HOME_M), "始発が家から標柱まで歩く最大より早い（a の代用が成り立たない）"
    lines.append(f"家の側の標柱 {len(S)}（市区町村の中 {sum(1 for s in S if sc[s] in codes)}、境界から {HOME_M}m 以内の外 "
                 f"{sum(1 for s in S if sc[s] not in codes)}）・base の標柱 {len(stop_ids)}・始発 {first_dep // 3600}:{first_dep % 3600 // 60:02d}")
    skipped = Counter()
    hospitals_out = []
    for h in hosp:
        wins = {dd: [[w["start"], w["end"], w["departments"]] for w in windows(h, dd, skipped)] for dd in WEEKDAYS}
        hospitals_out.append({
            "id": h["id"], "name": h["name"], "city": h["city"], "address": h["address"], "lat": h["lat"],
            "lon": h["lon"], "url": h["url"], "beds": h["beds"],
            "open": [dd for dd in WEEKDAYS if dd in h.get("open_weekly", [])],
            "near": [[idx[x], w] for x, w in near[h["id"]].items()],
            "nearest_m": min((x["m"] for x in h["near_stops"]), default=None),
            "windows": wins, "departments": sorted({n for dd in WEEKDAYS for w in wins[dd] for n in w[2]}),
        })
    agency = {tag_of(f): "・".join(a["agency_name"] for a in ingest.rows(f / "agency.txt")) for f in feed_dirs}
    base = {
        "city": key, "city_name": C["name"], "pref": C["pref"], "note": C["note"],
        "day": ymd, "weekday_of_day": ingest.DAYS[day.weekday()], "weekdays": ok_days, "weekday_rule": weekday_rule,
        "codes": sorted(codes), "feeds": [dict(f, operator=agency[f["feed"]]) for f in feeds],
        "assumptions": {"walk_m_per_min": WALK_M_PER_MIN, "detour": DETOUR, "slack_s": SLACK,
                        "stay_short_s": STAY_SHORT, "stay_long_s": STAY_LONG, "home_m": HOME_M, "max_rides": K,
                        "hospital_stop_m": ingest.NEAR_M, "transfer_m": ingest.TRANSFER_M, "end_of_day_s": END_OF_DAY},
        "stops": [[stops[s]["name"], round(stops[s]["lat"], 6), round(stops[s]["lon"], 6)] for s in stop_ids],
        "stop_ids": stop_ids, "home_stops": [idx[s] for s in S], "hospitals": hospitals_out,
    }
    (site / "base.json").write_text(json.dumps(base, ensure_ascii=False, separators=(",", ":")))
    (work / "home_stops.json").write_text(json.dumps(S))
    (site / "city.json").write_text(json.dumps(ring5, separators=(",", ":")))

    # 7. tt.json（city_bundle.py の 7 と同じ）
    lconns, _, _, lstops, _ = load(work)
    ids = list(stop_ids)
    used2 = {c.frm for c in lconns} | {c.to for c in lconns} | {a for a, _, _ in tr} | {b for _, b, _ in tr}
    ids += sorted(used2 - set(ids))
    tix = {s: i for i, s in enumerate(ids)}
    out_stops = [list(x) for x in base["stops"]]
    out_stops += [[lstops[s]["name"], round(lstops[s]["lat"], 6), round(lstops[s]["lon"], 6)] for s in ids[len(stop_ids):]]
    trip_ids = sorted({c.trip for c in lconns})
    tidx = {t: i for i, t in enumerate(trip_ids)}
    names = trip_names(feed_dirs, set(trip_ids))
    flat = []
    for c in sorted(lconns, key=order_key):
        flat += [c.dep, c.arr, tix[c.frm], tix[c.to], tidx[c.trip], (1 if c.pickup else 0) | (2 if c.drop else 0)]
    foot = [[tix[a], tix[b], round(m / WALK_M_PER_MIN * 60)] for a, b, m in tr]
    tt = {"day": ymd, "dates": dates, "slack": SLACK, "stops": out_stops, "conns": flat,
          "trips": [names.get(t, ["", "", ""]) for t in trip_ids], "foot": foot}
    (site / "tt.json").write_text(json.dumps(tt, ensure_ascii=False, separators=(",", ":")))
    lines.append(f"tt.json：標柱 {len(out_stops)}（base と同じ並び {len(stop_ids)}）・区間 {len(lconns)}・便 {len(trip_ids)}"
                 f"（名前なし {sum(1 for t in trip_ids if t not in names)}）・徒歩 {len(foot)}・"
                 f"{(site / 'tt.json').stat().st_size:,} バイト")

    # 8. credits.json（一覧＝付帯データ CC BY 4.0 の出典も書く。docs/規約.md の第5条2）
    dl = {}
    for r in download_rows():
        if len(r) >= 7 and r[3] == "200":
            dl[f"{r[1]}__{r[0]}"] = {"url": r[2], "bytes": int(r[4]), "sha256": r[5], "retrieved_utc": r[6]}
    credit_feeds = []
    for fdd in feeds:
        L = listing[tuple(fdd["feed"].split("__", 1))]
        credit_feeds.append({
            "feed": fdd["feed"], "feed_name": L["feed_name"], "operator": agency[fdd["feed"]], "publisher": fdd["publisher"],
            "license": L["feed_license"], "license_url": L["feed_license_url"],
            "version": fdd["version"], "start": fdd["start"], "end": fdd["end"], "trips_on_day": fdd["trips_on_day"],
            "source": dl.get(fdd["feed"], {}),
            # gtfs-data.jp 以外の公開元（追記 8）：出典の名前・ページ・クレジットの文・事業者の HP（Bus-Vision の条件）
            **({k: L[k] for k in ("source_name", "source_page", "credit", "operator_url") if L.get(k)}),
        })
    credits = {
        "city": key, "city_name": C["name"], "pref": C["pref"], "day": ymd, "note": C["note"],
        "valid_until": hi_s, "feeds": credit_feeds, "licenses": sorted({f["license"] for f in credit_feeds}),
        "boundary": {"name": f"国土数値情報 行政区域データ（N03-20250101_{code5[:2]}、国土交通省）", "url": C["n03_url"]},
        "hospitals": {"name": "医療情報ネット（ナビイ）オープンデータ（2026-06-01、厚生労働省）"},
        "listing": {"name": listing_credit_name(credit_feeds), "license": "CC BY 4.0",
                    "url": "https://api.gtfs-data.jp/v2/feeds"},
        "how": "ライセンスは GTFS データリポジトリの一覧（付帯データ、CC BY 4.0）から。事業者・版・有効期間はフィードの agency.txt・feed_info.txt から",
    }
    (site / "credits.json").write_text(json.dumps(credits, ensure_ascii=False, indent=1))

    # 9. 速さと突き合わせの家（city_bundle.py の 9 と同じ）
    with zipfile.ZipFile(ROOT / C["abr_towns"]) as z:
        rows = list(csv.DictReader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8-sig")))
    pts = sorted((r["lg_code"], r["machiaza_id"], float(r["rep_lat"]), float(r["rep_lon"])) for r in rows
                 if r["lg_code"][:5] in codes and r["rep_lat"] and r["rep_lon"])
    ins = [p for p in pts if inside((p[3], p[2]), ring5)]
    pick_h = random.Random(SAMPLE_SEED).sample(ins, min(N_SAMPLES, len(ins)))
    (work / "home_samples.json").write_text(json.dumps(
        [{"lg_code": p[0], "machiaza_id": p[1], "lat": p[2], "lon": p[3]} for p in pick_h], ensure_ascii=False))
    lines.append(f"検査の家：町字の代表点 {len(pts)} 中 境界の中 {len(ins)} から {len(pick_h)}（種 {SAMPLE_SEED}）")

    # 10. 設定と数の控え
    (work_root / "config.json").write_text(json.dumps(dict(C, date_range=[RANGE_FROM, hi_s], feeds=sorted(pick), held=held),
                                                      ensure_ascii=False, indent=1))
    with_win = [h for h in hospitals_out if any(h["windows"][dd] for dd in WEEKDAYS)]
    lines.append(f"病院 {len(hosp)}：座標なし {sum(h['lat'] is None for h in hosp)}・平日のどこかに受付の枠 {len(with_win)}・"
                 f"500m 以内に停留所なし {sum(not h['near'] for h in hospitals_out)}（うち受付の枠あり {sum(not h['near'] for h in with_win)}）・"
                 f"使えない受付の枠 {dict(skipped)}")
    lines.append(f"停留所 {len(stops)}・区間 {len(conns)}・徒歩の乗り換え {len(tr)}")
    for fdd in feeds:
        lines.append(f"  {fdd['feed']}（{agency[fdd['feed']]}）: 便 {fdd['trips_on_day']}・区間 {fdd['connections']}（残した {fdd['connections_kept']}）・"
                     f"有効 {fdd['start']}〜{fdd['end']}")
    for p in sorted(site.iterdir()):
        lines.append(f"書き出し {p.relative_to(ROOT)}：{p.stat().st_size:,} バイト")
    (work / "bundle_report.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
