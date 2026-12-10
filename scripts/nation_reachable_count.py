"""本応募の文と資料の数を「便の時刻が実際に出る病院」で数える（12/4、決め事 追記 14）。

画面・index.json・判定は変えない。読むだけ。

病院：ok・part の束の base.json で、その市区町村の病院（束には隣の市の病院を持つものがある）のうち、受付の枠が 1 つ以上・束の停留所まで 500m 以内（nearest_m）・
      家の側の標柱のどれかから行き（a）か帰り（d）の値が出るもの。
参考：同じ標柱で a と d の両方が出る病院（本応募には使わない）。

使い方: python3 -I scripts/nation_reachable_count.py [--list]
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DAY = "20261209"
NEAR_M = 500


def rows(bundle: str):
    """(病院, a の並び, d の並び) を返す。高知は base.json に a・d があり、ほかは truth.json。"""
    if bundle == "kochi":
        base = json.loads((ROOT / "site/data/base.json").read_text(encoding="utf-8"))
        for h in base["hospitals"]:
            yield h, h.get("a") or [], h.get("d") or []
        return
    base = json.loads((ROOT / "site/data" / bundle / "base.json").read_text(encoding="utf-8"))
    truth = json.loads((ROOT / "data/work" / bundle / DAY / "truth.json").read_text(encoding="utf-8"))
    t = {h["id"]: h for h in truth["hospitals"]}
    for h in base["hospitals"]:
        th = t.get(h["id"], {})
        yield h, th.get("a") or [], th.get("d") or []


def main() -> None:
    idx = json.loads((ROOT / "site/data/nation/index.json").read_text(encoding="utf-8"))
    tot = Counter()
    pref_old, pref_new, pref_both = set(), set(), set()
    city_new, city_both, hosp_new = Counter(), Counter(), Counter()
    dropped = []
    for code, v in sorted(idx["cities"].items()):
        pref, name, status, bundle, near = v[0], v[1], v[2], v[3], v[4]
        if status not in ("ok", "part"):
            continue
        tot["city_old"] += 1
        tot["near_old"] += near
        pref_old.add(pref)
        n = u = b = other = 0
        for h, a, d in rows(bundle):
            if h.get("city") != name:  # 高知の束は南国市の病院も持つ
                other += 1
                continue
            if h.get("nearest_m") is None or int(h["nearest_m"]) > NEAR_M:
                continue
            if not any(h["windows"].get(k) for k in h["windows"]):
                continue
            n += 1
            if any(x is not None for x in list(a) + list(d)):
                u += 1
            if any(x is not None and y is not None for x, y in zip(a, d)):
                b += 1
        tot["near_base"] += n
        tot["value"] += u
        tot["both"] += b
        hosp_new[status] += u
        if u:
            city_new[status] += 1
            pref_new.add(pref)
        else:
            dropped.append(f"{pref}{name}（{status}・index の近い病院 {near}・束で 500m 以内 {n}）")
        if b:
            city_both[status] += 1
            pref_both.add(pref)
        if "--list" in sys.argv and (n != near or u != n):
            print(f"  {code} {pref}{name} {status}: index {near} → 束 500m {n} → 値あり {u}（両方 {b}）")
    print(f"市区町村（ok・part）：前 {tot['city_old']} → 値の出る病院あり {sum(city_new.values())}"
          f"（ok {city_new['ok']}・part {city_new['part']}）／参考 両方 {sum(city_both.values())}")
    print(f"都道府県：前 {len(pref_old)} → {len(pref_new)}／参考 両方 {len(pref_both)}")
    print(f"病院：前（index の near）{tot['near_old']} → 束の停留所 500m 以内 {tot['near_base']}"
          f" → 値が出る {tot['value']}（ok {hosp_new['ok']}・part {hosp_new['part']}）／参考 同じ標柱で行きと帰り {tot['both']}")
    print("外れる市区町村：" + ("・".join(dropped) if dropped else "なし"))
    if pref_old - pref_new:
        print("外れる都道府県：" + "・".join(sorted(pref_old - pref_new)))


if __name__ == "__main__":
    main()
