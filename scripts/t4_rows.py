"""T4：路線別の時刻表（PDF）の全行を、その日に走る GTFS の便と突き合わせる（否定の判定の確かめ）。

使い方: python3 scripts/t4_rows.py [日 YYYYMMDD]
入力:  data/work/<日>/connections.csv（その日に走る便）、data/raw/timetable/tosaden/*_weekday.pdf
出力:  data/work/<日>/t4_rows.md

「片道だけ」「滞在が短ければ」「行けない」は、ある時刻より後（前）の便が「無い」という主張。1 本の道のりを照らしても
無いことは示せない。そこで、時刻表の各行（＝便）に、同じ時刻の並びを持つ GTFS の便があるかを全部見る。
時刻表にあって GTFS に無い便が 1 本でもあれば、否定の判定が崩れうる。逆向き（GTFS にあって時刻表に無い）も数える。
行と便の対応：行の時刻がすべて便の時刻に含まれ、3 つ以上重なり、重なった時刻の 8 割以上で、便のその時刻の停留所名
（先頭 2 文字、NFKC。見出しは「野市／龍河洞通」のように 2 行に割れるため）がその PDF の文字に出てくる。名前を見ないと、停留所の多い長い便（梼原線など）が時刻の偶然の一致で
別の路線の行に当たる（11/19 の 1 回目で見つけた）。
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from t4_match import fm, nk, pdftext, route_rows  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BUS = ("Tosadentraffic_Regularbus", "Hokubutraffic_Localbus", "Tobutraffic_Localbus", "Koryotraffic_Localbus")


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    work = ROOT / "data/work" / ymd
    stops = json.loads((work / "stops.json").read_text())
    trips = defaultdict(set)
    names = defaultdict(lambda: defaultdict(set))   # 便 → 時刻 → 停留所名
    routes = {}
    with (work / "connections.csv").open() as f:
        for r in csv.DictReader(f):
            if r["trip"].startswith(BUS):
                d, a = int(r["dep"]) // 60, int(r["arr"]) // 60
                trips[r["trip"]] |= {d, a}
                names[r["trip"]][d].add(nk(stops[r["from"]]["name"]))
                names[r["trip"]][a].add(nk(stops[r["to"]]["name"]))
                routes[r["trip"]] = r["route"]
    # 28（高陵交通の須崎高岡線）は 11/21 から計算に入れていない（ingest.SKIP_FEEDS）。照らす相手からも外す
    rows = [r for r in route_rows() if r["pdf"] != "28_weekday.pdf"]
    text = {p.name: re.sub(r"\s", "", nk(pdftext(p))) for p in (ROOT / "data/raw/timetable/tosaden").glob("*_weekday.pdf")}

    def named(t, R, pdf):
        ok = sum(1 for x in R if any(n[:2] in text[pdf] for n in names[t][x]))
        return ok >= 0.8 * len(R)
    by_pdf = defaultdict(list)
    used = defaultdict(set)   # PDF → 対応した便
    for row in rows:
        R = set(row["times"])
        hit = [t for t, T in trips.items() if len(R & T) >= 3 and not (R - T) and named(t, R, row["pdf"])]
        row["trips"] = hit
        by_pdf[row["pdf"]].append(row)
        for t in hit:
            used[row["pdf"]].add(t)
    md = [f"# T4 時刻表の全行と GTFS（{ymd}）の便", "",
          "行＝時刻表の 1 便。「対応なし」は、時刻表にあって、その日の GTFS に同じ時刻の便が無い行。", ""]
    total = miss = 0
    for pdf in sorted(by_pdf, key=lambda x: int(x.split("_")[0])):
        rs = by_pdf[pdf]
        bad = [r for r in rs if not r["trips"]]
        total += len(rs)
        miss += len(bad)
        rts = sorted({routes[t] for t in used[pdf]})
        # その路線（PDF の行に対応した便の route）で、どの行にも対応しない GTFS の便
        extra = sorted((min(T), t) for t, T in trips.items() if routes[t] in rts and t not in used[pdf]
                       and not any(t in used[p] for p in used))
        md.append(f"## {pdf}：行 {len(rs)}・対応なし {len(bad)}・GTFS の路線 {rts}・どの行にも出ない同じ路線の便 {len(extra)}")
        for r in bad:
            md.append(f"  - 対応なし：{r['line'][:150]}")
        for m0, t in extra:
            md.append(f"  - GTFS だけ：{fm(m0)} {t}")
    md.insert(3, f"行 {total} 中 対応なし {miss}")
    # GTFS の側の分母：事業者ごとに、その日の便のうち、どの PDF の行にも対応しない便（PDF の無い路線を含む）
    all_used = set().union(*used.values()) if used else set()
    md += ["", "## GTFS の便の側（事業者ごと、その日の便のうち、どの行にも対応しない便）"]
    summary = []
    for feed in BUS:
        ts = [t for t in trips if t.startswith(feed)]
        un = [t for t in ts if t not in all_used]
        by_route = defaultdict(int)
        for t in un:
            by_route[routes[t]] += 1
        summary.append(f"{feed} 便 {len(ts)}・行に対応 {len(ts) - len(un)}")
        md.append(f"- {feed}：便 {len(ts)}・行に対応 {len(ts) - len(un)}・対応しない {len(un)}")
        for r_, n in sorted(by_route.items(), key=lambda x: -x[1]):
            md.append(f"  - {r_}：{n}")
    md.insert(4, "GTFS の便の側：" + "／".join(summary))

    # 路面電車：電停別の PDF（取得した電停だけ）の平日の発の時刻と、その日の GTFS の発の時刻を集合で比べる（方向はまとめる）
    from t4_match import tram_kana, naco_pairs
    from tram_pdf import read as read_tram
    kana = {v: k for k, v in tram_kana().items()}
    tmap = {Path(v).stem: k for k, v in json.loads((ROOT / "data/raw/timetable/tram/map.json").read_text()).items()}
    gdep = defaultdict(set)
    ndep = defaultdict(set)
    with (work / "connections.csv").open() as f:
        for r in csv.DictReader(f):
            if r["trip"].startswith("Tosadentraffic_Streetcar") and r["pickup"] == "1":
                # 電車の GTFS は 30 秒きざみ（例 5:52:30）。PDF は分なので、切り捨てと切り上げの両方を持つ
                gdep[stops[r["from"]]["name"]].add((int(r["dep"]) // 60, -(-int(r["dep"]) // 60)))
            if r["trip"].startswith("Nankokucity_Bus"):
                ndep[nk(stops[r["from"]]["name"])].add(int(r["dep"]) // 60)
                ndep[nk(stops[r["to"]]["name"])].add(int(r["arr"]) // 60)
    md += ["", "## 路面電車（電停別の PDF、平日の発。取得した電停だけ）"]
    tt_n = tt_pdf = tt_g = 0
    for pdf in sorted((ROOT / "data/raw/timetable/tram").glob("*.pdf")):
        name = kana.get(tmap.get(pdf.stem, ""), "")
        if not name:
            md.append(f"  - {pdf.name}：GTFS の電停名に結び付かない")
            continue
        P = set().union(*(set(p["times"]) for p in read_tram(str(pdf))))
        G = gdep[name]
        Gall = {m for pair in G for m in pair}
        only_p = sorted(P - Gall)
        only_g = sorted(a for a, b in G if a not in P and b not in P)
        tt_n += 1
        tt_pdf += len(only_p)
        tt_g += len(only_g)
        md.append(f"  - {name}（{pdf.name}）：PDF {len(P)}・GTFS {len(G)}・PDF だけ {[fm(x) for x in only_p][:12]}・GTFS だけ {[fm(x) for x in only_g][:12]}")
    md.insert(4, f"路面電車：電停 {tt_n}・PDF だけの発 {tt_pdf}・GTFS だけの発 {tt_g}")

    # NACO：PDF の（停留所, 時刻）の組が、その日の GTFS の NACO の便の（停留所, 着か発）にあるか
    P = {(n, t) for n, t, _, _ in naco_pairs()}
    miss_n = sorted((t, n) for n, t in P if t not in ndep.get(n, ()))
    md += ["", f"## NACO（PDF の組 {len(P)}・GTFS に無い組 {len(miss_n)}）"]
    md += [f"  - GTFS に無い：{n} {fm(t)}" for t, n in miss_n[:40]]
    md.insert(5, f"NACO：PDF の（停留所, 時刻）{len(P)} 組中 GTFS に無い {len(miss_n)}")
    (work / "t4_rows.md").write_text("\n".join(md) + "\n")
    print("\n".join(l for l in md if l.startswith(("行 ", "## "))))


if __name__ == "__main__":
    main()
