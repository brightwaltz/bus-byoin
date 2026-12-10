"""「市」の欄に名前を出す試しの市（11/24 夜、決め事の追記 10）が、選び方のとおりか。

選び方：全国の一覧（site/data/nation/index.json）で状態が ok（そろい 80% 以上）の市区町村のうち、政令指定都市と
都道府県庁所在地（東京都は新宿区）。高知市（表の画面）は先頭で別。並びは市区町村コードの順（北から）。
束を作り直して状態が変わったら、この検査が落ちる（index.html の並びを直す）。
11/25（追記 11）：中核市（総務省「中核市一覧」令和5年4月1日現在 62 市、https://www.soumu.go.jp/main_content/000885088.pdf）のうち ok のものを、
「市区町村」の一覧（app.js の showCityPick が index.json から作る）の先頭の「主な市」に出す。ラジオに名前のある市は除く。
"""
import json
import re
import unittest
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent / "site"

SEIREI = {("北海道", "札幌市"), ("宮城県", "仙台市"), ("埼玉県", "さいたま市"), ("千葉県", "千葉市"), ("神奈川県", "横浜市"),
          ("神奈川県", "川崎市"), ("神奈川県", "相模原市"), ("新潟県", "新潟市"), ("静岡県", "静岡市"), ("静岡県", "浜松市"),
          ("愛知県", "名古屋市"), ("京都府", "京都市"), ("大阪府", "大阪市"), ("大阪府", "堺市"), ("兵庫県", "神戸市"),
          ("岡山県", "岡山市"), ("広島県", "広島市"), ("福岡県", "北九州市"), ("福岡県", "福岡市"), ("熊本県", "熊本市")}
CAPITAL = {"北海道": "札幌市", "青森県": "青森市", "岩手県": "盛岡市", "宮城県": "仙台市", "秋田県": "秋田市", "山形県": "山形市",
           "福島県": "福島市", "茨城県": "水戸市", "栃木県": "宇都宮市", "群馬県": "前橋市", "埼玉県": "さいたま市", "千葉県": "千葉市",
           "東京都": "新宿区", "神奈川県": "横浜市", "新潟県": "新潟市", "富山県": "富山市", "石川県": "金沢市", "福井県": "福井市",
           "山梨県": "甲府市", "長野県": "長野市", "岐阜県": "岐阜市", "静岡県": "静岡市", "愛知県": "名古屋市", "三重県": "津市",
           "滋賀県": "大津市", "京都府": "京都市", "大阪府": "大阪市", "兵庫県": "神戸市", "奈良県": "奈良市", "和歌山県": "和歌山市",
           "鳥取県": "鳥取市", "島根県": "松江市", "岡山県": "岡山市", "広島県": "広島市", "山口県": "山口市", "徳島県": "徳島市",
           "香川県": "高松市", "愛媛県": "松山市", "高知県": "高知市", "福岡県": "福岡市", "佐賀県": "佐賀市", "長崎県": "長崎市",
           "熊本県": "熊本市", "大分県": "大分市", "宮崎県": "宮崎市", "鹿児島県": "鹿児島市", "沖縄県": "那覇市"}


# 中核市（令和5年4月1日現在、総務省の一覧 PDF の都道府県名・都市名）。app.js の CHUKAKU（コード）とは別に持ち、名前で照らす
CHUKAKU = [("栃木県", "宇都宮市"), ("石川県", "金沢市"), ("岐阜県", "岐阜市"), ("兵庫県", "姫路市"), ("鹿児島県", "鹿児島市"), ("秋田県", "秋田市"),
           ("福島県", "郡山市"), ("和歌山県", "和歌山市"), ("長崎県", "長崎市"), ("大分県", "大分市"), ("愛知県", "豊田市"), ("広島県", "福山市"),
           ("高知県", "高知市"), ("宮崎県", "宮崎市"), ("福島県", "いわき市"), ("長野県", "長野市"), ("愛知県", "豊橋市"), ("香川県", "高松市"),
           ("北海道", "旭川市"), ("愛媛県", "松山市"), ("神奈川県", "横須賀市"), ("奈良県", "奈良市"), ("岡山県", "倉敷市"), ("埼玉県", "川越市"),
           ("千葉県", "船橋市"), ("愛知県", "岡崎市"), ("大阪府", "高槻市"), ("大阪府", "東大阪市"), ("富山県", "富山市"), ("北海道", "函館市"),
           ("山口県", "下関市"), ("青森県", "青森市"), ("岩手県", "盛岡市"), ("千葉県", "柏市"), ("兵庫県", "西宮市"), ("福岡県", "久留米市"),
           ("群馬県", "前橋市"), ("滋賀県", "大津市"), ("兵庫県", "尼崎市"), ("群馬県", "高崎市"), ("大阪府", "豊中市"), ("沖縄県", "那覇市"),
           ("大阪府", "枚方市"), ("東京都", "八王子市"), ("埼玉県", "越谷市"), ("広島県", "呉市"), ("長崎県", "佐世保市"), ("青森県", "八戸市"),
           ("福島県", "福島市"), ("埼玉県", "川口市"), ("大阪府", "八尾市"), ("兵庫県", "明石市"), ("鳥取県", "鳥取市"), ("島根県", "松江市"),
           ("山形県", "山形市"), ("福井県", "福井市"), ("山梨県", "甲府市"), ("大阪府", "寝屋川市"), ("茨城県", "水戸市"), ("大阪府", "吹田市"),
           ("長野県", "松本市"), ("愛知県", "一宮市")]


class NamedCities(unittest.TestCase):
    def test_radios_follow_rule(self):
        html = (SITE / "index.html").read_text(encoding="utf-8")
        radios = re.findall(r'<input type="radio" name="city" value="([^"]+)"[^>]*>\s*([^<]+?)\s*</label>', html)
        self.assertEqual(radios[0], ("kochi", "高知市"))
        self.assertEqual(radios[-1][0], "nation")
        idx = json.loads((SITE / "data/nation/index.json").read_text(encoding="utf-8"))
        want = set(SEIREI) | set(CAPITAL.items())
        names = {(e[0], e[1]) for e in idx["cities"].values()}
        self.assertEqual(want - names, set(), "政令市・県庁所在地が全国の一覧に無い")
        expect = [(e[3], e[1]) for code, e in sorted(idx["cities"].items())
                  if (e[0], e[1]) in want and e[2] == "ok" and e[3] != "kochi"]
        self.assertEqual(radios[1:-1], expect)
        self.assertGreaterEqual(len(expect), 4)   # 4 未満なら選び方の直し（追記 10）が要る

    def test_main_cities_follow_rule(self):
        self.assertEqual(len(set(CHUKAKU)), 62)
        idx = json.loads((SITE / "data/nation/index.json").read_text(encoding="utf-8"))
        by_name = {(e[0], e[1]): code for code, e in idx["cities"].items()}
        self.assertEqual([c for c in CHUKAKU if c not in by_name], [], "中核市が全国の一覧に無い")
        js = (SITE / "app.js").read_text(encoding="utf-8")
        m = re.search(r"const CHUKAKU = new Set\(\[(.*?)\]\);", js, re.S)
        self.assertIsNotNone(m)
        self.assertEqual(sorted(re.findall(r'"(\d{5})"', m.group(1))), sorted(by_name[c] for c in CHUKAKU))
        # 一覧の先頭のまとまり：「選んでください」の次に「主な市」、その後に都道府県のまとまり
        self.assertRegex(js, r'選んでください[^\n]*\n\s*\(main\.length \? `<optgroup label="主な市">')
        html = (SITE / "index.html").read_text(encoding="utf-8")
        radio_keys = set(re.findall(r'<input type="radio" name="city" value="([^"]+)"', html))
        expect = [(code, e[1]) for code, e in sorted(idx["cities"].items())
                  if code in {by_name[c] for c in CHUKAKU} and e[2] == "ok" and e[3] not in radio_keys
                  and code not in ("39201", "43100")]
        # app.js と同じ選び方を Python で（ok・中核市・ラジオの鍵でない・コード順）。画面の並びは Playwright の撮影で見る
        main = [(code, e[1]) for code, e in sorted(idx["cities"].items())
                if e[2] == "ok" and code in set(re.findall(r'"(\d{5})"', m.group(1))) and e[3] not in radio_keys
                and code not in ("39201", "43100")]
        self.assertEqual(main, expect)
        self.assertGreaterEqual(len(expect), 1)


if __name__ == "__main__":
    unittest.main()
