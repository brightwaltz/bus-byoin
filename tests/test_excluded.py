"""地図から外す病院（scripts/excluded.py）の検査（12/10、名前を出す 10 市の閉院の照合の後）。

- 外す病院には、どの市の画面の出典に理由を出すかを決める市区町村コード（5 桁、政令市は区をまとめた市のコード）がある（EXCLUDE_CITY）。
- そのコードは、医療情報ネット（ナビイ）の CSV の都道府県コード・市区町村コードと合う。
- 画面が読む hospital_info.json に、理由（exclude）と市（exclude_city）の両方が出ている。
- 外した病院は、その市の画面が読む束（高知 site/data/base.json・熊本 site/data/kumamoto/base.json・全国の束）に残っていない。
"""
import csv
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from excluded import EXCLUDE  # noqa: E402

NAVII = ROOT / "data/raw/navii/01-1_hospital_facility_info_20260601.csv"


def city5(pref: str, muni: str) -> str:
    """ナビイの都道府県コード・市区町村コード → 画面の市区町村コード（政令市の区は市にまとめる。東京 23 区はそのまま）"""
    c = pref.zfill(2) + muni.zfill(3)
    if pref != "13" and muni.startswith("1") and muni != "100" and len(muni) == 3:
        return c[:2] + "100"
    return c


def screen_hospital_ids(code: str) -> set:
    if code == "39201":
        return {h["id"] for h in json.loads((ROOT / "site/data/base.json").read_text(encoding="utf-8"))["hospitals"]}
    if code == "43100":
        return {h["id"] for h in json.loads((ROOT / "site/data/kumamoto/base.json").read_text(encoding="utf-8"))["hospitals"]}
    idx = json.loads((ROOT / "site/data/nation/index.json").read_text(encoding="utf-8"))
    pack = idx["cities"][code][7]
    return {h["id"] for h in json.loads((ROOT / "site/data/nation" / pack).read_text(encoding="utf-8"))[code]["base"]["hospitals"]}


class TestExcluded(unittest.TestCase):
    def test_every_excluded_has_city(self):
        import excluded
        self.assertTrue(hasattr(excluded, "EXCLUDE_CITY"), "EXCLUDE_CITY が無い")
        self.assertEqual(set(excluded.EXCLUDE_CITY), set(EXCLUDE))
        for hid, c in excluded.EXCLUDE_CITY.items():
            self.assertRegex(c, r"^\d{5}$", hid)

    @unittest.skipUnless(NAVII.exists(), "ナビイの CSV が手元に無い")
    def test_city_matches_navii(self):
        import excluded
        with NAVII.open(encoding="utf-8-sig") as f:
            rows = {r["ID"]: r for r in csv.DictReader(f) if r["ID"] in EXCLUDE}
        self.assertEqual(set(rows), set(EXCLUDE), "外す病院がナビイの CSV に無い")
        for hid, r in rows.items():
            self.assertEqual(excluded.EXCLUDE_CITY[hid], city5(r["都道府県コード"], r["市区町村コード"]), hid)

    def test_hospital_info_has_reason_and_city(self):
        import excluded
        info = json.loads((ROOT / "site/data/hospital_info.json").read_text(encoding="utf-8"))
        self.assertEqual(info["exclude"], EXCLUDE)
        self.assertEqual(info.get("exclude_city"), excluded.EXCLUDE_CITY)

    def test_not_in_screen_bundle(self):
        import excluded
        for hid, c in excluded.EXCLUDE_CITY.items():
            self.assertNotIn(hid, screen_hospital_ids(c), f"{hid} が {c} の束に残っている")


if __name__ == "__main__":
    unittest.main()
