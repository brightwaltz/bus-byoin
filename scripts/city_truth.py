"""試し B の B1 の正解（配らない）：市（今は熊本市）の家の側の標柱ごと × 病院ごとに a・d・go（受付の終わりごと）・a1・d1・go1 を、
高知と同じ csa.py の決まりで出す。scripts/home_tables.py の 1・2 と同じ計算（道のりと乗る回数ごとの案は出さない）。

使い方: python3 -I scripts/city_truth.py kumamoto [プロセス数（既定 20）]   （city_bundle.py の後。熊本で約 10 分）
入力:  data/work/<市>/<日>/（city_bundle.py の出力：connections.csv・transfers.json・stops.json・hospitals.json・home_stops.json）
出力:  data/work/<市>/<日>/truth.json  {"day", "stop_ids": [家の側の標柱の ID], "hospitals": [{"id", "a": [...], "d", "a1", "d1",
                                        "go": {受付の終わり: [...]}, "go1": {...}}]}（並びは stop_ids と同じ。無い値は null）
       data/work/<市>/<日>/truth_report.txt  数と、home_tables.py と同じ突き合わせ（a1 と go1、a と go、a≤a1・d1≤d・go1≤go）

home_tables.py との違いは書き方だけ：標柱 s ごとの計算（1）と、（病院, 受付の終わり）ごとの計算（2）をプロセスに分ける。
go1 は latest_rounds の乗る回数 1 回の値（home_tables は K＝3 で流して board[1] を取る。回 1 は回 2 以降に依らないので
K＝1 で同じ値になる）。病院の近くの停留所でもある家の標柱は、行き先からその停留所を抜いて流し直す（home_tables の own）。
"""
from __future__ import annotations

import json
import sys
import time
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import INF, NO_TRANSFER, forward, latest, latest_rounds  # noqa: E402
from home_tables import HOME_M, WEEKDAYS  # noqa: E402
from roundtrip import END_OF_DAY, SLACK, hm, load, walk_s, windows  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DAY = {"kumamoto": "20261209"}
G: dict = {}


def init(work: str) -> None:
    w = Path(work)
    conns, desc, foot, stops, hosp = load(w)
    G.update(conns=conns, desc=desc, foot=foot, hosp=hosp, S=json.loads((w / "home_stops.json").read_text()),
             near={h["id"]: {x["stop"]: walk_s(x["m"]) for x in h["near_stops"]} for h in hosp})


def per_stop(s: str):
    """home_tables の 1：標柱 s から a・d（上限なし）と a1・d1（乗り換えなし）。"""
    conns, desc, foot, hosp, near = G["conns"], G["desc"], G["foot"], G["hosp"], G["near"]
    out = {h["id"]: [None, None, None, None] for h in hosp}
    for slack, col in ((SLACK, 0), (NO_TRANSFER, 2)):
        fw = forward(conns, {s: 0}, foot, slack, walk_from_sources=False)
        lt = latest(desc, {s: END_OF_DAY}, foot, slack, walk_from_targets=False, walk_to_board=False, walk_only=False)
        for h in hosp:
            nb = near[h["id"]]
            a = min((fw.direct[x] + w for x, w in nb.items()
                     if x in fw.direct and fw.dparent.get(x) != ("src",)), default=INF)
            d = max((lt[x] - w for x, w in nb.items() if x in lt), default=-INF)
            out[h["id"]][col] = a if a < INF else None
            out[h["id"]][col + 1] = d if d > -INF else None
    return s, out


def per_end(job):
    """home_tables の 2：（病院, 受付の終わり）ごとに go（上限なし）と go1（乗る回数 1 回）。"""
    hid, end = job
    desc, foot, S = G["desc"], G["foot"], G["S"]
    nb = G["near"][hid]
    targets = {x: hm(end) - w for x, w in nb.items()}
    L = latest(desc, targets, foot, SLACK, walk_from_targets=False, walk_to_board=False, walk_only=False)
    R1 = latest_rounds(desc, targets, foot, SLACK, 1, walk_from_targets=False).board[1]
    go = {s: L[s] for s in S if s in L}
    go1 = {s: R1[s] for s in S if s in R1}
    redo = 0
    for s in set(S).intersection(nb):
        t2 = {x: v for x, v in targets.items() if x != s}
        go.pop(s, None)
        go1.pop(s, None)
        redo += 1
        if not t2:
            continue
        L2 = latest(desc, t2, foot, SLACK, walk_from_targets=False, walk_to_board=False, walk_only=False)
        R2 = latest_rounds(desc, t2, foot, SLACK, 1, walk_from_targets=False).board[1]
        if s in L2:
            go[s] = L2[s]
        if s in R2:
            go1[s] = R2[s]
    return hid, end, go, go1, redo


def main() -> None:
    key = sys.argv[1] if len(sys.argv) > 1 else "kumamoto"
    procs = int(sys.argv[2]) if len(sys.argv) > 2 else 20
    # 全国の束（nation_bundle.py、鍵 m<5 桁>）は計算する日を base.json から読む（熊本は今までどおり DAY）
    ymd = DAY.get(key) or json.loads((ROOT / "site/data" / key / "base.json").read_text())["day"]
    work = ROOT / "data/work" / key / ymd
    init(str(work))
    S, hosp, near, conns = G["S"], G["hosp"], G["near"], G["conns"]
    first_dep = min(c.dep for c in conns)
    assert first_dep > walk_s(HOME_M)
    # 受付の終わりは base.json の曜日（weekdays）だけ（全国の束は選べる曜日を絞ることがある、追記 5。熊本は 5 曜日のまま）
    days = json.loads((ROOT / "site/data" / key / "base.json").read_text())["weekdays"]
    jobs = [(h["id"], end) for h in hosp if near[h["id"]]
            for end in sorted({w["end"] for d in days for w in windows(h, d)})]
    t0 = time.time()
    A, D, A1, D1 = ({h["id"]: {} for h in hosp} for _ in range(4))
    GO, GO1 = ({h["id"]: {} for h in hosp} for _ in range(2))
    redo = 0
    with Pool(procs, initializer=init, initargs=(str(work),)) as pool:
        for s, out in pool.imap_unordered(per_stop, S, chunksize=8):
            for hid, (a, d, a1, d1) in out.items():
                A[hid][s], D[hid][s], A1[hid][s], D1[hid][s] = a, d, a1, d1
        t1 = time.time()
        for hid, end, go, go1, r in pool.imap_unordered(per_end, jobs, chunksize=1):
            GO[hid][end], GO1[hid][end] = go, go1
            redo += r
    t2 = time.time()

    # home_tables と同じ突き合わせ
    one = Counter()
    for hid, end in jobs:
        for s in S:
            one["行き 標柱×枠"] += 1
            a1, a = A1[hid][s], A[hid][s]
            one["行き 食い違い"] += (a1 is not None and a1 <= hm(end)) != (s in GO1[hid][end])
            one["行き（上限なし） 食い違い"] += (a is not None and a <= hm(end)) != (s in GO[hid][end])
            one["go1 ≤ go の破れ"] += s in GO1[hid][end] and not (s in GO[hid][end] and GO1[hid][end][s] <= GO[hid][end][s])
    for h in hosp:
        for s in S:
            a, a1, d, d1 = A[h["id"]][s], A1[h["id"]][s], D[h["id"]][s], D1[h["id"]][s]
            one["a ≤ a1 の破れ"] += a1 is not None and not (a is not None and a <= a1)
            one["d1 ≤ d の破れ"] += d1 is not None and not (d is not None and d1 <= d)

    truth = {"day": ymd, "stop_ids": S, "hospitals": [{
        "id": h["id"],
        "a": [A[h["id"]][s] for s in S], "d": [D[h["id"]][s] for s in S],
        "a1": [A1[h["id"]][s] for s in S], "d1": [D1[h["id"]][s] for s in S],
        "go": {end: [GO[h["id"]][end].get(s) for s in S] for end in sorted(GO[h["id"]])},
        "go1": {end: [GO1[h["id"]][end].get(s) for s in S] for end in sorted(GO1[h["id"]])},
    } for h in hosp]}
    (work / "truth.json").write_text(json.dumps(truth, separators=(",", ":")))
    n_ab = sum(1 for h in hosp for s in S)
    filled = Counter()
    for h in hosp:
        for s in S:
            for f, T in (("a", A), ("d", D), ("a1", A1), ("d1", D1)):
                filled[f] += T[h["id"]][s] is not None
    go_cells = sum(len(S) for _ in jobs)
    go_filled = sum(len(GO[hid][end]) for hid, end in jobs)
    go1_filled = sum(len(GO1[hid][end]) for hid, end in jobs)
    lines = [f"{key} {ymd}：家の側の標柱 {len(S)} × 病院 {len(hosp)}（停留所のある {sum(1 for h in hosp if near[h['id']])}）＝ {n_ab} 組・"
             f"（病院, 受付の終わり）{len(jobs)}・プロセス {procs}",
             "値のある組：" + "・".join(f"{f} {filled[f]}" for f in ("a", "d", "a1", "d1"))
             + f"／go・go1 は {go_cells} 枠中 go {go_filled}・go1 {go1_filled}",
             f"病院の近くの停留所でもある家の標柱を抜いて流し直した組（標柱×枠）{redo}",
             f"時間：標柱ごと（a・d・a1・d1）{t1 - t0:.0f} 秒・受付の終わりごと（go・go1）{t2 - t1:.0f} 秒",
             f"突き合わせ（home_tables と同じ）：行き {one['行き 標柱×枠']} 組中 a1 と go1 の食い違い {one['行き 食い違い']}・"
             f"a と go の食い違い {one['行き（上限なし） 食い違い']}・破れ a≤a1 {one['a ≤ a1 の破れ']}・d1≤d {one['d1 ≤ d の破れ']}・"
             f"go1≤go {one['go1 ≤ go の破れ']}",
             f"書き出し truth.json {(work / 'truth.json').stat().st_size:,} バイト"]
    (work / "truth_report.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    bad = {k: v for k, v in one.items() if ("食い違い" in k or "破れ" in k) and v}
    assert not bad, f"突き合わせが合わない：{bad}"


if __name__ == "__main__":
    main()
