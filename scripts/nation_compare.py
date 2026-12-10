# -*- coding: utf-8 -*-
"""12/3（決め事の追記 13）：公開元を足す前（data/work/nation/20261209/before_1203/site_nation/index.json）と後（site/data/nation/index.json）を比べる。
使い方: python3 -I scripts/nation_compare.py
出す：状態ごとの市区町村の数、判定の出る病院（停留所の近い病院）を ok と part に分けた数、都道府県の数、フィードの本数、
      状態が変わった市区町村（前から判定のあった市区町村で数が動いたものは別に並べる）、近い病院が 1〜2 院だけで part になった市区町村。
"""
from __future__ import annotations
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
B = json.loads((ROOT / "data/work/nation/20261209/before_1203/site_nation/index.json").read_text(encoding="utf-8"))["cities"]
A = json.loads((ROOT / "site/data/nation/index.json").read_text(encoding="utf-8"))["cities"]
J = ("ok", "part")


def summary(c):
    st = Counter(v[2] for v in c.values())
    near = {s: sum(v[4] for v in c.values() if v[2] == s) for s in J}
    pref = len({v[0] for v in c.values() if v[2] in J and v[4] > 0})
    return st, near, pref


for name, c in (("前（11/25）", B), ("後（12/3）", A)):
    st, near, pref = summary(c)
    print(f"{name}：判定あり {st['ok'] + st['part']}（ok {st['ok']}・part {st['part']}）・近い病院 {near['ok'] + near['part']}（ok {near['ok']}・part {near['part']}）・都道府県 {pref}・"
          + "・".join(f"{k} {st[k]}" for k in ("few", "nostop", "nobus", "nohosp", "fail")))
moved, newj, small = [], [], []
for k, a in sorted(A.items()):
    b = B.get(k)
    if b is None:
        continue
    if b[2] in J and (a[2] != b[2] or a[4] != b[4]):
        moved.append(f"{a[0]}{a[1]} {b[2]}→{a[2]} 近い {b[4]}→{a[4]}/{a[5]}")
    elif b[2] not in J and a[2] in J:
        (small if a[2] == "part" and a[4] <= 2 else newj).append(f"{a[0]}{a[1]} {b[2]}→{a[2]} 近い {a[4]}/{a[5]}")
print(f"\n前から判定のあった市区町村で数が動いたもの {len(moved)}：")
print("\n".join(moved))
print(f"\n新しく判定が出るもの（近い病院 3 院以上か ok）{len(newj)}：")
print("\n".join(newj))
print(f"\n新しく part になったが近い病院が 1〜2 院だけのもの {len(small)}：")
print("\n".join(small))
