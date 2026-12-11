"""病院の情報（Google 以外の公表）を画面向けにまとめる（11/20）。site/data/hospital_info.json。

使い方: python3 scripts/hospital_info.py   （一瞬）
入力:  data/work/20261209/hospital_sources.json（11/20 に調べ役が公的な出どころから集めたもの。原本は data/raw/hospital_check/、
       出どころ・時点・利用条件は同じ JSON の sources）
出力:  site/data/hospital_info.json
  sources  画面の出典に書く出どころ（名前・運営・URL・時点）
  h        {ナビイ ID: {navii（医療情報ネットの病院のページ）, fee（紹介状なしの特別の料金）, tags（[区分, 出どころ]）,
            ambulance（救急車の受け入れ件数 2024 年度）, note（外来の特記事項）, caution（注意）}}
  ambulance_max  件数の帯の長さの基準（地図の病院の最大）
  exclude  地図から外した病院 {ナビイ ID: 理由}（scripts/excluded.py。画面の出典に理由を出す。h には入れない）
  exclude_city  外した病院の市区町村コード {ナビイ ID: 5 桁}（scripts/excluded.py。理由をその市の画面の出典にだけ出す）
区分は公表された事実だけ（指定・認定の有無）。出どころどうしで食い違うもの（data/work/.../hospital_sources.json の discrepancies）は、
新しい方を使う：地域医療支援病院・特定機能病院は四国厚生支局（2026-11-01）。
11/20 夜：転載に許可の要る出どころをやめた。紹介受診重点・災害拠点病院は高知県のページから医療情報ネットの
病院のページの区分へ、病院機能評価の認定は日本医療機能評価機構から医療情報ネットの病院のページ（病院の報告）へ替えた
（67 院で 67 中 67 が前の出どころと一致）。救急告示病院は医療情報ネットに無く、出どころが高知県の資料だけなので外した。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from excluded import EXCLUDE, EXCLUDE_CITY  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data/work/20261209/hospital_sources.json"
OUT = ROOT / "site/data/hospital_info.json"
USE = ["navii_page", "kouseikyoku_code", "mhlw_gan", "byosho_kino_R7"]


def yen(s):
    m = re.search(r"(\d[\d,]*)円", s or "")
    return int(m.group(1).replace(",", "")) if m and (s or "").startswith("有り") else None


def main() -> None:
    d = json.loads(SRC.read_text())
    out = {}
    for hid, v in d["hospitals"].items():
        if hid in EXCLUDE:
            continue
        tags = []
        rem = (v.get("kouseikyoku_code") or {}).get("remarks", [])
        if "特定機能" in rem:
            tags.append(["特定機能病院", "kouseikyoku_code"])
        if "地域支援" in rem:
            tags.append(["地域医療支援病院", "kouseikyoku_code"])
        nv = v.get("navii_page") or {}
        des = nv.get("designations") or []
        if "紹介受診重点病院" in des:
            tags.append(["紹介受診重点医療機関", "navii_page"])
        if v.get("mhlw_gan"):
            tags.append([v["mhlw_gan"], "mhlw_gan"])
        if "災害拠点病院" in des:
            tags.append(["災害拠点病院", "navii_page"])
        if nv.get("jcqhc_self_reported") == "有り":
            tags.append(["病院機能評価 認定（病院の報告）", "navii_page"])
        f1, f2 = yen(nv.get("fee_no_referral_first_visit")), yen(nv.get("fee_no_referral_revisit"))
        amb = (v.get("byosho_kino_R7") or {}).get("ambulance_FY2024")
        k = v.get("kouseikyoku_code") or {}
        out[hid] = {
            "navii": nv.get("url"), "navii_updated": nv.get("page_last_updated"),
            "fee": [f1, f2] if f1 or f2 else None, "tags": tags,
            "ambulance": amb if isinstance(amb, int) else None,
            "note": (nv.get("outpatient_note") or "").strip() or None,
            "caution": None if k.get("listed", True) else
            "四国厚生支局の保険医療機関の一覧（2026 年 11 月 1 日時点）に載っていません。閉院した可能性があります。行く前に確かめてください。",
        }
    src = {s["key"]: {"name": s["name"], "operator": s["operator"], "url": s["url"], "as_of": s["as_of"]}
           for s in d["sources"] if s["key"] in USE}
    amax = max((x["ambulance"] or 0) for x in out.values())
    OUT.write_text(json.dumps({"sources": src, "h": out, "ambulance_max": amax, "exclude": EXCLUDE, "exclude_city": EXCLUDE_CITY},
                              ensure_ascii=False, separators=(",", ":")))
    print(f"hospital_info.json：病院 {len(out)}・区分のある病院 {sum(1 for x in out.values() if x['tags'])}・"
          f"特別の料金 {sum(1 for x in out.values() if x['fee'])}・救急車の件数 {sum(1 for x in out.values() if x['ambulance'] is not None)}"
          f"（最大 {amax}）・外来の特記事項 {sum(1 for x in out.values() if x['note'])}・注意 {sum(1 for x in out.values() if x['caution'])}")


if __name__ == "__main__":
    main()
