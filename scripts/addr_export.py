"""家の住所をブラウザの中だけで位置に変えるための表（site/data/addr/）。デジタル庁のアドレス・ベース・レジストリ（ABR）から作る（11/20）。

使い方: python3 scripts/addr_export.py   （数十秒）
入力:  data/raw/abr/unz/（高知市 392014 の市単位の CSV。取得は 11/20、出どころ・利用条件は data/raw/abr/_meta/）
出力:  site/data/addr/towns.json   町字の一覧（最初の検索で読む）
         [[町字 ID, 名前, かな（ひらがな）, 緯度, 経度, 大字・町, 丁目の数（無ければ 0）, 小字, 住居表示か（1/0）,
           番地の点のファイルがあるか（1/0）], ...]
       site/data/addr/t/<町字 ID>.json   町字ごとの番地の点（その町字を引いたときだけ読む）
         {"r": {街区: {住居番号: [緯度, 経度]}},   住居表示の住居（住居番号に枝があれば「番号-枝」）
          "b": {街区: [緯度, 経度]},              住居表示の街区
          "p": {"地番1-地番2-地番3": [緯度, 経度]}}  地番（点のあるものだけ。地番1 に甲乙丙が付くもの＝介良はそのまま）
座標は ABR のまま（住居・地番は JGD2011、街区・町字は JGD2000。高知では差は 1m 未満とみて区別しない）。小数 6 桁に丸める。
"""
from __future__ import annotations

import csv
import json
import shutil
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data/raw/abr/unz"
OUT = ROOT / "site/data/addr"


def rows(name: str) -> list[dict]:
    with (SRC / f"{name}_city392014.csv").open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def hira(s: str) -> str:
    s = unicodedata.normalize("NFKC", s)
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


def pt(r: dict) -> list[float]:
    return [round(float(r["rep_lat"]), 6), round(float(r["rep_lon"]), 6)]


# 町字マスターと点・住居表示のファイルで字と ID が違う町字（11/20 に見つけた）：マスターの「高埇」（0323000）の街区・住居・
# 代表点は、マスターに無い ID 0166000「高埆」で入っている。マスターの側にまとめる
ALIAS = {"0166000": "0323000"}


def main() -> None:
    town_rows = rows("mt_town")
    towns: dict[str, dict] = {}
    for r in town_rows:
        t = towns.setdefault(r["machiaza_id"], {
            "name": r["oaza_cho"] + unicodedata.normalize("NFKC", r["chome"]) + r["koaza"],
            "kana": hira(r["oaza_cho_kana"] + r["chome_kana"] + r["koaza_kana"]),
            "oaza": r["oaza_cho"], "chome": int(r["chome_number"] or 0), "koaza": r["koaza"], "rsdt": 0, "pos": None})
        t["rsdt"] |= r["rsdt_addr_flg"] == "1"
    for r in rows("mt_town_pos"):
        tid = ALIAS.get(r["machiaza_id"], r["machiaza_id"])
        if tid in towns and towns[tid]["pos"] is None:
            towns[tid]["pos"] = pt(r)

    data: dict[str, dict] = defaultdict(lambda: {"r": defaultdict(dict), "b": {}, "p": {}})
    A = lambda x: ALIAS.get(x, x)  # noqa: E731
    blk_num = {(r["machiaza_id"], r["blk_id"]): r["blk_num"] for r in rows("mt_rsdtdsp_blk")}
    for r in rows("mt_rsdtdsp_blk_pos"):
        b = blk_num.get((r["machiaza_id"], r["blk_id"]))
        if b is not None and b not in data[A(r["machiaza_id"])]["b"]:
            data[A(r["machiaza_id"])]["b"][b] = pt(r)
    rsdt = {(r["machiaza_id"], r["blk_id"], r["rsdt_id"], r["rsdt2_id"]): r for r in rows("mt_rsdtdsp_rsdt")}
    n_rsdt = 0
    for r in rows("mt_rsdtdsp_rsdt_pos"):
        m = rsdt.get((r["machiaza_id"], r["blk_id"], r["rsdt_id"], r["rsdt2_id"]))
        if m is None:
            continue
        key = m["rsdt_num"] + (f"-{m['rsdt_num2']}" if m["rsdt_num2"] else "")
        d = data[A(r["machiaza_id"])]["r"][m["blk_num"]]
        if key not in d:
            d[key] = pt(r)
            n_rsdt += 1
    parcel = {(r["machiaza_id"], r["prc_id"]): "-".join(x for x in (r["prc_num1"], r["prc_num2"], r["prc_num3"]) if x)
              for r in rows("mt_parcel")}
    n_prc = 0
    for r in rows("mt_parcel_pos"):
        key = parcel.get((r["machiaza_id"], r["prc_id"]))
        if key is not None and key not in data[A(r["machiaza_id"])]["p"]:
            data[A(r["machiaza_id"])]["p"][key] = pt(r)
            n_prc += 1

    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "t").mkdir(parents=True)
    out_towns = []
    for tid, t in sorted(towns.items()):
        lat, lon = t["pos"] or [None, None]
        out_towns.append([tid, t["name"], t["kana"], lat, lon, t["oaza"], t["chome"], t["koaza"], int(t["rsdt"]), int(tid in data)])
        if tid in data:
            d = data[tid]
            (OUT / "t" / f"{tid}.json").write_text(json.dumps({"r": d["r"], "b": d["b"], "p": d["p"]}, ensure_ascii=False, separators=(",", ":")))
    (OUT / "towns.json").write_text(json.dumps(out_towns, ensure_ascii=False, separators=(",", ":")))
    size = sum(f.stat().st_size for f in OUT.rglob("*.json"))
    print(f"addr：町字 {len(out_towns)}（点あり {sum(1 for t in out_towns if t[3] is not None)}、住居表示 {sum(t[8] for t in out_towns)}）・"
          f"町字ごとのファイル {len(list((OUT / 't').iterdir()))}・住居の点 {n_rsdt}・地番の点 {n_prc}・計 {size / 1e6:.1f}MB")


if __name__ == "__main__":
    main()
