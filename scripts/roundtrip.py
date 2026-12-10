"""T3：病院 × その曜日の外来受付の枠ごとに、家の側の停留所から往復できるかを判定する。

使い方: python3 scripts/roundtrip.py [日 YYYYMMDD] [曜日 月〜金]   （既定 20261209 水）
入力:  data/work/<日>/（ingest.py の出力）
出力:  data/work/<日>/groups.json     家の側の停留所のまとまり（同じ名前で 300m 以内の標柱をまとめる。上りと下りは別の stop_id のため）
       data/work/<日>/roundtrip.json  まとまり × 病院ごとに
                                       first_arrive  その日の始発から出て、病院（の入口）に最も早く着く時刻 a
                                       last_leave    病院を出て、その日のうちにまとまりへ帰れる最も遅い時刻 d（帰りの最終便）
                                     受付の枠ごとに
                                       go         受付の終わりに間に合う、まとまりからの最も遅い出発（表示用）
                                       back_long  受付の終わり＋滞在の長い方で病院を出て、まとまりに着く時刻（付け足しの情報）
       data/work/<日>/t3_report.txt   数の控えと、確かめの結果

判定（まとまり × 病院の受付の枠）。v＝max(a, 受付の始まり)＝受付に並べる最も早い時刻
  行けない         a が受付の終わりより後（間に合う便が無い）
  往復できる       v＋滞在の長い方 ≤ d
  滞在が短ければ   v＋滞在の短い方 ≤ d
  片道だけ         それ以外（着けるが、診察のあとに帰る便が無い）
仮定【仮】は下の定数。歩く速さは遅い方（毎分 50m）で計算する。
病院の側の端（11/22）：病院から 500m 以内の停留所で直接降りる・直接乗る。降りてから隣の停留所へ歩いて病院へ向かう、
病院から隣の停留所へ歩いて乗る、は数えない（csa.py の冒頭）。まとまりの側の端は今までどおり 300m の歩きを当てる。
"""
from __future__ import annotations

import csv
import json
import os
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import INF, Conn, forward, latest, order_key  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
WALK_M_PER_MIN = 50     # 【仮】歩く速さ（遅い方）
DETOUR = 1.3            # 【仮】直線距離から道のりへ
SLACK = 3 * 60          # 【仮】乗り換えの余裕
STAY_SHORT = 1 * 3600   # 【仮】病院での滞在（短い方）
STAY_LONG = 3 * 3600    # 【仮】病院での滞在（長い方）
GROUP_M = 300


def hm(t: str) -> int:
    h, m = t.split(":")
    return int(h) * 3600 + int(m) * 60


def fmt(s: int) -> str:
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}"


def walk_s(m: float) -> int:
    return round(m * DETOUR / WALK_M_PER_MIN * 60)


def load(work: Path):
    conns = []
    with (work / "connections.csv").open() as f:
        for r in csv.DictReader(f):
            conns.append(Conn(int(r["dep"]), int(r["arr"]), r["from"], r["to"], r["trip"],
                              r["pickup"] == "1", r["drop"] == "1", int(r["seq"])))
    conns.sort(key=order_key)
    desc = sorted(conns, key=order_key, reverse=True)
    foot = defaultdict(list)
    for a, b, m in json.loads((work / "transfers.json").read_text()):
        w = round(m / WALK_M_PER_MIN * 60)   # transfers.json の m は ×1.3 済み
        foot[a].append((b, w))
        foot[b].append((a, w))
    stops = json.loads((work / "stops.json").read_text())
    hosp = json.loads((work / "hospitals.json").read_text())
    return conns, desc, dict(foot), stops, hosp


def make_groups(stops: dict, foot: dict) -> dict[str, list[str]]:
    parent = {s: s for s in stops}

    def root(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for a, ns in foot.items():
        for b, w in ns:
            # foot の秒から距離に戻す（×1.3 済みの道のり）
            if stops[a]["name"] == stops[b]["name"] and w * WALK_M_PER_MIN / 60 <= GROUP_M * DETOUR:
                parent[root(a)] = root(b)
    groups = defaultdict(list)
    for s in stops:
        groups[root(s)].append(s)
    out = {}
    for i, (_, ms) in enumerate(sorted(groups.items(), key=lambda kv: (stops[kv[1][0]]["name"], kv[0]))):
        out[f"g{i:04d}"] = sorted(ms)
    return out


def window_kind(a: str, b: str) -> str:
    """判定に使える枠か。ナビイには 00:00〜00:00（0 分）・終わりが始まりより前・00:00〜23:59（救急科の終日）がある。"""
    x, y = hm(a), hm(b)
    if x == y:
        return "0分"
    if y < x:
        return "終わりが始まりより前"
    if y - x >= 20 * 3600:
        return "終日（救急など）"
    return ""


def windows(h: dict, day: str, skipped: Counter | None = None) -> list[dict]:
    """その曜日の外来受付の枠（開始・終了が同じものはまとめる）。使えない枠は数えて外す。"""
    w = defaultdict(list)
    for name, dep in h["departments"].items():
        for s in dep["slots"]:
            ab = s["reception"].get(day)
            if ab and ab[0] and ab[1]:
                w[(ab[0], ab[1])].append(name)
    out = []
    for (a, b), ds in sorted(w.items()):
        k = window_kind(a, b)
        if k:
            if skipped is not None:
                skipped[k] += 1
            continue
        out.append({"start": a, "end": b, "departments": sorted(set(ds))})
    return out


END_OF_DAY = 30 * 3600   # 帰りの締め切り（翌 6 時。GTFS の 24 時を超える時刻も含める）


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    day = sys.argv[2] if len(sys.argv) > 2 else "水"
    rate = float(os.environ.get("T3_CHECK_RATE", "0.002"))
    work = ROOT / "data/work" / ymd
    conns, desc, foot, stops, hosp = load(work)
    groups = make_groups(stops, foot)
    (work / "groups.json").write_text(json.dumps(
        {g: {"name": stops[ms[0]]["name"], "lat": round(sum(stops[s]["lat"] for s in ms) / len(ms), 6),
             "lon": round(sum(stops[s]["lon"] for s in ms) / len(ms), 6), "stops": ms} for g, ms in groups.items()},
        ensure_ascii=False))
    near = {h["id"]: {s["stop"]: walk_s(s["m"]) for s in h["near_stops"]} for h in hosp}

    # 1. まとまりごとに 2 回：始発から前向き（病院に最も早く着く a）、終車から逆向き（病院を出てよい最も遅い d）
    first, last = defaultdict(dict), defaultdict(dict)
    for g, ms in groups.items():
        fw = forward(conns, {s: 0 for s in ms}, foot, SLACK)
        lt = latest(desc, {s: END_OF_DAY for s in ms}, foot, SLACK, walk_to_board=False)
        for h in hosp:
            nb = near[h["id"]]
            a = min((fw.direct.get(s, INF) + w for s, w in nb.items()), default=INF)
            d = max((lt[s] - w for s, w in nb.items() if s in lt), default=-INF)
            if a < INF:
                first[h["id"]][g] = a
            if d > -INF:
                last[h["id"]][g] = d

    # 2. 受付の枠ごと：go（最も遅い出発）と back_long、判定、全数の整合
    result, verdicts, checks, skipped, mismatch = [], Counter(), [], Counter(), Counter()
    rnd = random.Random(20261117)
    for h in hosp:
        hid, nb = h["id"], near[h["id"]]
        hw = {"id": hid, "name": h["name"], "city": h["city"], "lat": h["lat"], "lon": h["lon"],
              "open_on_day": day in h.get("open_weekly", []),
              "first_arrive": first[hid], "last_leave": last[hid], "windows": []}
        ws = windows(h, day, skipped)
        if not ws:
            skipped["使える枠が 1 つも無い病院"] += 1
        for w in ws:
            rs, re_ = hm(w["start"]), hm(w["end"])
            item = dict(w, go={}, back_long={})
            if not nb:
                verdicts["病院の近くに停留所なし"] += len(groups)
                hw["windows"].append(item)
                continue
            targets = {s: re_ - ws_ for s, ws_ in nb.items()}
            L = latest(desc, targets, foot, SLACK, walk_from_targets=False)
            src = {s: re_ + STAY_LONG + ws_ for s, ws_ in nb.items()}
            fl = forward(conns, src, foot, SLACK, walk_from_sources=False)
            for g, ms in groups.items():
                cand = [(L[s], s) for s in ms if s in L]
                go = max(cand) if cand else None
                bl = min(fl.arrive.get(s, INF) for s in ms)
                # バスに乗らずに、病院の近くの停留所から隣のまとまりの停留所へ歩く（まとまりの側の歩き。latest の walk_only と同じ）
                bl = min([bl] + [src[x] + w for s in ms for x, w in foot.get(s, ()) if x in src])
                a, d = first[hid].get(g, INF), last[hid].get(g, -INF)
                if go:
                    item["go"][g] = go[0]
                    if rnd.random() < rate:
                        checks.append((h["name"], w["end"], g, go[1], go[0], targets))
                if bl < INF:
                    item["back_long"][g] = bl
                # 全数の整合：逆向きの go と前向きの a、前向きの back_long と逆向きの d は同じことを言うはず
                if (go is not None) != (a <= re_):
                    mismatch["行き（go と a）"] += 1
                if (bl < INF) != (d >= re_ + STAY_LONG):
                    mismatch["帰り（back_long と d）"] += 1
                if a > re_:
                    v = "行けない"
                else:
                    t = max(a, rs)
                    v = "往復できる" if t + STAY_LONG <= d else "滞在が短ければ" if t + STAY_SHORT <= d else "片道だけ"
                verdicts[v] += 1
            hw["windows"].append(item)
        result.append(hw)
    (work / "roundtrip.json").write_text(json.dumps(
        {"day": ymd, "weekday": day,
         "assumptions": {"walk_m_per_min": WALK_M_PER_MIN, "detour": DETOUR, "slack_s": SLACK,
                         "stay_short_s": STAY_SHORT, "stay_long_s": STAY_LONG, "group_m": GROUP_M,
                         "end_of_day_s": END_OF_DAY},
         "hospitals": result}, ensure_ascii=False))

    # 3. 抜き取り：L に出れば間に合い、L の 1 分後では間に合わない（最も遅いことの確かめ）
    bad = []
    for name, end, g, s, L0, targets in checks:
        def reach(t):
            fw = forward(conns, {s: t}, foot, SLACK)
            return min((fw.direct.get(x, INF) - lim for x, lim in targets.items()), default=INF) <= 0
        ok_now, ok_late = reach(L0), reach(L0 + 60)
        if not ok_now or ok_late:
            bad.append(f"  {name} 受付〜{end} {g} {s} L={fmt(L0)} 間に合う={ok_now} 1分後も間に合う={ok_late}")

    # 4. 受付の枠を外したことで、その曜日に受付の値があるのに使える枠が 0 になった（病院, 診療科）
    lost = []
    for h in hosp:
        for name, dep in h["departments"].items():
            vals = [s["reception"].get(day) for s in dep["slots"] if s["reception"].get(day)]
            if vals and all(window_kind(*ab) for ab in vals if ab[0] and ab[1]):
                consult = [s["consult"].get(day) for s in dep["slots"] if s["consult"].get(day)]
                lost.append((h["name"], name, vals, consult))
    n_win = sum(len(h["windows"]) for h in result)
    cells = sum(verdicts.values())
    lines = [f"日 {ymd}（{day}）・まとまり {len(groups)}（停留所 {len(stops)}、県内の全停留所。高知市だけの数ではない）・病院 {len(result)}・受付の枠 {n_win}",
             f"仮定：歩く 毎分{WALK_M_PER_MIN}m×{DETOUR}・乗り換えの余裕 {SLACK // 60} 分・滞在 {STAY_SHORT // 3600}〜{STAY_LONG // 3600} 時間",
             "外した受付の枠：" + "・".join(f"{k} {v}" for k, v in skipped.most_common()),
             "判定（まとまり × 病院の枠）：" + "・".join(f"{k} {v}" for k, v in verdicts.most_common()),
             f"全数の整合：{cells - verdicts['病院の近くに停留所なし']} マス中 食い違い "
             + ("0" if not mismatch else "・".join(f"{k} {v}" for k, v in mismatch.items())),
             f"抜き取り（最も遅い出発）：{len(checks)} 組中 食い違い {len(bad)}"] + bad
    lines.append(f"受付の値があるのに使える枠が 0 になった（病院, 診療科）：{len(lost)} 組"
                 f"（うち内科 {sum(1 for x in lost if x[1] == '内科')}、"
                 f"診療時間には使える枠がある {sum(1 for x in lost if any(c[0] and c[1] and not window_kind(*c) for c in x[3]))}）")
    for hn, dn, vals, consult in lost:
        lines.append(f"  {hn}／{dn}：受付 {vals} 診療 {consult}")
    (work / "t3_report.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
