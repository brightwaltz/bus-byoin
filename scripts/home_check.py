"""home_tables.py の表を確かめる。

使い方: python3 scripts/home_check.py [日 YYYYMMDD] [家の数 N]   （home_tables.py の後。既定 N＝150、約 2 分）
出力:  data/work/<日>/home_check.txt   結果
       data/work/<日>/home_samples.json  無作為の家と Python の答え（tests/js_check.mjs が calc.js と比べる）

1. T3 との一致：T3 の動き（まとまりの側の端は歩く、病院の側の端は歩かない）で標柱ごとに a・d を出し、まとまりの中の min／max が roundtrip.json と同じか
   （標柱ごとに分けて合わせる、という作り方そのものの確かめ）。
2. 合成の正しさ：高知市の中に無作為に家を置き、家を仮の停留所 HOME として徒歩の表に足して（500m 以内の標柱へ）、
   forward／latest を流す（病院の側の端だけ切る：a は Forward.direct、d は walk_to_board=False）。表の合成（home_compose.py）と a・d が同じか。家の標柱が病院の近くの
   停留所でもある組（歩きだけで着く組が混ざる）は比べない。
3. go が最も遅いこと：抜き取りで、家を go に出れば受付の終わりに間に合い、1 分後では間に合わないか（HOME から前向き）。
4. 数の比べ：高知市のまとまり 450 の位置（標柱の平均）を家として、水曜の判定を数え、T4 の数と並べる。
   地図の 5 段（「往復できる」を乗り換えなし／ありに分ける、11/20）でも数える。
5. 回帰の例：県警本部前（T4 の 15・18 で「片道だけ」）の判定が変わるか。
6. 無作為の家の 5 段の数（水曜。受付の枠ごと、と内科の病院ごと）。

乗り換えなしの a1・d1・go1（11/20）も 2・3 と同じやり方で確かめる（乗り換えの余裕に csa.NO_TRANSFER を渡す）。
"""
from __future__ import annotations

import json
import random
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from csa import INF, NO_TRANSFER, forward, latest  # noqa: E402
from home_compose import VERDICTS5, compose, dist_m, hm, verdict, verdict5, walk_sec  # noqa: E402
from roundtrip import END_OF_DAY, SLACK, load, walk_s, windows  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HOME = "HOME"


def inside(lon: float, lat: float, ring: list) -> bool:
    c = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def with_home(foot: dict, hs: list, base: dict) -> dict:
    f2 = {k: list(v) for k, v in foot.items()}
    f2[HOME] = []
    for _, i, w in hs:
        sid = base["_ids"][i]
        f2[HOME].append((sid, w))
        f2.setdefault(sid, []).append((HOME, w))
    return f2


def hospital_v5(asm: dict, h: dict, r: dict, day: str, dept) -> str:
    """病院の判定（site/calc.js の hospitalVerdict と同じ決め方。dept が None ならどの科でも）。"""
    ws = [w for w in h["windows"][day] if dept is None or dept in w[2]]
    if not ws:
        return "受付なし"
    if r["walkable"]:
        return "歩いて行ける"
    if r["no_stop"]:
        return "停留所が遠い"
    best = None
    for w in ws:
        v = verdict5(asm, r, w[0], w[1])
        key = (VERDICTS5.index(v), -hm(w[1]))
        if best is None or key < best[0]:
            best = (key, v, w)
    return best[1]


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    n_homes = int(sys.argv[2]) if len(sys.argv) > 2 else 150
    work = ROOT / "data/work" / ymd
    conns, desc, foot, stops, hosp = load(work)
    base = json.loads((ROOT / "site/data/base.json").read_text())
    asm = base["assumptions"]
    base["_ids"] = base["stop_ids"]
    hb = {h["id"]: h for h in base["hospitals"]}
    near = {h["id"]: {x["stop"]: walk_s(x["m"]) for x in h["near_stops"]} for h in hosp}
    lines = []

    # 1. T3 との一致
    rt = json.loads((work / "roundtrip.json").read_text())
    groups = json.loads((work / "groups.json").read_text())
    a_s, d_s = {}, {}
    for s in stops:
        fw = forward(conns, {s: 0}, foot, SLACK)
        lt = latest(desc, {s: END_OF_DAY}, foot, SLACK, walk_to_board=False)
        a_s[s], d_s[s] = {}, {}
        for h in hosp:
            nb = near[h["id"]]
            a_s[s][h["id"]] = min((fw.direct.get(x, INF) + w for x, w in nb.items()), default=INF)
            d_s[s][h["id"]] = max((lt[x] - w for x, w in nb.items() if x in lt), default=-INF)
    bad = cells = 0
    for h in rt["hospitals"]:
        for g, v in groups.items():
            cells += 1
            a = min(a_s[s][h["id"]] for s in v["stops"])
            d = max(d_s[s][h["id"]] for s in v["stops"])
            if (a if a < INF else None) != h["first_arrive"].get(g) or (d if d > -INF else None) != h["last_leave"].get(g):
                bad += 1
    lines.append(f"1. T3 との一致（T3 の動き、まとまりの中の min／max と roundtrip.json の a・d）：{cells} 組中 食い違い {bad}")

    # 2・3. 無作為の家
    ring = json.loads((ROOT / "site/data/kochi_city.json").read_text())
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    rnd = random.Random(20261119)
    homes = []
    while len(homes) < n_homes:
        lon, lat = rnd.uniform(min(xs), max(xs)), rnd.uniform(min(ys), max(ys))
        if inside(lon, lat, ring):
            c = compose(base, lat, lon)
            if c["stops"]:
                homes.append((lat, lon, c))
    cmp_cells = bad_a = bad_d = bad_a1 = bad_d1 = skipped = 0
    go_checks = go_bad = go1_checks = go1_bad = 0
    examples = []
    samples = []
    for lat, lon, c in homes:
        f2 = with_home(foot, c["stops"], base)
        home_ids = {base["_ids"][i] for _, i, _ in c["stops"]}
        runs = {sfx: (forward(conns, {HOME: 0}, f2, slack),
                      latest(desc, {HOME: END_OF_DAY}, f2, slack, walk_to_board=False))
                for sfx, slack in (("", SLACK), ("1", NO_TRANSFER))}
        for h, r in zip(base["hospitals"], c["hospitals"]):
            nb = near[h["id"]]
            if not nb or home_ids & set(nb):
                skipped += 1
                continue
            cmp_cells += 1
            for sfx, (fw, lt) in runs.items():
                a = min((fw.direct[x] + w for x, w in nb.items() if x in fw.direct), default=INF)
                d = max((lt[x] - w for x, w in nb.items() if x in lt), default=-INF)
                a, d = (a if a < INF else None), (d if d > -INF else None)
                if a != r["a" + sfx]:
                    bad_a += sfx == ""
                    bad_a1 += sfx == "1"
                    examples.append(f"   a{sfx} {h['name']} 家({lat:.5f},{lon:.5f}) HOME={a} 合成={r['a' + sfx]}")
                if d != r["d" + sfx]:
                    bad_d += sfx == ""
                    bad_d1 += sfx == "1"
                    examples.append(f"   d{sfx} {h['name']} 家({lat:.5f},{lon:.5f}) HOME={d} 合成={r['d' + sfx]}")
            # 3. go が最も遅いこと（家ごとに病院 3 件ほど、各 1 枠）
            ends = [e for e, v in r["go"].items() if v is not None]
            if not ends or rnd.random() > 3 / len(base["hospitals"]):
                continue
            for end in rnd.sample(ends, 1):
                def reach(t, slack):
                    f = forward(conns, {HOME: t}, f2, slack)
                    return min((f.direct[x] + w for x, w in nb.items() if x in f.direct
                                and f.dparent.get(x, ("",))[:2] != ("foot", HOME)), default=INF) <= hm(end)
                g = r["go"][end]
                go_checks += 1
                if not reach(g, SLACK) or reach(g + 60, SLACK):
                    go_bad += 1
                    examples.append(f"   go {h['name']} 〜{end} 家({lat:.5f},{lon:.5f}) go={g} 間に合う={reach(g, SLACK)} 1分後={reach(g + 60, SLACK)}")
                g1 = r["go1"][end]   # 乗り換えなし：go1 に出れば 1 本で間に合い、1 分後は 1 本では間に合わない。go1 が無ければ 0 時に出ても 1 本では着かない
                go1_checks += 1
                ok1 = (reach(g1, NO_TRANSFER) and not reach(g1 + 60, NO_TRANSFER)) if g1 is not None else not reach(0, NO_TRANSFER)
                if not ok1:
                    go1_bad += 1
                    examples.append(f"   go1 {h['name']} 〜{end} 家({lat:.5f},{lon:.5f}) go1={g1}")
        samples.append({"lat": lat, "lon": lon, "stops": c["stops"],
                        "hospitals": [{"a": r["a"], "d": r["d"], "go": r["go"], "walkable": r["walkable"],
                                       "a1": r["a1"], "d1": r["d1"], "go1": r["go1"],
                                       "verdicts": {day: [verdict(asm, r, w[0], w[1]) for w in h["windows"][day]]
                                                    for day in base["weekdays"]},
                                       "verdicts5": {day: [verdict5(asm, r, w[0], w[1]) for w in h["windows"][day]]
                                                     for day in base["weekdays"]}}
                                      for h, r in zip(base["hospitals"], c["hospitals"])]})
    lines.append(f"2. 合成の正しさ（無作為の家 {len(homes)}・HOME を足した forward／latest と比べる）："
                 f"{cmp_cells} 組中 a の食い違い {bad_a}・d の食い違い {bad_d}（家の標柱が病院の近くの停留所でもある {skipped} 組は比べない）")
    lines.append(f"   乗り換えなし（NO_TRANSFER で同じ比べ）：{cmp_cells} 組中 a1 の食い違い {bad_a1}・d1 の食い違い {bad_d1}")
    lines.append(f"3. go が最も遅いこと（抜き取り）：{go_checks} 枠中 食い違い {go_bad}・乗り換えなしの go1：{go1_checks} 枠中 食い違い {go1_bad}")
    lines += examples[:20]
    (work / "home_samples.json").write_text(json.dumps(samples, ensure_ascii=False))

    # 4. 数の比べ（高知市のまとまり 450 の位置を家として、水曜）
    city = json.loads((work / "stop_city.json").read_text())["groups"]
    kgroups = [g for g in groups if city.get(g) == "39201"]
    cnt, cnt5, hosp5, both1, no_home = Counter(), Counter(), Counter(), Counter(), 0
    for g in kgroups:
        v = groups[g]
        c = compose(base, v["lat"], v["lon"])
        if not c["stops"]:
            no_home += 1
            continue
        for h, r in zip(base["hospitals"], c["hospitals"]):
            for w in h["windows"]["水"]:
                if r["no_stop"]:
                    cnt["病院の近くに停留所なし"] += 1
                elif r["walkable"]:
                    cnt["歩いて行ける"] += 1
                else:
                    cnt[verdict(asm, r, w[0], w[1])] += 1
                    cnt5[verdict5(asm, r, w[0], w[1])] += 1
            hv = hospital_v5(asm, h, r, "水", "内科")
            hosp5[hv] += 1
            if hv in ("乗り換えなしで往復", "乗り換えれば往復"):
                # 前の数え方に近いもの：滞在の長さは見ずに、行きと帰りに乗り換えなしの便があるか（最もよい枠の受付の終わりで）
                ws = [w for w in h["windows"]["水"] if "内科" in w[2]
                      and verdict5(asm, r, w[0], w[1]) == hv]
                end = max(ws, key=lambda w: hm(w[1]))[1]
                go_direct = r["a1"] is not None and r["a1"] <= hm(end)
                both1[("行き" if go_direct else "") + ("帰り" if r["d1"] is not None else "")] += 1
    main4 = ["往復できる", "滞在が短ければ", "片道だけ", "行けない"]
    lines.append(f"4. 高知市のまとまり {len(kgroups)} の位置を家にした数（水曜、まとまり×病院の枠）："
                 + "・".join(f"{k} {cnt[k]}" for k in main4)
                 + f"（計 {sum(cnt[k] for k in main4)}。別に 歩いて行ける {cnt['歩いて行ける']}・病院の近くに停留所なし {cnt['病院の近くに停留所なし']}・"
                 f"500m 以内に標柱が無いまとまり {no_home}）")
    lines.append("   T4（家＝まとまりの標柱、300m の乗り換えあり、病院の側の端は歩かない、67 院、11/22）："
                 "往復できる 66,789・滞在が短ければ 763・片道だけ 175・行けない 159（計 67,886）")
    lines.append("   5 段（同じ枠）：" + "・".join(f"{k} {cnt5[k]}" for k in VERDICTS5) + f"（計 {sum(cnt5.values())}）")
    lines.append(f"   5 段（水曜・内科、まとまり×病院、最もよい枠）：" + "・".join(f"{k} {hosp5[k]}" for k in VERDICTS5)
                 + "・" + "・".join(f"{k} {hosp5[k]}" for k in ("歩いて行ける", "停留所が遠い", "受付なし")))
    lines.append("   （上の◎のうち、滞在の長さを見ずに乗り換えなしの便があるか：行きも帰りも "
                 f"{both1['行き帰り']}・行きだけ {both1['行き']}・帰りだけ {both1['帰り']}・どちらも無い {both1['']}）")

    # 5. 回帰の例：県警本部前
    g = next(k for k in kgroups if groups[k]["name"] == "県警本部前")
    v = groups[g]
    c = compose(base, v["lat"], v["lon"])
    old = {h["id"]: h for h in rt["hospitals"]}
    for h, r in zip(base["hospitals"], c["hospitals"]):
        if h["name"] not in ("長浜病院", "北村病院"):
            continue
        for w in h["windows"]["水"]:
            o = old[h["id"]]
            oa, od = o["first_arrive"].get(g), o["last_leave"].get(g)
            ov = verdict(asm, {"a": oa, "d": od}, w[0], w[1])
            lines.append(f"5. 県警本部前 → {h['name']} 受付 {w[0]}〜{w[1]}：T3 {ov}（d {fmt(od)}）→ 家の位置 {verdict(asm, r, w[0], w[1])}"
                         f"（d {fmt(r['d'])}、500m 以内の標柱 {len(c['stops'])}）")
    # 6. 無作為の家の 5 段の数（水曜）
    win5, hos5 = Counter(), Counter()
    for lat, lon, c in homes:
        for h, r in zip(base["hospitals"], c["hospitals"]):
            for w in h["windows"]["水"]:
                win5["停留所が遠い" if r["no_stop"] else "歩いて行ける" if r["walkable"] else verdict5(asm, r, w[0], w[1])] += 1
            hos5[hospital_v5(asm, h, r, "水", "内科")] += 1
    rest = ("歩いて行ける", "停留所が遠い")
    lines.append(f"6. 無作為の家 {len(homes)} の 5 段（水曜）：受付の枠ごと " + "・".join(f"{k} {win5[k]}" for k in VERDICTS5)
                 + "（別に " + "・".join(f"{k} {win5[k]}" for k in rest) + "）")
    lines.append("   内科の病院ごと " + "・".join(f"{k} {hos5[k]}" for k in VERDICTS5)
                 + "（別に " + "・".join(f"{k} {hos5[k]}" for k in rest + ("受付なし",)) + "）")
    (work / "home_check.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


def fmt(s):
    return "—" if s is None else f"{s // 3600:02d}:{s % 3600 // 60:02d}"


if __name__ == "__main__":
    main()
