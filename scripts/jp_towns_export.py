"""全国の町名（町・大字と丁目）の候補を出すための索引を作る（11/23）。

スマホで「原町田4丁目」と入れると「高知市の中では見つかりませんでした」になった。バスの判定は高知市だけのままだが、
住所は全国の町名まで候補を出し、「高知市の外」と分かるようにする。

入力: data/raw/abr/all/（デジタル庁 アドレス・ベース・レジストリ。download_log.tsv に URL・日時・sha256）
  mt_town_all.csv.zip（町字 全国）・mt_city_all.csv.zip・mt_city_pos_all.csv.zip・mt_town_pos_pref01〜47.csv.zip
出力: site/data/jp/
  cities.json  [[lg_code, 都道府県, 郡, 市区町村, 区, lat, lon], …]
  names.json   {"13": "町名:市区町村.丁目,市区町村.丁目|町名:…", …}  都道府県ごとの町名（大字・町）。市区町村は cities.json の
               行の番号、丁目は「6」（1〜6 丁目）・「0」（丁目なし）・「1/2/4」（とびとび）。候補はこの 1 本だけで出す
               （11/23 夕：都道府県ごとのファイルを読む形だと「栄町1丁目」で 43 本・数 MB を読んだ）
町字の種類は 1（大字・町）と 2（丁目）だけ。3（小字）・4・5 は入れない。高知市（392014）は入れない（今の手元の住所データで番地まで引く）。
"""
import csv
import io
import json
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/abr/all"
OUT = ROOT / "site/data/jp"
KOCHI = "392014"


def read(zname):
    z = zipfile.ZipFile(RAW / zname)
    return csv.DictReader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8"))


def nk(s):
    return unicodedata.normalize("NFKC", s or "").replace("ヶ", "ケ")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    cpos = {r["lg_code"]: (round(float(r["rep_lat"]), 5), round(float(r["rep_lon"]), 5)) for r in read("mt_city_pos_all.csv.zip") if r["rep_lat"]}
    cities = []
    for r in read("mt_city_all.csv.zip"):
        if r["ablt_date"]:
            continue
        lat, lon = cpos.get(r["lg_code"], (None, None))
        cities.append([r["lg_code"], r["pref"], r["county"], r["city"], r["ward"], lat, lon])
    cix = {c[0]: k for k, c in enumerate(cities)}
    chomes = defaultdict(set)   # (都道府県, 町名, 市区町村の番号) → 丁目の数の集まり（丁目なしは 0）
    for r in read("mt_town_all.csv.zip"):
        if r["machiaza_type"] not in ("1", "2") or r["ablt_date"] or r["lg_code"] == KOCHI:
            continue
        chomes[(r["lg_code"][:2], nk(r["oaza_cho"]), cix[r["lg_code"]])].add(int(r["chome_number"] or 0))
    by_pref = defaultdict(lambda: defaultdict(list))
    for (pref, oaza, ci), cs in chomes.items():
        if not oaza:
            continue
        ch = sorted(c for c in cs if c > 0)
        code = "0" if not ch else str(ch[-1]) if ch == list(range(1, ch[-1] + 1)) else "/".join(map(str, ch))
        by_pref[pref][oaza].append(f"{ci}.{code}")
    names = {pref: "|".join(f"{o}:{','.join(sorted(v, key=lambda x: int(x.split('.')[0])))}" for o, v in sorted(d.items())) for pref, d in sorted(by_pref.items())}
    for old in (OUT / "p").glob("*.json"):   # 前の形（都道府県ごとのファイル）は消す
        old.unlink()
    if (OUT / "p").exists():
        (OUT / "p").rmdir()
    (OUT / "names.json").write_text(json.dumps(names, ensure_ascii=False, separators=(",", ":")))
    (OUT / "cities.json").write_text(json.dumps(cities, ensure_ascii=False, separators=(",", ":")))
    size = sum(p.stat().st_size for p in OUT.rglob("*.json"))
    n_pairs = sum(len(v) for d in by_pref.values() for v in d.values())
    print(f"市区町村 {len(cities)}・町名と市区町村の組 {n_pairs}・町名 {sum(len(d) for d in by_pref.values())}（都道府県 {len(by_pref)}）・計 {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
