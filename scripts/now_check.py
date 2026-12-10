"""「家を出る時刻」を決めたときの計算（site/now.js）を確かめるための、Python の答え（11/20）。

使い方: python3 scripts/now_check.py [日 YYYYMMDD] [家の数]   （home_check.py の後。約 1 分）
入力:  data/work/<日>/、site/data/base.json、data/work/<日>/home_samples.json（無作為の家）
出力:  data/work/<日>/now_samples.json（tests/js_now_check.mjs が JS の答えと比べる）

家ごとに時刻を 3 つ選び、病院ごとに次を出す。
  a・a1   その時刻に家を出て、病院に最も早く着く時刻（乗り換えあり・なし）。csa.forward を家の標柱ごとに流し、最小をとる
          （標柱 s には 時刻＋家から歩く秒 に着く。s で直接乗り、隣の標柱へは歩かない。s そのものに着くのは数えない。
          病院の側も、病院から 500m 以内の停留所で直接降りる（Forward.direct、11/22）。home_tables の a と同じ決まり）
  leave   病院に a までに着ける、家を出る最も遅い時刻（抜き取りの病院だけ）。now.js は前向きの二分探索で出すが、こちらは
          逆向きの csa.latest（行き先＝病院の近くの停留所に a − 歩く秒）で出す。家の標柱 s が行き先にも入るときは、s を
          抜いて流し直す（home_tables の go と同じ）。s で乗れるのは 時刻＋歩く秒 より後だけ
  verdicts 曜日ごとの判定（home_compose.hospital_verdict_at）
"""
from __future__ import annotations

import json
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import INF, NO_TRANSFER, forward, latest  # noqa: E402
from home_compose import home_stops, hospital_verdict_at  # noqa: E402
from roundtrip import SLACK, load  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TIMES = [6 * 3600 + 40 * 60, 9 * 3600 + 5 * 60, 13 * 3600 + 20 * 60]   # 家ごとに 1 つずつ足す無作為の時刻とは別に、全部の家で見る


def arrivals(conns, foot, ids, base, hs, t, slack):
    a = [None] * len(base["hospitals"])
    for _, i, w in hs:
        s = ids[i]
        fw = forward(conns, {s: t + w}, foot, slack, walk_from_sources=False)
        for k, h in enumerate(base["hospitals"]):
            for x, wx in h["near"]:
                sx = ids[x]
                if sx in fw.direct and fw.dparent.get(sx) != ("src",) and fw.direct[sx] < INF:
                    v = fw.direct[sx] + wx
                    if a[k] is None or v < a[k]:
                        a[k] = v
    return a


def leave_latest(desc, foot, ids, h, hs, t, A, slack):
    if A is None:
        return None
    targets = {ids[x]: A - wx for x, wx in h["near"]}
    full = latest(desc, targets, foot, slack, walk_from_targets=False, walk_to_board=False, walk_only=False)
    best = None
    for _, i, w in hs:
        s = ids[i]
        L = full
        if s in targets:
            t2 = {x: v for x, v in targets.items() if x != s}
            L = latest(desc, t2, foot, slack, walk_from_targets=False, walk_to_board=False, walk_only=False) if t2 else {}
        if s in L and L[s] >= t + w:
            if best is None or L[s] - w > best:
                best = L[s] - w
    return best


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    n_homes = int(sys.argv[2]) if len(sys.argv) > 2 else 40
    work = ROOT / "data/work" / ymd
    conns, desc, foot, _, _ = load(work)
    base = json.loads((ROOT / "site/data/base.json").read_text())
    ids = base["stop_ids"]
    asm = base["assumptions"]
    homes = json.loads((work / "home_samples.json").read_text())[:n_homes]
    rnd = random.Random(1120)
    out = []
    t0 = time.time()
    for n, hm_ in enumerate(homes):
        hs = home_stops(base, hm_["lat"], hm_["lon"])
        if not hs:
            continue
        for t in TIMES + [rnd.randrange(5 * 3600, 19 * 3600, 60)]:
            a = arrivals(conns, foot, ids, base, hs, t, SLACK)
            a1 = arrivals(conns, foot, ids, base, hs, t, NO_TRANSFER)
            pick = [k for k in range(len(a)) if a[k] is not None]
            rnd.shuffle(pick)
            leave = {}
            for k in pick[:4]:
                h = base["hospitals"][k]
                leave[k] = [leave_latest(desc, foot, ids, h, hs, t, a[k], SLACK),
                            leave_latest(desc, foot, ids, h, hs, t, a1[k], NO_TRANSFER)]
            out.append({"lat": hm_["lat"], "lon": hm_["lon"], "t": t, "a": a, "a1": a1,
                        "leave": {str(k): v for k, v in leave.items()}})
            out[-1]["verdicts"] = {}
            for k, h in enumerate(base["hospitals"]):
                r = dict(hm_["hospitals"][k])
                r["a"], r["a1"] = a[k], a1[k]
                r["no_stop"] = not h["near"]
                vv = {}
                for d in base["weekdays"]:
                    for dept in ([None, "内科"] if d == "水" else [None]):
                        kind, per = hospital_verdict_at(asm, h, r, d, dept, t)
                        vv[f"{d}|{dept or ''}"] = [kind, per]
                out[-1]["verdicts"][str(k)] = vv
        if n % 10 == 9:
            print(f"家 {n + 1}／{len(homes)}（{time.time() - t0:.0f} 秒）", flush=True)
    (work / "now_samples.json").write_text(json.dumps(out, ensure_ascii=False))
    n_leave = sum(len(s["leave"]) for s in out)
    print(f"now_samples.json：家 {len(homes)}・（家, 時刻）{len(out)} 組・病院 {len(base['hospitals'])}・"
          f"家を出る最も遅い時刻の抜き取り {n_leave} 組（{time.time() - t0:.0f} 秒）")


if __name__ == "__main__":
    main()
