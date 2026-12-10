"""地図の線の形（site/data/shapes.json、11/22）。乗る区間を、乗る所と降りる所の直線でなく、時刻表データの経路の形（shapes.txt）で描くため。

tt_export.py が呼ぶ（単独では流さない）。5 フィードとも shapes.txt があり、trips.txt に shape_id がある。
stop_times・shapes に shape_dist_traveled は無い（11/22 に確かめた）ので、停留所を形の上に自分で載せる。

出力 site/data/shapes.json
  shapes  [[緯度×1e5, 経度×1e5, 差, 差, ...], ...]  間引いた形（Douglas–Peucker 6m、小数 5 桁に丸め）。2 点目からは前の点との差
  pats    [[形の番号, [標柱, ...], [形の上の位置 m, ...]], ...]  便の停まる並び（tt.json の標柱の番号）ごと。
          位置は間引いた形の始まりからの道のり（m、整数）。形から 150m より遠い停留所は -1（その停留所の区間は直線で描く）
  tt      tt.json の trips の並びで、便ごとの pats の番号（形の無い便は -1）
  base    base.json の trips の並びで同じ（h/<ID>.json の道のりの便）
停留所の位置は、並びの順に形の上で後戻りしないものを選ぶ（形が同じ所を 2 度通るとき、行きと帰りを取り違えないため）。
形の各区間への近さの谷（150m 以内）を候補にし、後戻りしない選び方のうち近さの合計が最も小さいものを取る。
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

from ingest import feed_dirs, rows

R = 6371000
SIMPLIFY_M = 6      # 間引きの許し（m）
NEAR_M = 150        # 停留所が形からこれより遠ければ、その停留所の区間は直線（画面の site/shape.js も同じ）
SKIP_COST = 200     # 後戻りしない候補が無い停留所を飛ばすときの重さ（NEAR_M より大きい）
BACK = 8


def xy(lat: float, lon: float, lat0: float) -> tuple[float, float]:
    r = math.pi / 180
    return lon * r * math.cos(lat0 * r) * R, lat * r * R


def seg_len(a, b) -> float:
    """site/calc.js の distM と同じ式。"""
    r = math.pi / 180
    x = (b[1] - a[1]) * r * math.cos((a[0] + b[0]) / 2 * r)
    return R * math.hypot(x, (b[0] - a[0]) * r)


def simplify(pts: list, tol: float) -> list:
    if len(pts) < 3:
        return pts
    lat0 = sum(p[0] for p in pts) / len(pts)
    P = [xy(p[0], p[1], lat0) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = P[i], P[j]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        far, k = -1.0, -1
        for m in range(i + 1, j):
            px, py = P[m]
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
            d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > far:
                far, k = d, m
        if far > tol:
            keep[k] = True
            stack += [(i, k), (k, j)]
    return [p for p, k in zip(pts, keep) if k]


def candidates(shape: list, cum: list, lat: float, lon: float) -> list[tuple[float, float]]:
    """停留所の形の上の位置の候補 [(位置 m, 近さ m)]。区間ごとの近さの谷で、NEAR_M 以内のもの。"""
    lat0 = shape[0][0]
    sx, sy = xy(lat, lon, lat0)
    P = [xy(p[0], p[1], lat0) for p in shape]
    ds = []
    for i in range(len(P) - 1):
        (ax, ay), (bx, by) = P[i], P[i + 1]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((sx - ax) * dx + (sy - ay) * dy) / L2))
        ds.append((math.hypot(sx - ax - t * dx, sy - ay - t * dy), cum[i] + t * (cum[i + 1] - cum[i])))
    out = []
    for i, (d, pos) in enumerate(ds):
        if d > NEAR_M:
            continue
        if (i > 0 and ds[i - 1][0] < d) or (i + 1 < len(ds) and ds[i + 1][0] < d):
            continue
        if out and abs(out[-1][0] - pos) < 1:
            continue
        out.append((pos, d))
    return out


def place(cands: list[list[tuple[float, float]]]) -> list[int]:
    """並びの順に後戻りしない位置を選ぶ（近さの合計が最も小さい。候補の無い・選べない停留所は -1）。"""
    n = len(cands)
    best = {}   # (k, j) → (重さ, 前の (k, j))。前は BACK 個前の停留所まで見る（それより多く飛ばす選び方は重い）
    for k in range(n):
        for j, (pos, d) in enumerate(cands[k]):
            cost, prev = SKIP_COST * k + d, None
            for k2 in range(max(0, k - BACK), k):
                for j2, (pos2, _) in enumerate(cands[k2]):
                    if pos2 <= pos:
                        c = best[(k2, j2)][0] + SKIP_COST * (k - k2 - 1) + d
                        if c < cost:
                            cost, prev = c, (k2, j2)
            best[(k, j)] = (cost, prev)
    out = [-1] * n
    if not best:
        return out
    end = min(best, key=lambda kj: best[kj][0] + SKIP_COST * (n - 1 - kj[0]))
    if best[end][0] + SKIP_COST * (n - 1 - end[0]) >= SKIP_COST * n:
        return out
    while end is not None:
        k, j = end
        out[k] = round(cands[k][j][0])
        end = best[end][1]
    return out


def export(site: Path, conns, stops: dict, idx: dict, trip_ids: list[str], base_trip_ids: list[str]) -> str:
    """shapes.json を書き、数の控えを 1 行で返す。conns・stops は roundtrip.load のもの、idx は標柱 ID → tt.json の番号。"""
    trip_shape, raw = {}, {}
    for feed in feed_dirs():
        tag = feed.name[5:] if feed.name.startswith("GTFS-") else feed.name
        for t in rows(feed / "trips.txt"):
            if t.get("shape_id"):
                trip_shape[f"{tag}:{t['trip_id']}"] = f"{tag}:{t['shape_id']}"
        pts = defaultdict(list)
        for r in rows(feed / "shapes.txt"):
            pts[f"{tag}:{r['shape_id']}"].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"])))
        for k, v in pts.items():
            raw[k] = [(la, lo) for _, la, lo in sorted(v)]
    by_trip = defaultdict(list)
    for c in conns:
        by_trip[c.trip].append(c)
    trip_pat, pat_key = {}, {}
    for t, cs in by_trip.items():
        sh = trip_shape.get(t)
        if sh not in raw:
            continue
        cs.sort(key=lambda c: c.seq)
        key = (sh, tuple([cs[0].frm] + [c.to for c in cs]))
        trip_pat[t] = pat_key.setdefault(key, len(pat_key))
    shape_ids = sorted({k[0] for k in pat_key})
    sidx = {s: i for i, s in enumerate(shape_ids)}
    shapes, enc = [], []
    for s in shape_ids:
        pts = [(round(la, 5), round(lo, 5)) for la, lo in simplify(raw[s], SIMPLIFY_M)]
        shapes.append(pts)
        flat = [round(pts[0][0] * 1e5), round(pts[0][1] * 1e5)]
        for a, b in zip(pts, pts[1:]):
            flat += [round(b[0] * 1e5) - round(a[0] * 1e5), round(b[1] * 1e5) - round(a[1] * 1e5)]
        enc.append(flat)
    cums = []
    for pts in shapes:
        cum = [0.0]
        for a, b in zip(pts, pts[1:]):
            cum.append(cum[-1] + seg_len(a, b))
        cums.append(cum)
    cache = {}
    pats, far = [], 0
    for (sh, seq), _ in sorted(pat_key.items(), key=lambda kv: kv[1]):
        i = sidx[sh]
        cands = []
        for s in seq:
            if (i, s) not in cache:
                cache[(i, s)] = candidates(shapes[i], cums[i], stops[s]["lat"], stops[s]["lon"])
            cands.append(cache[(i, s)])
        pos = place(cands)
        far += sum(1 for p in pos if p < 0)
        pats.append([i, [idx[s] for s in seq], pos])
    out = {"shapes": enc, "pats": pats, "tt": [trip_pat.get(t, -1) for t in trip_ids],
           "base": [trip_pat.get(t, -1) for t in base_trip_ids]}
    (site / "shapes.json").write_text(json.dumps(out, separators=(",", ":")))
    n_pts = sum(len(p) for p in shapes)
    n_raw = sum(len(raw[s]) for s in shape_ids)
    return (f"shapes.json：形 {len(shapes)}（点 {n_raw} → 間引いて {n_pts}）・停まる並び {len(pats)}・"
            f"形の無い便 tt {sum(1 for t in trip_ids if t not in trip_pat)}/{len(trip_ids)}・"
            f"base {sum(1 for t in base_trip_ids if t not in trip_pat)}/{len(base_trip_ids)}・"
            f"形から {NEAR_M}m より遠い（または後戻りする）停留所 {far}/{sum(len(p[1]) for p in pats)}・"
            f"{(site / 'shapes.json').stat().st_size / 1024:.0f}KB")
