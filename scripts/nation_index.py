# -*- coding: utf-8 -*-
"""全国 N1（11/23 夜）：画面が読む全国の一覧 site/data/nation/index.json と、市区町村の束をまとめたファイルを作る。

使い方: python3 -I scripts/nation_index.py   （nation_build_all.py の後）
出力:
  site/data/nation/index.json
    {"day", "line", "as_of", "count": {…}, "files": {ファイル名: バイト},
     "cities": {"<5 桁>": [都道府県, 市区町村, 状態, 鍵か null, 停留所の近い病院, 病院, そろい（0〜1 か null）, ファイル名か null,
                           コミュニティバスだけの停留所 [数, 近くに時刻表データの停留所があるもの] か null,
                           [そろいの分母, 分子], 電話・合図の印を含むフィードの数か null]},
     "alias": {"<区の 5 桁>": "<市の 5 桁>"}}
    状態：ok（判定あり・そろう層。そろい 80% 以上で突き合わせが通った）・part（判定あり・一部の層。そろい 80% 未満か分母 0 で、突き合わせが通った。
          11/24 の決め事の追記 7）・fail（作ったが突き合わせが通らず、出さない）・
          few（停留所の近い病院が無く、主な事業者の時刻表データもそろわない）・nostop（そろうが、停留所の近い病院が無い）・
          nobus（国土数値情報に路線バスの停留所が無く、停留所の近い病院も無い）・nohosp（受付時間のある病院が無い）
    高知市（39201）は鍵 kochi、熊本市（43100）は鍵 kumamoto（今の画面。m39201・m43100 は検査のためだけに作った）。
  site/data/nation/<ファイル>.json  {"<5 桁>": {"base", "tt", "city", "credits", "towns"}}
    市区町村 1 つの束（base.json・tt.json・city.json・credits.json・towns.json）を 1 つにまとめる。
    まとめた大きさが CAP バイト以上の市区町村は 1 市区町村で 1 つ（c<5 桁>.json）。それ未満は都道府県ごとに番号の順で詰め、
    1 ファイルが CAP を超えない所で分ける（p<県>-<n>.json）。非公開ページは 1 版 511 ファイルまでなので、ファイルの数を減らすため
    （決め事の追記 3 の「載せ方」。11/24 に 405 を超えて、県ごと 1 つ＋40 万バイト以上は別、の分け方では 511 に届くため変えた）。
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nation_count import city_map  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DAY = "20261209"
NAT = ROOT / "data/work/nation" / DAY
OUT = ROOT / "site/data/nation"
LINE = 0.8
CAP = 4_000_000
FIXED = {"39201": "kochi", "43100": "kumamoto"}


def main() -> None:
    cnt = json.loads((NAT / "count.json").read_text(encoding="utf-8"))
    res = json.loads((NAT / "build_results.json").read_text(encoding="utf-8"))
    cmap = city_map()
    alias = {c: m for c, (_, _, m) in cmap.items() if c != m}
    by = {c["city"]: c for c in cnt["cities"]}
    # コミュニティバスだけの停留所のそろい（nation_community.py。物差しの外の分を画面の注意に添える。無ければ null）
    scan = {f"{r['org']}__{r['feed']}": r for r in json.loads((NAT / "feeds_scan.json").read_text(encoding="utf-8"))}
    cp = NAT / "community_check.json"
    comm = json.loads(cp.read_text(encoding="utf-8")) if cp.exists() else {}
    OUT.mkdir(parents=True, exist_ok=True)
    for p in OUT.glob("*.json"):
        p.unlink()
    packs = defaultdict(dict)
    sized = []   # (5 桁, 大きさ, 束)。ファイル名は全部見てから決める
    cities = {}
    for code, (pref, name, merged) in sorted(cmap.items()):
        if code != merged:
            continue
        c = by.get(code, {"hosp": 0, "near": 0, "p11": 0, "ratio": None})
        r = res.get(code)
        key, file = None, None
        if code in FIXED:   # 今の画面（高知は表の道で T4 の照合済み、熊本は試し B で突き合わせ済み）。m の束の成否には依らない
            status, key = "ok", FIXED[code]
        elif r is not None:
            status = ("ok" if c["ratio"] is not None and c["ratio"] >= LINE else "part") if r.get("ok") else "fail"
            if status in ("ok", "part"):
                key = f"m{code}"
                d = ROOT / "site/data" / key
                b = {n: json.loads((d / f"{n}.json").read_text(encoding="utf-8")) for n in ("base", "tt", "city", "credits", "towns")}
                size = len(json.dumps(b, ensure_ascii=False, separators=(",", ":")).encode())
                sized.append((code, size, b))
        elif not c["hosp"]:
            status = "nohosp"
        elif not c["p11"]:
            status = "nobus"
        elif c["ratio"] is not None and c["ratio"] < LINE:
            status = "few"
        else:
            status = "nostop"
        # [9] そろいの分母と分子（国土数値情報の民間・公営の路線バスの停留所、近くに時刻表データの停留所があるもの）。分母が小さい市区町村がある
        # （164 のうち 17 は 10 か所未満）ので、画面で割合に添える。[10] 電話・合図（pickup_type／drop_off_type が 2・3）の印を含むフィードの数
        cfg = ROOT / "data/work" / f"m{code}" / "config.json"
        n23 = None
        if status in ("ok", "part") and key and key.startswith("m") and cfg.exists():
            n23 = sum(1 for f in json.loads(cfg.read_text(encoding="utf-8"))["feeds"] if scan.get(f, {}).get("rows_23"))
        cities[code] = [pref, name, status, key, c["near"], c["hosp"], c["ratio"], file, comm.get(code),
                        [c.get("p11", 0), c.get("p11_matched", 0)], n23]
    # ファイル名：CAP 以上は c<5 桁>、それ未満は県ごとに番号の順で CAP まで詰める
    fname = {}
    cur = defaultdict(lambda: [1, 0])   # 県 → [番号, 今の大きさ]
    for code, size, b in sorted(sized):
        if size >= CAP:
            f = f"c{code}.json"
        else:
            k = cur[code[:2]]
            if k[1] and k[1] + size > CAP:
                k[0], k[1] = k[0] + 1, 0
            k[1] += size
            f = f"p{code[:2]}-{k[0]}.json"
        packs[f][code] = b
        fname[code] = f
    for code, f in fname.items():
        cities[code][7] = f
    files = {}
    for f, v in sorted(packs.items()):
        p = OUT / f
        p.write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        files[f] = p.stat().st_size
    count = defaultdict(int)
    for v in cities.values():
        count[v[2]] += 1
    index = {"day": DAY, "line": LINE, "as_of": dt.date.today().isoformat(), "count": dict(count), "files": files,
             "cities": cities, "alias": alias}
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    ok = [v for v in cities.values() if v[2] == "ok"]
    part = [v for v in cities.values() if v[2] == "part"]
    print(f"市区町村 {len(cities)}：" + "・".join(f"{k} {v}" for k, v in sorted(count.items())) +
          f"／判定ありの病院（停留所の近い）そろう層 {sum(v[4] for v in ok)}・一部の層 {sum(v[4] for v in part)}／まとめたファイル {len(files)}（{sum(files.values()):,} バイト、"
          f"最大 {max(files.values()) if files else 0:,}）・index.json {(OUT / 'index.json').stat().st_size:,} バイト")


if __name__ == "__main__":
    main()
