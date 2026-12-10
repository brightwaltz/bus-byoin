"""試し B（11/23）：高知市のほかの市（今は熊本市）の住所の候補を、町名・丁目まで（町字の代表点）で出すための一覧を作る。
高知市は番地まで引ける（scripts/addr_export.py → site/data/addr/）が、ほかの市は番地の点を入れず、町名・丁目の代表点に地図を寄せて
「ここを家にする」を出す（高知市の町名までの候補と同じふるまい。画面は site/addr_town.js）。

使い方: python3 -I scripts/city_towns.py kumamoto
入力:  data/raw/abr/all/mt_town_all.csv.zip（町字 全国）・CITIES[市]["abr_towns"]（町字の代表点、県ごと）・download_log.tsv（更新日）
       市の区のコードは scripts/city_bundle.py の CITIES と同じもの
出力:  site/data/<市>/towns.json だけ（高知のファイルは書かない）
  {"city": 市の名前, "pref": 県の名前, "source": {…更新日…}, "towns": [[区, 町名（大字・町）, 丁目の数（無ければ 0）, かな（大字・町のひらがな）, 緯度, 経度], …]}
町字の種類は 1（大字・町）と 2（丁目）だけ（jp_towns_export.py と同じ）。廃止された町字（ablt_date あり）と、代表点の無い町字は入れない。
"""
from __future__ import annotations

import csv
import io
import json
import sys
import unicodedata
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from city_bundle import CITIES  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw/abr/all"


def read(path: Path):
    z = zipfile.ZipFile(path)
    return csv.DictReader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8-sig"))


def hira(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "")
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


def main() -> None:
    key = sys.argv[1] if len(sys.argv) > 1 else "kumamoto"
    # 全国の束（nation_bundle.py）は data/work/<鍵>/config.json の設定を読む（熊本は今までどおり CITIES）
    C = CITIES.get(key) or json.loads((ROOT / "data/work" / key / "config.json").read_text())
    codes = set(C["codes"])
    pos_path = ROOT / C["abr_towns"]
    pos = {(r["lg_code"], r["machiaza_id"]): (round(float(r["rep_lat"]), 6), round(float(r["rep_lon"]), 6))
           for r in read(pos_path) if r["lg_code"][:5] in codes and r["rep_lat"] and r["rep_lon"]}
    towns, pref, no_pos, n = [], None, 0, 0
    for r in read(RAW / "mt_town_all.csv.zip"):
        if r["lg_code"][:5] not in codes or r["machiaza_type"] not in ("1", "2") or r["ablt_date"]:
            continue
        n += 1
        p = pos.get((r["lg_code"], r["machiaza_id"]))
        if not p or not r["oaza_cho"]:
            no_pos += 1
            continue
        pref = r["pref"]
        towns.append([r["ward"], unicodedata.normalize("NFKC", r["oaza_cho"]), int(r["chome_number"] or 0),
                      hira(r["oaza_cho_kana"]), p[0], p[1]])
    towns.sort(key=lambda t: (t[0], t[3], t[1], t[2]))
    log = {}
    with (RAW / "download_log.tsv").open(encoding="utf-8") as f:
        for row in csv.reader(f, delimiter="\t"):
            if len(row) >= 5:
                log[row[0]] = {"last_modified": row[3], "sha256": row[4]}
    src = {
        "name": "デジタル庁「アドレス・ベース・レジストリ」",
        "license": "CC BY 4.0／公共データ利用規約 第1.0版",
        "files": {name: log.get(name, {}) for name in ("mt_town_all.csv.zip", pos_path.name)},
    }
    out = {"city": C["name"], "pref": pref, "source": src, "towns": towns}
    dst = ROOT / "site/data" / key / "towns.json"
    dst.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"{C['name']}：町字（大字・町と丁目、廃止を除く）{n}・代表点なしで外した {no_pos}・書いた {len(towns)}"
          f"（区 {len({t[0] for t in towns})}）→ {dst.relative_to(ROOT)} {dst.stat().st_size:,} バイト")


if __name__ == "__main__":
    main()
