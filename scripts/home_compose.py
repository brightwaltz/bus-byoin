"""家の位置から、標柱ごとの表（site/data/base.json）を合わせて病院ごとの値と判定を出す。site/calc.js と同じ計算。

ブラウザ（calc.js）と食い違わないように、距離・歩く秒・丸めは calc.js と同じ式にする（丸めは四捨五入、Python の
round の偶数丸めは使わない）。確かめは scripts/home_check.py と tests/js_check.mjs。
"""
from __future__ import annotations

import math

VERDICTS = ["往復できる", "滞在が短ければ", "片道だけ", "行けない"]   # よい順（roundtrip.py・T3・T4 と同じ 4 段）
# 地図の 5 段（11/20）：「往復できる」を、行きも帰りも 1 本だけ乗る（乗り換えなし）で往復できるかで 2 つに分ける
VERDICTS5 = ["乗り換えなしで往復", "乗り換えれば往復", "滞在が短ければ", "片道だけ", "行けない"]


def dist_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    la1, lo1, la2, lo2 = (x * math.pi / 180 for x in (lat1, lon1, lat2, lon2))
    x = (lo2 - lo1) * math.cos((la1 + la2) / 2)
    return 6371000 * math.sqrt(x * x + (la2 - la1) * (la2 - la1))


def walk_sec(m: float, asm: dict) -> int:
    return int(math.floor(m * asm["detour"] / asm["walk_m_per_min"] * 60 + 0.5))


def home_stops(base: dict, lat: float, lon: float) -> list[tuple[int, int, int]]:
    """家から home_m 以内の標柱：(home_stops の中の位置, 停留所の番号, 歩く秒)。"""
    asm = base["assumptions"]
    out = []
    for j, i in enumerate(base["home_stops"]):
        _, slat, slon = base["stops"][i]
        m = dist_m(lat, lon, slat, slon)
        if m <= asm["home_m"]:
            out.append((j, i, walk_sec(m, asm)))
    return out


def hm(t: str) -> int:
    h, m = t.split(":")
    return int(h) * 3600 + int(m) * 60


def compose(base: dict, lat: float, lon: float) -> dict:
    """病院ごとに a・d・go（受付の終わりごと）と、乗り換えなしの a1・d1・go1、歩いて行けるか。"""
    asm = base["assumptions"]
    hs = home_stops(base, lat, lon)
    out = {"stops": hs, "hospitals": []}
    for h in base["hospitals"]:
        m = dist_m(lat, lon, h["lat"], h["lon"])
        r = {"m": m, "walkable": m <= asm["home_m"], "no_stop": not h["near"]}
        for sfx in ("", "1"):
            r["a" + sfx] = min((h["a" + sfx][j] for j, _, _ in hs if h["a" + sfx][j] is not None), default=None)
            r["d" + sfx] = max((h["d" + sfx][j] for j, _, _ in hs if h["d" + sfx][j] is not None), default=None)
            r["go" + sfx] = {end: max((arr[j] - w for j, _, w in hs if arr[j] is not None), default=None)
                             for end, arr in h["go" + sfx].items()}
        out["hospitals"].append(r)
    return out


def verdict(asm: dict, r: dict, start: str, end: str) -> str:
    """受付の枠 1 つの判定（roundtrip.py と同じ式）。歩いて行ける・停留所なしは呼ぶ側で先に分ける。"""
    rs, re_ = hm(start), hm(end)
    a, d = r["a"], r["d"]
    if a is None or a > re_:
        return "行けない"
    v = max(a, rs)
    if d is not None and v + asm["stay_long_s"] <= d:
        return "往復できる"
    if d is not None and v + asm["stay_short_s"] <= d:
        return "滞在が短ければ"
    return "片道だけ"


def verdict5(asm: dict, r: dict, start: str, end: str) -> str:
    """地図の 5 段。4 段の判定が「往復できる」のときだけ、乗り換えなしの a1・d1 で同じ式をもう一度見る。"""
    v = verdict(asm, r, start, end)
    if v != "往復できる":
        return v
    one = verdict(asm, {"a": r["a1"], "d": r["d1"]}, start, end)
    return "乗り換えなしで往復" if one == "往復できる" else "乗り換えれば往復"


def hospital_verdict_at(asm: dict, h: dict, r: dict, day: str, dept, t) -> tuple[str, list[str]]:
    """病院の判定と枠ごとの判定（site/calc.js の hospitalVerdictAt と同じ決め方、11/20）。

    t（家を出る時刻、その日の 0 時からの秒）を決めたときは、r の a・a1 を「t に家を出て最も早く着く時刻」にしておく。
    受付の終わりが t 以前の枠は「受付は終わり」。残りの枠で最もよい判定をとり、同じ判定なら早く終わる枠（時刻を決めない
    ときも同じ。11/22 まで時刻を決めないときは遅く終わる枠）。t が None なら時刻を決めない判定（hospitalVerdict と同じ）。
    枠ごとの判定は、終わった枠を先に、残りを元の順に並べる（calc.js と同じ）。
    """
    ws = [w for w in h["windows"][day] if dept is None or dept in w[2]]
    if not ws:
        return "受付なし", []
    closed = [w for w in ws if t is not None and hm(w[1]) <= t]
    open_ = [w for w in ws if not (t is not None and hm(w[1]) <= t)]
    pre = ["受付は終わり"] * len(closed)
    if not open_:
        return "受付は終わり", pre
    if r["walkable"]:
        return "歩いて行ける", pre + ["歩いて行ける"] * len(open_)
    if r["no_stop"]:
        return "停留所が遠い", pre + ["停留所が遠い"] * len(open_)
    per = [verdict5(asm, r, w[0], w[1]) for w in open_]
    best = None
    for w, v in zip(open_, per):
        key = (VERDICTS5.index(v), hm(w[1]))
        if best is None or key < best[0]:
            best = (key, v)
    return best[1], pre + per
