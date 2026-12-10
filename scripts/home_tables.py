"""地図 1 画面のための表。家の位置から 500m 以内の標柱を全部出発地にできるよう、標柱ごとに値を前もって出す。

使い方: python3 scripts/home_tables.py [日 YYYYMMDD]   （ingest.py・roundtrip.py・city.py の後。2〜3 分）
入力:  data/work/<日>/、data/raw/unz-kochi/（便の行き先の名前。ingest.SKIP_FEEDS は除く）
出力:  site/data/base.json        画面が最初に読む表（標柱・病院・受付の枠・標柱ごとの a・d・go）
       site/data/h/<病院 ID>.json  病院を選んだときに読む道のり（乗る回数ごと）
       data/work/<日>/home_report.txt  数の控えと確かめの結果
       data/work/<日>/base_trip_ids.json  base.json の trips の並びの便 ID（tt_export.py が地図の線の形を引く、11/22）
       （site/data は git に入れない）

家の値は、家から 500m 以内の標柱 s の値を合わせて出す（ブラウザの site/calc.js）。w_s は家から s まで歩く秒。
  a（その日に病院へ最も早く着く時刻）    ＝ min_s a_s
  d（病院を出て家に帰れる最も遅い時刻）  ＝ max_s d_s
  go（受付の終わりに間に合う、家を出る最も遅い時刻）＝ max_s (L_s − w_s)
  a1・d1・go1 は、行きも帰りも 1 本だけ乗る（乗り換えなし）ときの同じ値（11/20、地図の「乗り換えなしで往復」）。
  乗り換えの余裕に csa.NO_TRANSFER を渡して、同じ forward・latest で出す。go1 は行きの道のりの乗る回数 1 回の値と同じ。
標柱ごとの値は「その標柱で直接乗り降りする」もの（家の側の端で隣の標柱へ歩かない）。家から 500m 以内の標柱は全部が
出発地になるので、そこからさらに歩くと【仮】の最大 500m を超えるため。病院の側の端も同じで、病院から 500m 以内の
停留所で直接降りる・直接乗る（11/22。T3 も同じ。前向きは csa.Forward.direct、逆向きは行き walk_from_targets=False・
帰り walk_to_board=False）。降りてから隣へ歩いて病院へ向かうと【仮】の 500m を超えるため。乗り物どうしの間の 300m の
徒歩の乗り換えは今までどおり。バスに乗らない組（家の標柱がそのまま病院の近くの停留所）は表に入れず、
「歩いて行ける」は家と病院の直線距離で画面が決める。行きでは、乗った標柱に一周して戻り、そこで終わる便も数えない（a と同じ決まり。
11/20 に go・道のりもそろえた。戻ってから隣へ歩く・乗り継ぐ形は残る、docs/地図.md）。帰りの d は T3 と同じ値のままで、家の標柱で乗って一周して戻る便が最も遅い組が 2 つある（d1 は 0）。

a は「家を 0 時に出る」とした値で、家から標柱までの歩き（最大 13 分）を足していない。始発が 13 分より後なので
同じになる（下で確かめる）。d も帰りの歩きを足していないが、締め切りが翌 6 時なので同じになる。
"""
from __future__ import annotations

import csv
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import INF, NO_TRANSFER, forward, latest, latest_rounds, route  # noqa: E402
from ingest import feed_dirs  # noqa: E402
from roundtrip import (DETOUR, END_OF_DAY, SLACK, STAY_LONG, STAY_SHORT, WALK_M_PER_MIN, hm, load,  # noqa: E402
                       walk_s, windows)

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site/data"
WEEKDAYS = ["月", "火", "水", "木", "金"]
HOME_M = 500   # 【仮】家から標柱まで歩く最大（直線）
K = 3          # 画面に出す道のりの、乗る回数の上限（乗り換え 2 回まで）
KOCHI = "39201"
OPERATOR = {   # フィード → 画面に出す事業者の名前（agency.txt・feed_info.txt で確かめた）
    "Tosadentraffic_Regularbus": "とさでん交通（バス）",
    "Tosadentraffic_Streetcar": "とさでん交通（路面電車）",
    "Hokubutraffic_Localbus": "県交北部交通",
    "Tobutraffic_Localbus": "高知東部交通",
    "Koryotraffic_Localbus": "高知高陵交通",
    "JRbus_Otochi": "ジェイアール四国バス",
    "Nankokucity_Bus": "南国市コミュニティバス",
}


def dist_m(lat1, lon1, lat2, lon2) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (lat1, lon1, lat2, lon2))
    return 6371000 * math.hypot((lo2 - lo1) * math.cos((la1 + la2) / 2), la2 - la1)


def seg_dist_m(lat, lon, a, b) -> float:
    """点から線分 ab（[経度, 緯度]）までの距離。高知の範囲なので平面で近似する。"""
    ky = 111320.0
    kx = ky * math.cos(math.radians(lat))
    px, py = 0.0, 0.0
    ax, ay = (a[0] - lon) * kx, (a[1] - lat) * ky
    bx, by = (b[0] - lon) * kx, (b[1] - lat) * ky
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0.0 if L == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L))
    return math.hypot(ax + t * dx - px, ay + t * dy - py)


def home_stops(stops: dict, city: dict, ring: list) -> list[str]:
    """家の側に使う標柱：高知市の中か、高知市の境界から HOME_M 以内（市の端の家が市の外の標柱を使えるように）。"""
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    pad = 0.01   # 約 1km
    out = []
    for sid, s in stops.items():
        if city.get(sid) == KOCHI:
            out.append(sid)
            continue
        if not (min(xs) - pad <= s["lon"] <= max(xs) + pad and min(ys) - pad <= s["lat"] <= max(ys) + pad):
            continue
        if any(seg_dist_m(s["lat"], s["lon"], a, b) <= HOME_M for a, b in zip(ring, ring[1:])):
            out.append(sid)
    return sorted(out)


def trip_names(used: set[str]) -> dict[str, list]:
    """便 → [事業者, 路線の名前, 行き先]（画面の道のりに出す）。"""
    out = {}
    for feed in feed_dirs():
        tag = feed.name[5:] if feed.name.startswith("GTFS-") else feed.name
        with (feed / "routes.txt").open(encoding="utf-8-sig") as f:
            routes = {r["route_id"]: r for r in csv.DictReader(f)}
        with (feed / "trips.txt").open(encoding="utf-8-sig") as f:
            for t in csv.DictReader(f):
                key = f"{tag}:{t['trip_id']}"
                if key not in used:
                    continue
                r = routes.get(t["route_id"], {})
                name = r.get("route_long_name") or t["route_id"]
                if name == "とさでん路面電車":   # 路面電車は全路線が同じ名前なので route_id（東西線上り_A など）から取る
                    name = t["route_id"].rsplit("_", 1)[0]
                head = t.get("trip_headsign", "")
                head = head.split(";", 1)[1] if ";" in head else head   # 「K3;」などの系統の記号を外す
                out[key] = [OPERATOR.get(tag, tag), name, head]
    return out


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    work = ROOT / "data/work" / ymd
    conns, desc, foot, stops, hosp = load(work)
    feeds = json.loads((work / "feeds.json").read_text())
    assert feeds["same_services_mon_to_fri"], "月〜金で走る便が違う日は、曜日を選ぶ形にできない"
    sc = json.loads((work / "stop_city.json").read_text())
    kochi = json.loads((work / "kochi_city.geojson").read_text())
    ring = kochi["features"][0]["geometry"]["coordinates"][0]
    S = home_stops(stops, sc["stops"], ring)
    S_set = set(S)
    near = {h["id"]: {x["stop"]: walk_s(x["m"]) for x in h["near_stops"]} for h in hosp}
    max_walk = walk_s(HOME_M)
    first_dep = min(c.dep for c in conns)
    lines = [f"日 {ymd}・家の側の標柱 {len(S)}（高知市の中 {sum(1 for s in S if sc['stops'].get(s) == KOCHI)}、"
             f"境界から {HOME_M}m 以内の市の外 {sum(1 for s in S if sc['stops'].get(s) != KOCHI)}）・病院 {len(hosp)}",
             f"始発 {first_dep // 3600}:{first_dep % 3600 // 60:02d} ＞ 家から標柱まで歩く最大 {max_walk // 60} 分："
             f"{'はい' if first_dep > max_walk else 'いいえ（a の代用が成り立たない）'}"]
    assert first_dep > max_walk

    # 1. 標柱ごとに a・d（乗る回数の上限なし。判定に使う）と、乗り換えなしの a1・d1
    A = {h["id"]: {} for h in hosp}
    D = {h["id"]: {} for h in hosp}
    A1 = {h["id"]: {} for h in hosp}
    D1 = {h["id"]: {} for h in hosp}
    for s in S:
        for slack, AA, DD in ((SLACK, A, D), (NO_TRANSFER, A1, D1)):
            fw = forward(conns, {s: 0}, foot, slack, walk_from_sources=False)
            lt = latest(desc, {s: END_OF_DAY}, foot, slack, walk_from_targets=False, walk_to_board=False,
                        walk_only=False)
            for h in hosp:
                nb = near[h["id"]]
                a = min((fw.direct[x] + w for x, w in nb.items()
                         if x in fw.direct and fw.dparent.get(x) != ("src",)), default=INF)
                d = max((lt[x] - w for x, w in nb.items() if x in lt), default=-INF)
                if a < INF:
                    AA[h["id"]][s] = a
                if d > -INF:
                    DD[h["id"]][s] = d

    # 2. （病院, 受付の終わり）ごとに go（上限なし）と、乗る回数ごとの go と道のり
    used_trips: set[str] = set()
    detail = {h["id"]: {"go": {}, "back": {}} for h in hosp}
    GO = {h["id"]: {} for h in hosp}
    GO1 = {h["id"]: {} for h in hosp}
    one = Counter()   # 乗り換えなしの値の突き合わせ（前向きの a1 と逆向きの 1 回の道のり、など）
    beyond_k = Counter()
    n_routes = 0
    big_k_checked = big_k_bad = 0
    for h in hosp:
        nb = near[h["id"]]
        ends = sorted({w["end"] for d in WEEKDAYS for w in windows(h, d)})
        if not nb:
            continue
        for end in ends:
            targets = {x: hm(end) - w for x, w in nb.items()}
            L = latest(desc, targets, foot, SLACK, walk_from_targets=False, walk_to_board=False, walk_only=False)
            R = latest_rounds(desc, targets, foot, SLACK, K, walk_from_targets=False)
            if big_k_checked < 12:   # 回数を十分にとれば上限なしと同じになるか（抜き取り）
                R30 = latest_rounds(desc, targets, foot, SLACK, 30, walk_from_targets=False)
                big_k_checked += 1
                big_k_bad += R30.board[30] != L
            # 家の標柱 s が病院の近くの停留所でもあるときは、s を行き先から抜いて流し直す（11/20）。
            # 抜かないと「s で乗って一周し、s に戻って病院へ歩く」便が go・道のりに入る。a は s に戻って着くのを数えない
            # （forward の出発地は src のまま）ので、それとそろえる。GO・GO1・道のりは必ず同じ流し直しから取る
            own = {}
            for s in S_set.intersection(nb):
                t2 = {x: v for x, v in targets.items() if x != s}
                own[s] = ((t2, latest(desc, t2, foot, SLACK, walk_from_targets=False, walk_to_board=False,
                                      walk_only=False),
                           latest_rounds(desc, t2, foot, SLACK, K, walk_from_targets=False)) if t2 else (t2, {}, None))
                one["流し直した 標柱×枠"] += 1
            run = {s: own.get(s, (targets, L, R)) for s in S}
            GO[h["id"]][end] = {s: run[s][1][s] for s in S if s in run[s][1]}
            GO1[h["id"]][end] = {s: run[s][2].board[1][s] for s in S if run[s][2] and s in run[s][2].board[1]}
            for s in S:   # 前向きの a・a1 で受付の終わりに間に合う ⇔ 逆向きの go・乗る回数 1 回の道のりがある
                one["行き 標柱×枠"] += 1
                one["行き 食い違い"] += (A1[h["id"]].get(s, INF) <= hm(end)) != (s in GO1[h["id"]][end])
                one["行き（上限なし） 食い違い"] += (A[h["id"]].get(s, INF) <= hm(end)) != (s in GO[h["id"]][end])
                one["go1 ≤ go の破れ"] += s in GO1[h["id"]][end] and not (
                    s in GO[h["id"]][end] and GO1[h["id"]][end][s] <= GO[h["id"]][end][s])
            per = {}
            for s in S:
                tg, Ls, Rs = run[s]
                if s not in Ls:
                    continue
                opts, prev = [], -INF
                for k in range(1, K + 1):
                    t = Rs.board[k].get(s, -INF)
                    if t > prev:
                        legs = route(Rs, k, s)
                        check_go(legs, s, tg, t)
                        opts.append([k, t, legs])
                        used_trips.update(l[5] for l in legs if l[0] == "乗る")
                        n_routes += 1
                        prev = t
                if prev < Ls[s]:
                    beyond_k["行き"] += 1   # 乗り換え K 回を超える道のりでだけ、もっと遅く出られる
                per[s] = opts
            detail[h["id"]]["go"][end] = per

    # 3. 標柱ごとに帰り：乗る回数ごとの最終（病院の近くの停留所で直接乗る＝d と同じ。11/22 まで隣へ歩いて乗るのも含めていた）
    for s in S:
        R = latest_rounds(desc, {s: END_OF_DAY}, foot, SLACK, K, walk_from_targets=False)
        for h in hosp:
            nb = near[h["id"]]
            if not nb or s not in D[h["id"]]:
                continue
            opts, prev = [], -INF
            for k in range(1, K + 1):
                best = None
                for x, w in nb.items():
                    t = R.board[k].get(x)
                    if t is not None and (best is None or t - w > best[0]):
                        best = (t - w, x)
                if k == 1:   # 帰りの乗る回数 1 回の値 ＝ 乗り換えなしの latest で出した d1
                    one["帰り 標柱×病院"] += 1
                    one["帰り 食い違い"] += (best[0] if best else None) != D1[h["id"]].get(s)
                if best and best[0] > prev:
                    leave, x = best
                    legs = route(R, k, x)
                    check_back(legs, s, nb)
                    opts.append([k, leave, legs])
                    used_trips.update(l[5] for l in legs if l[0] == "乗る")
                    n_routes += 1
                    prev = leave
            if prev < D[h["id"]][s]:
                beyond_k["帰り"] += 1
            detail[h["id"]]["back"][s] = opts

    # 乗り換えなしは、上限なしより遅く着き・早く出る（a ≤ a1、d1 ≤ d）
    for h in hosp:
        for s in S:
            a1, d1 = A1[h["id"]].get(s), D1[h["id"]].get(s)
            one["a ≤ a1 の破れ"] += a1 is not None and not (s in A[h["id"]] and A[h["id"]][s] <= a1)
            one["d1 ≤ d の破れ"] += d1 is not None and not (s in D[h["id"]] and d1 <= D[h["id"]][s])

    # 4. 書き出し（標柱は番号で引く）
    names = trip_names(used_trips)
    stop_ids = sorted(set(S) | {x for nb in near.values() for x in nb}
                      | {l[i] for d in detail.values() for part in (d["go"].values(), [d["back"]])
                         for per in part for opts in per.values() for o in opts for l in o[2] for i in (1, 2)})
    idx = {s: i for i, s in enumerate(stop_ids)}
    trip_ids = sorted(used_trips)
    tidx = {t: i for i, t in enumerate(trip_ids)}
    home_idx = [idx[s] for s in S]

    def enc_legs(legs):
        out = []
        for l in legs:
            if l[0] == "乗る":
                out.append([idx[l[1]], idx[l[2]], l[3], l[4], tidx[l[5]]])
            else:
                out.append([idx[l[1]], idx[l[2]], l[3]])
        return out

    hospitals_out = []
    SITE.mkdir(parents=True, exist_ok=True)
    (SITE / "h").mkdir(exist_ok=True)
    for h in hosp:
        hid = h["id"]
        wins = {d: [[w["start"], w["end"], w["departments"]] for w in windows(h, d)] for d in WEEKDAYS}
        depts = sorted({n for d in WEEKDAYS for w in wins[d] for n in w[2]})
        hospitals_out.append({
            "id": hid, "name": h["name"], "city": h["city"], "address": h["address"], "lat": h["lat"],
            "lon": h["lon"], "url": h["url"], "beds": h["beds"],
            "open": [d for d in WEEKDAYS if d in h.get("open_weekly", [])],
            "near": [[idx[x], w] for x, w in near[hid].items()],
            "nearest_m": min((x["m"] for x in h["near_stops"]), default=None),
            "windows": wins, "departments": depts,
            "a": [A[hid].get(s) for s in S],
            "d": [D[hid].get(s) for s in S],
            "go": {end: [GO[hid][end].get(s) for s in S] for end in sorted(GO[hid])},
            "a1": [A1[hid].get(s) for s in S],
            "d1": [D1[hid].get(s) for s in S],
            "go1": {end: [GO1[hid][end].get(s) for s in S] for end in sorted(GO1[hid])},
        })
        det = {"go": {end: {str(idx[s]): [[k, t, enc_legs(legs)] for k, t, legs in opts]
                            for s, opts in per.items()} for end, per in detail[hid]["go"].items()},
               "back": {str(idx[s]): [[k, t, enc_legs(legs)] for k, t, legs in opts]
                        for s, opts in detail[hid]["back"].items()}}
        (SITE / "h" / f"{hid}.json").write_text(json.dumps(det, ensure_ascii=False, separators=(",", ":")))
    base = {
        "day": ymd, "weekday_of_day": feeds["weekday"], "weekdays": WEEKDAYS,
        "feeds": [dict(f, operator=OPERATOR.get(f["feed"], f["feed"])) for f in feeds["feeds"]],
        "assumptions": {"walk_m_per_min": WALK_M_PER_MIN, "detour": DETOUR, "slack_s": SLACK,
                        "stay_short_s": STAY_SHORT, "stay_long_s": STAY_LONG, "home_m": HOME_M, "max_rides": K,
                        "hospital_stop_m": 500, "transfer_m": 300, "end_of_day_s": END_OF_DAY},
        "stops": [[stops[s]["name"], round(stops[s]["lat"], 6), round(stops[s]["lon"], 6)] for s in stop_ids],
        "stop_ids": stop_ids,   # 同じ名前・同じ座標の標柱が別にあるので、確かめ（home_check.py）は ID で引く
        "home_stops": home_idx,
        "trips": [names.get(t, ["", "", ""]) for t in trip_ids],
        "hospitals": hospitals_out,
    }
    (SITE / "base.json").write_text(json.dumps(base, ensure_ascii=False, separators=(",", ":")))
    (work / "base_trip_ids.json").write_text(json.dumps(trip_ids))
    # 高知市の境界（家を置ける範囲）。小数 5 桁（約 1m）に丸める
    (SITE / "kochi_city.json").write_text(json.dumps([[round(p[0], 5), round(p[1], 5)] for p in ring],
                                                     separators=(",", ":")))

    size = sum(p.stat().st_size for p in (SITE / "h").iterdir())
    lines += [f"道のり {n_routes}（乗る回数 {K} 回まで、乗る回数が増えると遅く出られる組だけ）・"
              f"乗り換え {K - 1} 回を超えればもっと遅く出られる組：" + "・".join(f"{k} {v}" for k, v in beyond_k.items()),
              f"回数 30 の抜き取り：{big_k_checked} 枠中 上限なしと食い違い {big_k_bad}",
              f"道のりの確かめ（時刻の順・余裕・乗り降りできる・締め切り）：{n_routes} 本すべて通った",
              f"乗り換えなし：行き {one['行き 標柱×枠']} 組（標柱×受付の終わり）中 a1 と 1 回の道のりの食い違い {one['行き 食い違い']}・"
              f"帰り {one['帰り 標柱×病院']} 組中 d1 と 1 回の道のりの食い違い {one['帰り 食い違い']}・"
              f"破れ a≤a1 {one['a ≤ a1 の破れ']}・d1≤d {one['d1 ≤ d の破れ']}・go1≤go {one['go1 ≤ go の破れ']}",
              f"行き（上限なし）：{one['行き 標柱×枠']} 組中 a と go の食い違い {one['行き（上限なし） 食い違い']}・"
              f"家の標柱が病院の近くの停留所でもあるので行き先からその停留所を抜いて流し直した組 {one['流し直した 標柱×枠']}",
              f"書き出し：base.json {(SITE / 'base.json').stat().st_size // 1024} KB・"
              f"病院ごとの道のり {len(hosp)} 本で計 {size // 1024} KB・停留所 {len(stop_ids)}・便 {len(trip_ids)}"]
    (work / "home_report.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    bad = {k: v for k, v in one.items() if ("食い違い" in k or "破れ" in k) and v}
    assert not bad, f"乗り換えなしの突き合わせが合わない：{bad}"


def check_go(legs, s, targets, dep) -> None:
    """行きの道のり：s を dep に出て、乗るたびに余裕を守り、行き先の停留所に締め切りまでに着く。"""
    clock, here = None, s
    assert legs[0][0] == "乗る" and legs[0][3] == dep
    for l in legs:
        if l[0] == "乗る":
            assert l[1] == here and (clock is None or l[3] >= clock + SLACK) and l[4] >= l[3]
            clock, here = l[4], l[2]
        else:
            assert l[1] == here
            clock, here = clock + l[3], l[2]
    assert here in targets and clock <= targets[here], (s, legs)
    assert here != s, ("乗った標柱に戻って着く道のり", s, legs)
    assert legs[-1][0] == "乗る", ("病院の側で降りてから歩く道のり", s, legs)


def check_back(legs, s, nb) -> None:
    assert legs[0][0] == "乗る" and legs[0][1] in nb, ("病院の側で歩いてから乗る道のり", s, legs)
    clock, here = None, legs[0][1]
    for l in legs:
        if l[0] == "乗る":
            assert l[1] == here and (clock is None or l[3] >= clock + SLACK) and l[4] >= l[3]
            clock, here = l[4], l[2]
        else:
            assert l[1] == here
            clock = None if clock is None else clock + l[3]
            here = l[2]
    assert here == s and clock <= END_OF_DAY


if __name__ == "__main__":
    main()
