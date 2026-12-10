# -*- coding: utf-8 -*-
"""公共交通データ HUB（PTD-HS）由来のデータを公開用の束に入れない（12/8）。

HUB の時刻表は契約（利用規約 第 31 条 1 項(3)(4)：第三者に利用させない）で使うデータで、
開いたライセンスが登録されていない。今の作りは時刻表をブラウザに送るので、公開版にも
非公開の確認用ページにも入れない。覚えておくのでなく、ここで落とす。
"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))


class NoPtdhsInPublic(unittest.TestCase):
    def test_nation_src_does_not_read_ptdhs(self):
        import nation_src
        for d in nation_src.RAWS + nation_src.LISTINGS:
            self.assertNotIn("ptdhs", str(d))

    def test_site_data_has_no_ptdhs_feed(self):
        site = ROOT / "site/data"
        if not site.exists():
            self.skipTest("site/data が無い")
        bad = []
        for p in site.rglob("credits.json"):
            s = p.read_text(encoding="utf-8")
            if "ptdhs__" in s or "ptdhs-" in s or "ptd-hs.jp" in s or "公共交通データHUB" in s:
                bad.append(str(p.relative_to(ROOT)))
        self.assertEqual(bad, [])


if __name__ == "__main__":
    unittest.main()
