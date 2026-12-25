"""正規表現の後読み（?<= と ?<!）は、iOS 16.3 以前の Safari では構文エラーになり、画面の全部が動かない。site の JS に無いことを見る"""
import pathlib
import re
import unittest

SITE = pathlib.Path(__file__).resolve().parents[1] / "site"


class OldSafari(unittest.TestCase):
    def test_no_lookbehind(self):
        files = sorted(SITE.glob("*.js"))
        self.assertGreater(len(files), 5)
        self.assertEqual([p.name for p in files if re.search(r"\(\?<[=!]", p.read_text(encoding="utf-8"))], [])
