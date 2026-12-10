"""試し B（11/23〜）：高知市のほかの市（今は熊本市）の束を作る。判定の値（a・d・go の表）は前もって出さない。
ブラウザの site/day.js が、この束の時刻表から家ごとに出す（試し A、commit 771e4ac）。

使い方: python3 -I scripts/city_bundle.py kumamoto   （約 1 分）
入力:  CITIES[市] の GTFS（data/raw/unz-<市>/GTFS-<フィード>/*.txt。フォルダの頭の「GTFS-」は ingest の名前の付け方に合わせた）、
       ナビイの病院（data/raw/navii）、国土数値情報 N03 の行政区域、gtfs-data.jp の一覧の写し（ライセンス）、
       取得の控え download_log.tsv、ABR の町字の代表点（速さの検査に使う家）
出力（site/data の下は site/data/<市>/ だけに書く）:
  site/data/<市>/base.json     day.js が読むもの：前提（assumptions）・標柱（stops・stop_ids）・家の側の標柱（home_stops）・
                               曜日（weekdays・weekday_rule）・病院（位置・near・受付の枠 windows ほか画面に出す項目）・feeds。
                               高知の base.json から a・d・go・a1・d1・go1 の表と trips（h/*.json の道のり用）を除いた形
  site/data/<市>/tt.json       時刻表（scripts/tt_export.py と同じ形。stops の先頭は base の stops と同じ並び）。
                               dates は決め事の追記 2：date_range の中で、全フィードの走る便（trip）の集合が <日> と同じ日
  site/data/<市>/city.json     市の境界（区をまとめた外周の 1 本、[経度, 緯度] の並び、小数 5 桁。kochi_city.json と同じ形）
  site/data/<市>/credits.json  事業者・フィード・ライセンス・版・有効期間・取得元（フィードの本文・一覧の写し・取得の控えから作る）
  data/work/<市>/<日>/         ingest.py と同じ形の中間（stops.json・connections.csv・transfers.json・hospitals.json・feeds.json）、
                               home_stops.json（家の側の標柱の ID）、home_samples.json（速さの検査の家）、bundle_report.txt

決まりは高知と同じ関数を使う：ingest.load_gtfs・load_hospitals・transfers・services_on、roundtrip.windows・walk_s・load、
home_tables.seg_dist_m と同じ「市の中か境界から HOME_M 以内」の家の側の標柱、city.inside。ingest の入れ物
（GTFS・SKIP_FEEDS・CITIES）は、この台本の中でだけ市のものに差し替える（高知の台本とその既定の道は変えない）。
高知の前提から直した所は作業メモ（非公開）に 1 件ずつ書いた。
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import random
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ingest  # noqa: E402
from city import inside  # noqa: E402
from csa import order_key  # noqa: E402
from home_tables import HOME_M, K, WEEKDAYS, seg_dist_m  # noqa: E402
from roundtrip import (DETOUR, END_OF_DAY, SLACK, STAY_LONG, STAY_SHORT, WALK_M_PER_MIN, load,  # noqa: E402
                       walk_s, windows)

ROOT = Path(__file__).resolve().parent.parent
SAMPLE_SEED = 20261123   # 速さの検査の家を選ぶ乱数の種（固定）
N_SAMPLES = 150

CITIES = {
    "kumamoto": {
        "name": "熊本市",
        "gtfs": "data/raw/unz-kumamoto",
        "download_log": "data/raw/gtfs-kumamoto/download_log.tsv",
        "listing": "data/raw/gtfs-kumamoto/listing_20261123.json",
        "n03": "data/raw/n03/x43/N03-20250101_43.geojson",
        "n03_url": "https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_43_GML.zip",
        # 政令市は区ごとのコード（N03 の N03_007・ナビイの市区町村コード）。まとめて 1 市とする（決め事の追記 1）
        "codes": ["43101", "43102", "43103", "43104", "43105"],
        "navii": {("43", c[2:]): "熊本市" for c in ["43101", "43102", "43103", "43104", "43105"]},
        "day": "20261209",
        # 選べる日付を探す範囲（決め事の追記 2：熊本電鉄電車の版が 12/28 まで）
        "date_range": ("20261124", "20261228"),
        "abr_towns": "data/raw/abr/all/mt_town_pos_pref43.csv.zip",
        "note": "自動計算・事業者の時刻表との照合なし",
    },
}


def tag_of(feed: Path) -> str:
    return feed.name[5:] if feed.name.startswith("GTFS-") else feed.name


def trips_by_service(feed: Path) -> dict[str, set]:
    out = defaultdict(set)
    for t in ingest.rows(feed / "trips.txt"):
        out[t["service_id"]].add(t["trip_id"])
    return out


def active_trips(feed: Path, tbs: dict, day: dt.date) -> frozenset:
    return frozenset(t for s in ingest.services_on(feed, day) for t in tbs.get(s, ()))


def ring_area(r: list) -> float:
    return 0.5 * sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(r, r[1:]))


def union_outline(rings: list[list]) -> tuple[list[list], Counter]:
    """区のポリゴン（外周だけ、閉じた並び）を合わせた外周。隣り合う区の境界は同じ点の並びなので、
    向きをそろえて（反時計回り）2 回出る辺を消し、残った辺をつなぐ。返すのは環の並びと、辺の出た回数の内訳。"""
    norm = []
    for r in rings:
        r = [tuple(p) for p in r]
        norm.append(r if ring_area(r) > 0 else r[::-1])
    cnt = Counter()
    for r in norm:
        for a, b in zip(r, r[1:]):
            if a != b:
                cnt[(a, b) if a < b else (b, a)] += 1
    nxt = defaultdict(list)
    for r in norm:
        for a, b in zip(r, r[1:]):
            if a != b and cnt[(a, b) if a < b else (b, a)] == 1:
                nxt[a].append(b)
    out = []
    while nxt:
        start = next(iter(nxt))
        ring, cur = [start], start
        while True:
            b = nxt[cur].pop()
            if not nxt[cur]:
                del nxt[cur]
            ring.append(b)
            cur = b
            if cur == start:
                break
            assert cur in nxt, "外周がつながらない（区の境界の点が食い違う）"
        out.append(ring)
    return out, Counter(cnt.values())


def home_stops(stops: dict, sc: dict, codes: set, ring: list) -> list[str]:
    """家の側に使う標柱：市の中か、市の境界から HOME_M 以内（home_tables.home_stops と同じ。市のコードが区の集合になっただけ）。"""
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    pad = 0.01   # 約 1km
    out = []
    for sid, s in stops.items():
        if sc.get(sid) in codes:
            out.append(sid)
            continue
        if not (min(xs) - pad <= s["lon"] <= max(xs) + pad and min(ys) - pad <= s["lat"] <= max(ys) + pad):
            continue
        if any(seg_dist_m(s["lat"], s["lon"], a, b) <= HOME_M for a, b in zip(ring, ring[1:])):
            out.append(sid)
    return sorted(out)


def trip_names(feeds: list[Path], used: set) -> dict[str, list]:
    """便 → [事業者, 路線の名前, 行き先]。事業者は agency.txt の agency_name（高知は手で書いた OPERATOR の表）。
    路線の名前・行き先の決まりは home_tables.trip_names と同じ（route_long_name か route_id、行き先の「K3;」などの頭は外す）。"""
    out = {}
    for feed in feeds:
        tag = tag_of(feed)
        agency = {a.get("agency_id", ""): a["agency_name"] for a in ingest.rows(feed / "agency.txt")}
        one = next(iter(agency.values()), tag)
        routes = {r["route_id"]: r for r in ingest.rows(feed / "routes.txt")}
        for t in ingest.rows(feed / "trips.txt"):
            key = f"{tag}:{t['trip_id']}"
            if key not in used:
                continue
            r = routes.get(t["route_id"], {})
            name = r.get("route_long_name") or t["route_id"]
            head = t.get("trip_headsign", "") or ""
            head = head.split(";", 1)[1] if ";" in head else head
            out[key] = [agency.get(r.get("agency_id", ""), one), name, head]
    return out


def main() -> None:
    key = sys.argv[1] if len(sys.argv) > 1 else "kumamoto"
    C = CITIES[key]
    ymd = C["day"]
    day = dt.datetime.strptime(ymd, "%Y%m%d").date()
    work = ROOT / "data/work" / key / ymd
    site = ROOT / "site/data" / key
    work.mkdir(parents=True, exist_ok=True)
    site.mkdir(parents=True, exist_ok=True)
    codes = set(C["codes"])
    lines = [f"{C['name']}（{key}）・計算する日 {ymd}（{ingest.DAYS[day.weekday()]}）"]

    # 1. ingest.py と同じ（入れ物だけ市のものに差し替える）
    ingest.GTFS = ROOT / C["gtfs"]
    ingest.SKIP_FEEDS = {}
    ingest.CITIES = C["navii"]
    feed_dirs = ingest.feed_dirs()
    stops, conns, feeds = ingest.load_gtfs(day)
    hosp = ingest.load_hospitals(stops)
    tr = ingest.transfers(stops)
    (work / "stops.json").write_text(json.dumps(stops, ensure_ascii=False))
    with (work / "connections.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["dep", "arr", "from", "to", "trip", "route", "pickup", "drop", "seq"])
        w.writerows([c[:6] + (int(c[6]), int(c[7]), c[8]) for c in conns])
    (work / "transfers.json").write_text(json.dumps(tr, ensure_ascii=False))
    (work / "hospitals.json").write_text(json.dumps(hosp, ensure_ascii=False, indent=1))

    # 2. 曜日：同じ週の月〜金で走る便の数（フィードごと）。熊本は違うので、月〜金をどれも <日> の時刻表で計算する（決め事の追記 2）
    tbs = {f.name: trips_by_service(f) for f in feed_dirs}
    monday = day - dt.timedelta(days=day.weekday())
    week = [monday + dt.timedelta(days=i) for i in range(5)]
    week_trips = {f.name: [active_trips(f, tbs[f.name], d) for d in week] for f in feed_dirs}
    same_trips = all(len({x for x in v}) == 1 for v in week_trips.values())
    same_services = all(len({frozenset(ingest.services_on(f, d)) for d in week}) == 1 for f in feed_dirs)
    by_weekday = {tag_of(f): {WEEKDAYS[i]: len(week_trips[f.name][i]) for i in range(5)} for f in feed_dirs}
    differ = {t: v for t, v in by_weekday.items() if len(set(v.values())) > 1}
    weekday_rule = {
        "timetable_day": ymd, "timetable_weekday": ingest.DAYS[day.weekday()],
        "same_trips_mon_to_fri": same_trips, "same_services_mon_to_fri": same_services,
        "week": [d.strftime("%Y%m%d") for d in week],
        "trips_by_weekday": by_weekday,
        # 曜日で便が違う市：日付で選べるのは計算日と同じ便が走る日だけだが、「月曜日」などの曜日の選択肢では、計算日の時刻表に
        # その曜日の受付の枠を当てる。どちらも分かるように書く（11/23 夜。一度「水曜日だけ選べる」と書いて誤った）
        "text": (f"月〜金はどれも {day.month}/{day.day}（{ingest.DAYS[day.weekday()]}）の時刻表で計算しています"
                 + ("" if same_trips else "（実際には曜日によって便が少し違います。曜日で変えているのは受付の枠だけです）")),
    }
    (work / "feeds.json").write_text(json.dumps({"day": ymd, "weekday": ingest.DAYS[day.weekday()],
                                                "same_services_mon_to_fri": same_services, "weekday_rule": weekday_rule,
                                                "feeds": feeds, "skipped_feeds": []}, ensure_ascii=False, indent=1))
    lines.append(f"同じ週の月〜金で走る便が同じ：{'はい' if same_trips else 'いいえ'}（service の集合が同じ：{'はい' if same_services else 'いいえ'}）")
    for t, v in differ.items():
        lines.append(f"  曜日で便の数が違う {t}：" + "・".join(f"{d} {n}" for d, n in v.items()))

    # 3. 選べる日付：date_range の中で、全フィードの走る便の集合が <日> と同じ日
    ref = {f.name: active_trips(f, tbs[f.name], day) for f in feed_dirs}
    ref_sv = {f.name: frozenset(ingest.services_on(f, day)) for f in feed_dirs}
    lo, hi = (dt.datetime.strptime(x, "%Y%m%d").date() for x in C["date_range"])
    dates, dates_sv, d = [], [], lo
    why_not = Counter()
    while d <= hi:
        diff = [f for f in feed_dirs if active_trips(f, tbs[f.name], d) != ref[f.name]]
        if not diff:
            dates.append(d.strftime("%Y%m%d"))
        else:
            why_not[",".join(tag_of(f) for f in diff)] += 1
        if all(frozenset(ingest.services_on(f, d)) == ref_sv[f.name] for f in feed_dirs):
            dates_sv.append(d.strftime("%Y%m%d"))
        d += dt.timedelta(days=1)
    assert ymd in dates
    lines.append(f"選べる日付（{C['date_range'][0]}〜{C['date_range'][1]}、全フィードの便の集合が {ymd} と同じ日）{len(dates)}：{' '.join(dates)}")
    lines.append(f"  （service の集合で数えた場合 {len(dates_sv)}：{' '.join(dates_sv)}）")
    for k, n in why_not.most_common():
        lines.append(f"  違う日 {n} 日：{k}")

    # 4. 市の境界と、標柱の市町村（city.py と同じ点の内外の判定。区のポリゴンをまとめる）
    feats = json.loads((ROOT / C["n03"]).read_text())["features"]
    polys = []
    for f in feats:
        code = f["properties"]["N03_007"]
        if not code:
            continue
        rings = f["geometry"]["coordinates"]
        xs = [p[0] for p in rings[0]]
        ys = [p[1] for p in rings[0]]
        polys.append((min(xs), min(ys), max(xs), max(ys), rings, code))
    sc = {}
    for sid, s in stops.items():
        pt = (s["lon"], s["lat"])
        sc[sid] = next((code for x0, y0, x1, y1, rings, code in polys
                        if x0 <= pt[0] <= x1 and y0 <= pt[1] <= y1 and inside(pt, rings[0])
                        and not any(inside(pt, h) for h in rings[1:])), "")
    ward = [f for f in feats if f["properties"]["N03_007"] in codes]
    assert all(f["geometry"]["type"] == "Polygon" and len(f["geometry"]["coordinates"]) == 1 for f in ward)
    outline, edge_counts = union_outline([f["geometry"]["coordinates"][0] for f in ward])
    outline.sort(key=ring_area, reverse=True)
    ring = [list(p) for p in outline[0]]
    # 確かめ：まとめた外周の面積 ＝ 区ごとの最も大きいポリゴンの面積の和（区の境界が同じ点の並びでないと合わない）
    by_ward = defaultdict(list)
    for f in ward:
        by_ward[f["properties"]["N03_007"]].append(abs(ring_area([tuple(p) for p in f["geometry"]["coordinates"][0]])))
    main_sum = sum(max(v) for v in by_ward.values())
    rel = abs(ring_area(outline[0]) - main_sum) / main_sum
    lines.append(f"市の境界：区 {len(by_ward)}・ポリゴン {len(ward)}（区ごとの数 " + "・".join(f"{c} {len(v)}" for c, v in sorted(by_ward.items()))
                 + f"）→ 辺を打ち消して外周 {len(outline)} 本（辺の出た回数の内訳 {dict(edge_counts)}）。"
                 f"使うのは最も大きい 1 本（点 {len(ring)}）。区ごとの最も大きいポリゴンの面積の和との差 {rel:.2e}")
    assert rel < 1e-9, rel
    small = outline[1:]
    on_small = [sid for sid in stops if sc[sid] in codes and not inside((stops[sid]["lon"], stops[sid]["lat"]), ring)]
    lines.append(f"  外した小さい外周 {len(small)} 本（点 {[len(r) for r in small]}）。そこにある標柱 {len(on_small)}："
                 + "・".join(sorted({stops[s]['name'] for s in on_small}))[:300])
    ring5 = [[round(p[0], 5), round(p[1], 5)] for p in ring]

    # 5. 家の側の標柱（市の中か、境界から HOME_M 以内）と、病院の近くの標柱
    S = home_stops(stops, sc, codes, ring)
    near = {h["id"]: {x["stop"]: walk_s(x["m"]) for x in h["near_stops"]} for h in hosp}
    stop_ids = sorted(set(S) | {x for nb in near.values() for x in nb})
    idx = {s: i for i, s in enumerate(stop_ids)}
    first_dep = min(c[0] for c in conns)
    assert first_dep > walk_s(HOME_M), "始発が家から標柱まで歩く最大より早い（a の代用が成り立たない）"
    lines.append(f"家の側の標柱 {len(S)}（市の中 {sum(1 for s in S if sc[s] in codes)}、境界から {HOME_M}m 以内の市の外 "
                 f"{sum(1 for s in S if sc[s] not in codes)}）・base の標柱 {len(stop_ids)}・始発 {first_dep // 3600}:{first_dep % 3600 // 60:02d}")

    # 6. base.json（day.js が読むもの。表の値は入れない）
    skipped = Counter()
    hospitals_out = []
    for h in hosp:
        wins = {d: [[w["start"], w["end"], w["departments"]] for w in windows(h, d, skipped)] for d in WEEKDAYS}
        hospitals_out.append({
            "id": h["id"], "name": h["name"], "city": h["city"], "address": h["address"], "lat": h["lat"],
            "lon": h["lon"], "url": h["url"], "beds": h["beds"],
            "open": [d for d in WEEKDAYS if d in h.get("open_weekly", [])],
            "near": [[idx[x], w] for x, w in near[h["id"]].items()],
            "nearest_m": min((x["m"] for x in h["near_stops"]), default=None),
            "windows": wins, "departments": sorted({n for d in WEEKDAYS for w in wins[d] for n in w[2]}),
        })
    agency = {}
    for f in feed_dirs:
        agency[tag_of(f)] = "・".join(a["agency_name"] for a in ingest.rows(f / "agency.txt"))
    base = {
        "city": key, "city_name": C["name"], "note": C["note"],
        "day": ymd, "weekday_of_day": ingest.DAYS[day.weekday()], "weekdays": WEEKDAYS, "weekday_rule": weekday_rule,
        "feeds": [dict(f, operator=agency[f["feed"]]) for f in feeds],
        "assumptions": {"walk_m_per_min": WALK_M_PER_MIN, "detour": DETOUR, "slack_s": SLACK,
                        "stay_short_s": STAY_SHORT, "stay_long_s": STAY_LONG, "home_m": HOME_M, "max_rides": K,
                        "hospital_stop_m": ingest.NEAR_M, "transfer_m": ingest.TRANSFER_M, "end_of_day_s": END_OF_DAY},
        "stops": [[stops[s]["name"], round(stops[s]["lat"], 6), round(stops[s]["lon"], 6)] for s in stop_ids],
        "stop_ids": stop_ids,
        "home_stops": [idx[s] for s in S],
        "hospitals": hospitals_out,
    }
    (site / "base.json").write_text(json.dumps(base, ensure_ascii=False, separators=(",", ":")))
    (work / "home_stops.json").write_text(json.dumps(S))
    (site / "city.json").write_text(json.dumps(ring5, separators=(",", ":")))

    # 7. tt.json（tt_export.py と同じ形）
    lconns, _, _, lstops, _ = load(work)
    ids = list(stop_ids)
    used = {c.frm for c in lconns} | {c.to for c in lconns} | {a for a, _, _ in tr} | {b for _, b, _ in tr}
    ids += sorted(used - set(ids))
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

    # 8. credits.json（フィードの本文・一覧の写し・取得の控えから）
    listing = {x["feed_id"]: x for x in json.loads((ROOT / C["listing"]).read_text())["body"]}
    dl = {}
    with (ROOT / C["download_log"]).open(encoding="utf-8") as f:
        for r in csv.reader(f, delimiter="\t"):
            if len(r) >= 5:
                dl[r[0]] = {"url": r[1], "bytes": int(r[2]), "sha256": r[3], "retrieved_utc": r[4]}
    credit_feeds = []
    for fd in feeds:
        L = listing[fd["feed"]]
        credit_feeds.append({
            "feed": fd["feed"], "feed_name": L["feed_name"], "operator": agency[fd["feed"]], "publisher": fd["publisher"],
            "license": L["feed_license"], "license_url": L["feed_license_url"],
            "version": fd["version"], "start": fd["start"], "end": fd["end"], "trips_on_day": fd["trips_on_day"],
            "source": dl.get(fd["feed"], {}),
        })
    credits = {
        "city": key, "city_name": C["name"], "day": ymd, "note": C["note"],
        "valid_until": min(f["end"] for f in feeds),
        "feeds": credit_feeds,
        "licenses": sorted({f["license"] for f in credit_feeds}),
        "boundary": {"name": "国土数値情報 行政区域データ（N03-20250101_43、国土交通省）", "url": C["n03_url"]},
        "hospitals": {"name": "医療情報ネット（ナビイ）オープンデータ（2026-06-01、厚生労働省）"},
        # 一覧そのものの出典（docs/規約.md 第5条2、11/24 夜に決めた）。全国の束（nation_bundle.py）と同じ文
        "listing": {"name": "GTFS データリポジトリのフィードの一覧（2026-11-23 取得）", "license": "CC BY 4.0",
                    "url": "https://api.gtfs-data.jp/v2/feeds"},
        "how": "ライセンスは GTFS データリポジトリの一覧（付帯データ、CC BY 4.0）から。事業者・版・有効期間はフィードの agency.txt・feed_info.txt から",
    }
    (site / "credits.json").write_text(json.dumps(credits, ensure_ascii=False, indent=1))

    # 9. 速さの検査の家：ABR の町字の代表点（市の区のコード）のうち、境界（city.json の丸めた外周）の中のもの。種を固定して N_SAMPLES 軒
    with zipfile.ZipFile(ROOT / C["abr_towns"]) as z:
        name = z.namelist()[0]
        rows = list(csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig")))
    pts = sorted((r["lg_code"], r["machiaza_id"], float(r["rep_lat"]), float(r["rep_lon"])) for r in rows
                 if r["lg_code"][:5] in codes and r["rep_lat"] and r["rep_lon"])
    ins = [p for p in pts if inside((p[3], p[2]), ring5)]
    pick = random.Random(SAMPLE_SEED).sample(ins, min(N_SAMPLES, len(ins)))
    (work / "home_samples.json").write_text(json.dumps(
        [{"lg_code": p[0], "machiaza_id": p[1], "lat": p[2], "lon": p[3]} for p in pick], ensure_ascii=False))
    lines.append(f"速さの検査の家：町字の代表点 {len(pts)} 中 境界の中 {len(ins)} から {len(pick)}（種 {SAMPLE_SEED}）")

    # 10. 数の控え
    with_win = [h for h in hospitals_out if any(h["windows"][d] for d in WEEKDAYS)]
    lines.append(f"病院 {len(hosp)}（{C['name']}、ナビイ）：座標なし {sum(h['lat'] is None for h in hosp)}・"
                 f"平日のどこかに受付の枠 {len(with_win)}・500m 以内に停留所なし {sum(not h['near'] for h in hospitals_out)}"
                 f"（うち受付の枠あり {sum(not h['near'] for h in with_win)}）・使えない受付の枠 {dict(skipped)}")
    for h in hospitals_out:
        if not h["near"]:
            lines.append(f"  停留所なし：{h['name']}（座標 {'あり' if h['lat'] is not None else 'なし'}・受付の枠 "
                         f"{'あり' if h in with_win else 'なし'}）")
    lines.append(f"停留所 {len(stops)}・区間 {len(conns)}・徒歩の乗り換え {len(tr)}")
    for fd in feeds:
        lines.append(f"  {fd['feed']}（{agency[fd['feed']]}）: 便 {fd['trips_on_day']}・区間 {fd['connections']}・有効 {fd['start']}〜{fd['end']}")
    for p in sorted(site.iterdir()):
        lines.append(f"書き出し {p.relative_to(ROOT)}：{p.stat().st_size:,} バイト")
    (work / "bundle_report.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
