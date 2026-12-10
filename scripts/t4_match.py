"""T4：t4_cases.json の各区間（便に乗る 1 回）を、事業者の公開の時刻表（PDF）と突き合わせる。

使い方: python3 scripts/t4_match.py [日 YYYYMMDD]
入力:  data/work/<日>/t4_cases.json、data/raw/unz-kochi/（便の全停留所の時刻）、
       data/raw/timetable/tosaden/N_weekday.pdf（とさでんの路線別。県交北部 25・26、東部交通 27、高陵 28 を含む）
       data/raw/timetable/naco/*.pdf（南国市 NACO バス）、data/raw/timetable/tram/<電停>.pdf（とさでんの電停別）
出力:  data/work/<日>/t4_match.md・t4_match.json

照らし方（自動の下ごしらえ。最後は人が読む）
  路線別（行が便）：便の全停留所の時刻の集合 T と、PDF の各行の時刻の並び R を比べ、R∩T が最も多い行を選ぶ。
                   R の時刻がすべて T にあれば「一致」。R に T に無い時刻があれば「要確認」。
                   乗る・降りる停留所が時刻表に載っていれば、その時刻が R にあるかも見る。
  NACO（列が便）：「停留所名 時刻」の組を PDF から拾い、乗る停留所の組と降りる停留所の組が同じ列（横の位置が近い）にあるか。
  路面電車（電停別）：頁ごとに方向を割り当て（その電停の GTFS の発を次の電停ごとに分け、頁の時刻と最も重なる方向）、
                   乗る電停のその方向の頁に発の時刻があるか、降りる電停で便が次に向かう方向の頁に、そこを出る時刻があるか。
                   降りる電停が終点なら、1 つ手前の電停を出る時刻で照らす。秒（GTFS は 30 秒きざみ）は切り捨て・切り上げのどちらでもよい。
時刻表に無い・合わないものは、そのまま「要確認」で残す（直さない）。
"""
from __future__ import annotations

import csv
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tram_pdf import read as read_tram  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TT = ROOT / "data/raw/timetable"
BUS_FEEDS = {"Tosadentraffic_Regularbus", "Hokubutraffic_Localbus", "Tobutraffic_Localbus", "Koryotraffic_Localbus"}
TIME = re.compile(r"(\d{1,2}):(\d{2})")


def nk(s: str) -> str:
    return unicodedata.normalize("NFKC", s).replace(" ", "").replace("ヶ", "ケ").replace("ｹ", "ケ")


def mins(t: str) -> int:
    h, m = t.split(":")[:2]
    return int(h) * 60 + int(m)


def fm(m: int) -> str:
    return f"{m // 60}:{m % 60:02d}"


def pdftext(p: Path) -> str:
    return subprocess.run(["pdftotext", "-layout", str(p), "-"], capture_output=True, text=True).stdout


def route_rows() -> list[dict]:
    """路線別の PDF を行（＝便）に分ける。行番号で始まらない、時刻だけの行は前の行の続き（26 の折り返し）。"""
    rows = []
    for p in sorted((TT / "tosaden").glob("*_weekday.pdf"), key=lambda x: int(x.name.split("_")[0])):
        cur = None
        for line in pdftext(p).splitlines():
            ts = [int(h) * 60 + int(m) for h, m in TIME.findall(line)]
            # 時刻で始まらない、時刻を含む行が便の行（行番号つき「1 G4→Y4 …」も、系統だけ「T1→N2→C1 …」（3 のパークタウン線）も）
            if ts and not re.match(r"^\s*\d{1,2}:\d{2}", line):
                cur = {"pdf": p.name, "line": line.strip(), "times": ts}
                rows.append(cur)
            elif ts and cur is not None and not re.search(r"[^\d:\s※→]", line.replace("（", "").replace("）", "")):
                cur["times"] += ts
                cur["line"] += " ／ " + line.strip()
            elif not ts:
                cur = None if line.strip() == "" else cur
    return rows


def naco_pairs() -> list[tuple[str, int, int, str]]:
    """NACO の PDF から（停留所名, 時刻, 横の位置, ファイル）の組。"""
    out = []
    for p in sorted((TT / "naco").glob("*.pdf")):
        for line in pdftext(p).splitlines():
            line = line.replace("：", ":")   # 前浜～ＪＡ高知病院線（fid 95301）は全角のコロンで書いてある（11/22。文字数は同じなので横の位置は変わらない）
            for m in re.finditer(r"(\S+?)(?:（[発着]）)?\s+(\d{1,2}:\d{2})", line):
                out.append((nk(m.group(1)), mins(m.group(2)), m.start(), p.name))
    return out


def trip_times(trips: set[str]) -> dict[str, list[tuple[str, int, int]]]:
    """便（フィード名つき）→ [(停留所名, 着, 発), ...]（分）"""
    out = {t: [] for t in trips}
    by_feed = {}
    for t in trips:
        f, tid = t.split(":", 1)
        by_feed.setdefault(f, set()).add(tid)
    for f, tids in by_feed.items():
        d = ROOT / "data/raw/unz-kochi" / f"GTFS-{f}"
        with (d / "stops.txt").open(encoding="utf-8-sig") as fh:
            names = {r["stop_id"]: r["stop_name"] for r in csv.DictReader(fh)}
        rows = []
        with (d / "stop_times.txt").open(encoding="utf-8-sig") as fh:
            for r in csv.DictReader(fh):
                if r["trip_id"] in tids:
                    rows.append(r)
        rows.sort(key=lambda r: (r["trip_id"], int(r["stop_sequence"])))
        for r in rows:
            out[f"{f}:{r['trip_id']}"].append((names[r["stop_id"]], mins(r["arrival_time"] or r["departure_time"]),
                                               mins(r["departure_time"] or r["arrival_time"])))
    return out


def tram_kana() -> dict[str, str]:
    d = ROOT / "data/raw/unz-kochi/GTFS-Tosadentraffic_Streetcar"
    out = {}
    with (d / "translations.txt").open(encoding="utf-8-sig") as fh:
        for r in csv.DictReader(fh):
            if r["table_name"] == "stops" and r["field_name"] == "stop_name" and r["language"] == "ja-Hrkt":
                out[r["field_value"]] = r["translation"]
    return out


def main() -> None:
    ymd = sys.argv[1] if len(sys.argv) > 1 else "20261209"
    work = ROOT / "data/work" / ymd
    cases = json.loads((work / "t4_cases.json").read_text())["cases"]
    legs = []
    for c in cases:
        for k in ("a", "go", "d"):
            if isinstance(c.get(k), dict):
                for i, l in enumerate(c[k]["legs"]):
                    if l["kind"] == "乗る":
                        legs.append((c["n"], k, i, l))
    tt = trip_times({l["trip"] for _, _, _, l in legs})
    rows = route_rows()
    pairs = naco_pairs()
    kana = tram_kana()
    tmap = json.loads((TT / "tram/map.json").read_text())
    tram_cache, missing = {}, set()

    def tram_times(name):
        k = kana.get(name)
        if not k or k not in tmap:
            return None, f"電停の PDF が見つからない（{name}／{k}）"
        f = TT / "tram" / Path(tmap[k]).name
        if not f.exists():
            missing.add(tmap[k])
            return None, f"未取得 {f.name}"
        if f not in tram_cache:
            tram_cache[f] = read_tram(str(f))
        return tram_cache[f], f.name

    stops_by_id = {k: v["name"] for k, v in json.loads((work / "stops.json").read_text()).items()}
    tram_conns = {}
    tram_dir = {}   # 電停名 → 次の電停名 → {(切り捨て, 切り上げ)}
    with (work / "connections.csv").open() as fh:
        for r in csv.DictReader(fh):
            if r["trip"].startswith("Tosadentraffic_Streetcar"):
                c = (int(r["dep"]), int(r["arr"]), r["from"], r["to"])
                tram_conns.setdefault(r["trip"], []).append(c)
                if r["pickup"] == "1":
                    tram_dir.setdefault(stops_by_id[r["from"]], {}).setdefault(stops_by_id[r["to"]], set()).add(
                        (c[0] // 60, -(-c[0] // 60)))
    page_dir = {}

    def tram_check(stop, sec, toward):
        """stop を sec 秒に出て toward へ向かう便が、その方向の頁にあるか。"""
        pages, f = tram_times(stop)
        if not pages:
            return False, f
        if stop not in page_dir:
            dirs = tram_dir.get(stop, {})
            page_dir[stop] = {}
            for pg in pages:
                sc = {d: sum(1 for t in pg["times"] if any(t in pair for pair in v)) for d, v in dirs.items()}
                page_dir[stop][pg["page"]] = max(sc, key=sc.get) if sc and max(sc.values()) > 0 else None
        mine = [pg for pg in pages if page_dir[stop][pg["page"]] == toward]
        fl, ce = sec // 60, -(-sec // 60)
        hit = [pg["page"] for pg in mine if fl in pg["times"] or ce in pg["times"]]
        s_ = f"{fm(fl)}" + (f"（{sec % 60} 秒）" if sec % 60 else "")
        return bool(hit), f"{f} {toward} 方向の頁 {[pg['page'] for pg in mine]} に {s_} " + ("あり" if hit else "なし")

    out, md = [], ["# T4 照合：区間ごとの突き合わせ（自動の下ごしらえ）", ""]
    for n, k, i, l in legs:
        dep, arr = mins(l["dep"]), mins(l["arr"])
        rec = {"n": n, "journey": k, "i": i, "feed": l["feed"], "route": l["route"], "from": l["from"], "dep": l["dep"],
               "to": l["to"], "arr": l["arr"], "trip": l["trip"]}
        if l["feed"] in BUS_FEEDS:
            T = {t for _, a, d in tt[l["trip"]] for t in (a, d)}
            # 別の便の偶然の一致を拾わないよう、便に無い時刻を重く数える
            best = max(rows, key=lambda r: (len(set(r["times"]) & T) - 3 * len(set(r["times"]) - T), len(r["times"])))
            hit, extra = set(best["times"]) & T, sorted(set(best["times"]) - T)
            ok = len(hit) >= 3 and not extra
            rec.update(result="一致" if ok else "要確認", pdf=best["pdf"], row=best["line"][:160],
                       matched=len(hit), extra=[fm(x) for x in extra],
                       board_listed=dep in best["times"], alight_listed=arr in best["times"])
        elif l["feed"] == "Nankokucity_Bus":
            fb = [p for p in pairs if p[0] == nk(l["from"]) and p[1] == dep]
            fa = [p for p in pairs if p[0] == nk(l["to"]) and p[1] == arr]
            same = [(b, a) for b in fb for a in fa if b[3] == a[3] and abs(b[2] - a[2]) <= 6]
            rec.update(result="一致" if same else "要確認", pdf=same[0][0][3] if same else None,
                       board_found=len(fb), alight_found=len(fa))
        elif l["feed"] == "Tosadentraffic_Streetcar":
            # 方向を見る：頁ごとに、その電停の GTFS の発（次の電停ごと）と最も重なる方向を割り当て、区間はその方向の頁でだけ照らす。
            # 電車の GTFS は 30 秒きざみなので、秒を切り捨てた分と切り上げた分のどちらかが頁にあれば同じとみなす。
            cs = tram_conns[l["trip"]]
            b = next(c for c in cs if c[2] == l["from_id"] and c[0] // 60 == dep)
            a = next(c for c in cs if c[3] == l["to_id"] and c[1] // 60 == arr)
            nxt = next((c for c in cs if c[2] == l["to_id"] and c[0] >= a[1]), None)
            prv = a   # 降りる電停の 1 つ手前の電停を出る区間
            ok_b, why_b = tram_check(l["from"], b[0], stops_by_id[b[3]])
            if nxt is not None:
                ok_a, why_a = tram_check(l["to"], nxt[0], stops_by_id[nxt[3]])
                if not ok_a:
                    ok_p, why_p = tram_check(stops_by_id[prv[2]], prv[0], l["to"])
                    if ok_p:
                        ok_a, why_a = True, f"{why_a} → 1 つ手前で照らした：{why_p}"
            else:
                # 降りる電停が便の終点（そこを出る時刻は時刻表に無い）
                ok_a, why_a = tram_check(stops_by_id[prv[2]], prv[0], l["to"])
                why_a = f"終点のため 1 つ手前で照らした：{why_a}"
            rec.update(result="一致" if ok_b and ok_a else "要確認", board=why_b, alight=why_a)
        else:
            rec.update(result="時刻表なし")
        out.append(rec)
    from collections import Counter
    cnt = Counter(r["result"] for r in out)
    md.append(f"区間 {len(out)}：" + "・".join(f"{k} {v}" for k, v in cnt.most_common()))
    md.append("")
    for r in out:
        md.append(f"- [{r['result']}] {r['n']}-{r['journey']}-{r['i']} [{r['feed']}] {r['route']}：{r['from']} {r['dep']} → {r['to']} {r['arr']}")
        if "row" in r:
            md.append(f"  - {r['pdf']}：{r['row']}（重なる時刻 {r['matched']}・便に無い時刻 {r['extra']}・"
                      f"乗る停留所が載る {r['board_listed']}・降りる停留所が載る {r['alight_listed']}）")
        if "board_found" in r:
            md.append(f"  - {r['pdf']}：乗る組 {r['board_found']}・降りる組 {r['alight_found']}")
        if "board" in r and r["feed"] == "Tosadentraffic_Streetcar":
            md.append(f"  - 乗る：{r['board']}")
            md.append(f"  - 降りる：{r['alight']}")
    (work / "t4_match.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    (work / "t4_match.md").write_text("\n".join(md) + "\n")
    print(md[2])
    if missing:
        print("未取得の電停 PDF:", " ".join(sorted(missing)))


if __name__ == "__main__":
    main()
