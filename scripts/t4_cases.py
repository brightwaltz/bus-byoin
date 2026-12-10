"""T4：照合 20 件の抜き出し。T3 の判定のマスから決まった種で層別に 20 件を選び、道のりと、照らす列を書き出す。

使い方: python3 scripts/t4_cases.py [日 YYYYMMDD] [曜日]   （既定 20261209 水、種 20261119）
入力:  data/work/<日>/ の roundtrip.json ほか（roundtrip.py の後に流す）
出力:  data/work/<日>/t4_cases.json  20 件の道のり（行き a・行き go・帰り d）と、否定の判定の列
       data/work/<日>/t4_cases.md    人が時刻表と照らすための一覧

1 件＝（まとまり, 病院, 受付の枠）の 1 マス。照らすのは次の 3 つ（歩き・乗り換えの余裕は仮定なので時刻表では照らせない）。
  1. 各区間の便が平日の時刻表にあり、時刻表に載る停留所で時刻が同じ
  2. 乗り換えができる（降りた時刻より後に次の便が出る）
  3. 否定の判定（行けない・片道だけ・滞在が短ければ）は、1 本の道のりでは「無い」ことを示せないので、
     病院の最寄りの停留所の、その路線の全部の発着（その日の全便）を書き出し、時刻表の列と全部突き合わせる
家の側は高知市のまとまりだけ（地図の対象。city.py の stop_city.json）。歩いて行ける距離のマス（a が 3 時より前）と、
病院の近くに停留所が無いマスは除く。その日にまったくつながらないマスは「行けない」に入れ、まとまりの全便を列に出す。
病院の側の端は T3 と同じく、病院から 500m 以内の停留所で直接降りる・直接乗る（11/22）。
"""
from __future__ import annotations

import csv
import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import INF, forward, journey  # noqa: E402
from roundtrip import (END_OF_DAY, SLACK, STAY_LONG, STAY_SHORT, fmt, hm, latest, load,  # noqa: E402
                       walk_s, windows)

ROOT = Path(__file__).resolve().parent.parent
SEED = 20261119
HOME_CITY = "39201"   # 高知市
# 高知市の家では「行けない」は、平日に便の無いまとまり（高知競馬場）だけだった（11/19）。そのため 1 件にして、
# 地図が出す否定の判定（片道だけ・滞在が短ければ）を厚くする
QUOTA = {"往復できる": 6, "滞在が短ければ": 6, "片道だけ": 7, "行けない": 1}
# 層に入れたい事業者（少なくとも 1 件ずつ）。JR 大栃線は香美市で、病院への行き方に入ることが少ないので、
# 見つからなければ見つからなかったと書く
WANT_FEEDS = ["Tosadentraffic_Streetcar", "Hokubutraffic_Localbus", "Tobutraffic_Localbus",
              "Nankokucity_Bus", "JRbus_Otochi", "Koryotraffic_Localbus"]
WANT_KINDS = ["直通", "同じ事業者で乗り換え", "事業者をまたぐ乗り換え", "歩いて乗り換え"]


def trip_info() -> dict:
    """trip（フィード名つき）→ 路線名・行き先（系統の記号を含む）"""
    out = {}
    for feed in sorted((ROOT / "data/raw/unz-kochi").iterdir()):
        if not feed.is_dir():
            continue
        tag = feed.name[len("GTFS-"):] if feed.name.startswith("GTFS-") else feed.name
        with (feed / "routes.txt").open(encoding="utf-8-sig") as f:
            routes = {r["route_id"]: r["route_long_name"] or r["route_short_name"] for r in csv.DictReader(f)}
        with (feed / "trips.txt").open(encoding="utf-8-sig") as f:
            for r in csv.DictReader(f):
                out[f"{tag}:{r['trip_id']}"] = {"route": routes.get(r["route_id"], r["route_id"]),
                                                "route_id": r["route_id"], "headsign": r["trip_headsign"]}
    return out


def feed_of(x: str) -> str:
    return x.split(":", 1)[0]


def kinds_of(legs: list) -> set[str]:
    """乗り換えの型（重なりうる）。同じ名前の別の標柱へ 0〜2 分歩くのも「歩いて乗り換え」に入れる。"""
    rides = [l for l in legs if l[0] == "乗る"]
    if len(rides) <= 1:
        return {"直通"}
    out = set()
    if any(l[0] == "歩く" for l in legs[1:-1]):
        out.add("歩いて乗り換え")
    out.add("事業者をまたぐ乗り換え" if len({feed_of(r[5]) for r in rides}) > 1 else "同じ事業者で乗り換え")
    return out


def legs_out(legs: list, stops: dict, ti: dict) -> list[dict]:
    out = []
    for l in legs:
        if l[0] == "歩く":
            out.append({"kind": "歩く", "from": stops[l[1]]["name"], "to": stops[l[2]]["name"], "min": round(l[3] / 60)})
        else:
            t = ti.get(l[5], {})
            out.append({"kind": "乗る", "feed": feed_of(l[5]), "route": t.get("route"), "headsign": t.get("headsign"),
                        "trip": l[5], "from": stops[l[1]]["name"], "from_id": l[1], "dep": fmt(l[3]),
                        "to": stops[l[2]]["name"], "to_id": l[2], "arr": fmt(l[4])})
    return out


def best_target(fw, targets: dict):
    """targets＝{停留所: 歩く秒}。病院の入口に最も早く着く停留所と時刻（そこで直接降りる。Forward.direct）。"""
    best = min(((fw.direct.get(s, INF) + w, s) for s, w in targets.items()), default=(INF, None))
    return best


def column(conns: list, stop_ids: set, route_ids: set, ti: dict, side: str) -> list[str]:
    """その停留所（まとまり）を通る、その路線の全便の時刻。side＝"dep"（そこで乗る）か "arr"（そこで降りる）"""
    out = set()
    for c in conns:
        rid = ti.get(c.trip, {}).get("route_id")
        if rid not in route_ids:
            continue
        if side == "dep" and c.frm in stop_ids and c.pickup:
            out.add((c.dep, ti[c.trip]["headsign"]))
        if side == "arr" and c.to in stop_ids and c.drop:
            out.add((c.arr, ti[c.trip]["headsign"]))
    return [f"{fmt(t)} {h}" for t, h in sorted(out)]


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    day = sys.argv[2] if len(sys.argv) > 2 else "水"
    work = ROOT / "data/work" / ymd
    conns, desc, foot, stops, hosp = load(work)
    gcity = json.loads((work / "stop_city.json").read_text())["groups"]
    groups = {g: v["stops"] for g, v in json.loads((work / "groups.json").read_text()).items()}
    home = [g for g in groups if gcity[g] == HOME_CITY]
    gname = {g: stops[ms[0]]["name"] for g, ms in groups.items()}
    rt = json.loads((work / "roundtrip.json").read_text())
    ti = trip_info()
    hbyid = {h["id"]: h for h in hosp}
    near = {h["id"]: {s["stop"]: walk_s(s["m"]) for s in h["near_stops"]} for h in hosp}

    # 判定のマスを全部並べる（歩いて行けるマスと、停留所が無い病院は除く）
    cells = []
    for h in rt["hospitals"]:
        hid = h["id"]
        if not near[hid]:
            continue
        for w in windows(hbyid[hid], day):
            rs, re_ = hm(w["start"]), hm(w["end"])
            for g in home:
                a, d = h["first_arrive"].get(g, INF), h["last_leave"].get(g, -INF)
                if a < 3 * 3600:
                    continue   # 歩いて行ける（バスに乗らない）
                if a > re_:
                    v = "行けない"
                else:
                    t = max(a, rs)
                    v = "往復できる" if t + STAY_LONG <= d else "滞在が短ければ" if t + STAY_SHORT <= d else "片道だけ"
                cells.append((v, hid, w["start"], w["end"], g, a, d))
    cells.sort()
    rnd = random.Random(SEED)
    rnd.shuffle(cells)

    fw0, lt0 = {}, {}

    def legs_for(hid, g, a, d, re_):
        nb = near[hid]
        res = {}
        if g not in fw0:
            fw0[g] = forward(conns, {s: 0 for s in groups[g]}, foot, SLACK)
            lt0[g] = latest(desc, {s: END_OF_DAY for s in groups[g]}, foot, SLACK, walk_to_board=False)
        fw = fw0[g]
        t, s = best_target(fw, nb)
        if s is not None and t < INF:
            res["a"] = {"time": fmt(t), "legs": journey(fw, s, direct=True), "stop": s}
        if d > -INF:
            lt = lt0[g]
            cand = [(lt[s] - w, s) for s, w in nb.items() if s in lt]
            dd, s0 = max(cand)
            fw2 = forward(conns, {s0: lt[s0]}, foot, SLACK, walk_from_sources=False)
            tt, sg = min((fw2.arrive.get(x, INF), x) for x in groups[g])
            res["d"] = {"time": fmt(dd), "leave_stop": s0, "home_arrive": fmt(tt) if tt < INF else None,
                        "legs": journey(fw2, sg)}
        if a <= re_:
            L = latest(desc, {s: re_ - w for s, w in nb.items()}, foot, SLACK, walk_from_targets=False)
            cand = [(L[s], s) for s in groups[g] if s in L]
            if cand:
                L0, s0 = max(cand)
                fw3 = forward(conns, {s0: L0}, foot, SLACK)
                t3, s3 = best_target(fw3, nb)
                res["go"] = {"time": fmt(L0), "door": fmt(t3), "legs": journey(fw3, s3, direct=True)}
        return res

    # 層別：判定ごとの数（QUOTA）を守りつつ、まだ入っていない事業者・乗り換えの型を足すものを先に取る
    picked, redraws = [], []
    seen_feeds, seen_kinds = set(), set()
    need = Counter(QUOTA)
    cache = {}

    def describe(c):
        if c not in cache:
            v, hid, st, en, g, a, d = c
            L = legs_for(hid, g, a, d, hm(en))
            feeds, kinds = set(), set()
            for k in ("a", "go", "d"):
                if k in L:
                    feeds |= {feed_of(l[5]) for l in L[k]["legs"] if l[0] == "乗る"}
                    if L[k]["legs"]:
                        kinds |= kinds_of(L[k]["legs"])
            cache[c] = (L, feeds, kinds)
        return cache[c]

    # 1 周目：足りない層を埋める。候補は各判定の先頭から 400 件まで見る（全部見ると重い）
    by_v = defaultdict(list)
    for c in cells:
        by_v[c[0]].append(c)
    for want in WANT_FEEDS + WANT_KINDS:
        if want in seen_feeds or want in seen_kinds:
            continue
        for v in sorted(QUOTA, key=lambda x: -need[x]):
            if need[v] == 0:
                continue
            hit = None
            for c in by_v[v][:400]:
                if c in picked:
                    continue
                L, feeds, kinds = describe(c)
                if want in feeds or want in kinds:
                    hit = c
                    break
            if hit:
                picked.append(hit)
                need[v] -= 1
                _, f, k = describe(hit)
                seen_feeds |= f
                seen_kinds |= k
                break
    # 2 周目：残りの数を、各判定の並び順（種で混ぜた順）で埋める。同じ病院が続かないようにする
    for v in QUOTA:
        for c in by_v[v]:
            if need[v] == 0:
                break
            if c in picked or any(p[1] == c[1] for p in picked if p[0] == v):
                continue
            picked.append(c)
            need[v] -= 1
            _, f, k = describe(c)
            seen_feeds |= f
            seen_kinds |= k

    out = []
    md = [f"# T4 照合 20 件（{ymd} {day}、種 {SEED}）", "",
          f"家の側：高知市のまとまり {len(home)}。マスの総数（歩いて行ける・停留所なしを除く）：{len(cells)}。判定ごと：" +
          "・".join(f"{k} {v}" for k, v in Counter(c[0] for c in cells).most_common()),
          f"入った事業者：{sorted(seen_feeds)}", f"入らなかった事業者：{[f for f in WANT_FEEDS if f not in seen_feeds]}",
          f"入った乗り換えの型：{sorted(seen_kinds)}", ""]
    for i, c in enumerate(sorted(picked, key=lambda c: list(QUOTA).index(c[0])), 1):
        v, hid, st, en, g, a, d = c
        L, feeds, kinds = describe(c)
        h = hbyid[hid]
        rec = {"n": i, "verdict": v, "hospital": h["name"], "window": [st, en], "group": g, "group_name": gname[g],
               "a": fmt(a) if a < INF else None, "d": fmt(d) if d > -INF else None, "kinds": sorted(kinds),
               "feeds": sorted(feeds)}
        md += [f"## {i}. {v}：{gname[g]}（{g}）→ {h['name']}　受付 {st}〜{en}",
               f"- a（最も早く着く）{rec['a']}・d（帰りの最終）{rec['d']}・型 {'・'.join(sorted(kinds))}"]
        for k, label in (("a", "行き（始発から、最も早く着く）"), ("go", "行き（受付の終わりに間に合う最も遅い出発）"),
                         ("d", "帰り（最終便）")):
            if k not in L:
                continue
            lo = legs_out(L[k]["legs"], stops, ti)
            rec[k] = {**{kk: vv for kk, vv in L[k].items() if kk != "legs"}, "legs": lo}
            md.append(f"- {label}：{L[k]['time']}")
            for l in lo:
                if l["kind"] == "歩く":
                    md.append(f"  - 歩く {l['from']} → {l['to']} {l['min']} 分")
                else:
                    md.append(f"  - 乗る [{l['feed']}] {l['route']}／{l['headsign']}：{l['from']} {l['dep']} → {l['to']} {l['arr']}")
        # 否定の判定は列で照らす：病院の側の停留所での、使った路線の全便
        if v != "往復できる":
            cols = {}
            nb_ids = set(near[hid])
            if v == "行けない" and "a" not in L:
                ids = set(groups[g])
                cols["まとまりの停留所を出る便（全路線）"] = [f"{fmt(c.dep)} {ti[c.trip]['route']}" for c in conns if c.frm in ids]
            if v == "行けない" and "a" in L:
                rides = [l for l in L["a"]["legs"] if l[0] == "乗る"]
                if rides:
                    r = rides[-1]
                    rid = {ti[r[5]]["route_id"]}
                    cols["病院の側で降りる（最後の便の路線）"] = column(conns, {r[2]}, rid, ti, "arr")
            if v in ("片道だけ", "滞在が短ければ") and "d" in L:
                rides = [l for l in L["d"]["legs"] if l[0] == "乗る"]
                if rides:
                    r = rides[0]
                    rid = {ti[r[5]]["route_id"]}
                    cols["病院の側で乗る（最初の便の路線）"] = column(conns, {r[1]}, rid, ti, "dep")
            rec["columns"] = cols
            for k, ts in cols.items():
                md.append(f"- 列：{k}（{len(ts)} 便）")
                md.append("  - " + "／".join(ts))
        out.append(rec)
        md.append("")
    (work / "t4_cases.json").write_text(json.dumps({"seed": SEED, "cells": len(cells), "cases": out,
                                                    "redraws": redraws}, ensure_ascii=False, indent=1))
    (work / "t4_cases.md").write_text("\n".join(md) + "\n")
    print("\n".join(md[:6]))


if __name__ == "__main__":
    main()
