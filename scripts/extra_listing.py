# -*- coding: utf-8 -*-
"""gtfs-data.jp 以外の公開元（11/24、決め事の追記 8）：scripts/fetch_extra.sh で取った data/raw/gtfs-extra/raw/ から、
gtfs-data.jp のフィードと同じ形の置き場を作る。

使い方: python3 -I scripts/extra_listing.py
- data/raw/gtfs-extra/<org>__<feed>.zip（raw/ のうち使う版の写し）
- data/raw/gtfs-extra/listing_extra.json（{"body": [gtfs-data.jp の一覧と同じ項目＋source_name・source_page・credit・operator_url]}）
- data/raw/gtfs-extra/download_log.tsv（gtfs-all と同じ列。fetch_extra.sh の控え fetch_log.tsv から）
- 広島は現在データ（current）と未来データ（latest）のうち、feed_info の開始日が 12/9 以前で新しいほう（同じ中身なら current）
ライセンス・出典は data/raw/kiyaku/extra/ のページで確かめたもの（11/24。11/25 に仙台・福井・ことでん・和歌山を足した）。
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
X = ROOT / "data/raw/gtfs-extra"
DAY = "20261209"
BY4 = ("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/deed.ja")
BY21 = ("CC BY 2.1 JP", "https://creativecommons.org/licenses/by/2.1/jp/")
CC0 = ("CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/deed.ja")
ODPT = ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/b_bus_gtfs_jp-toei")
BUSKYO = ("広島県バス協会 GTFS オープンデータサイト", "https://www.bus-kyo.or.jp/gtfs-open-data/gtfs-jp-%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89")
BV = ("Bus-Vision（両備システムズ）のオープンデータ", "https://loc.bus-vision.jp/ryobi/view/opendata.html")
BVW = ("Bus-Vision（両備システムズ）のオープンデータ（和歌山）", "https://loc.bus-vision.jp/wakayama/view/opendataWaka.html")
FUKUI = ("福井県オープンデータライブラリ（バス情報データ GTFS-JP）", "https://www.pref.fukui.lg.jp/doc/dx-suishin/opendata/gtfs_jp.html")
# 鍵（org__feed）・取った名前・県・事業者（一覧に出す名前）・フィードの名前・ライセンス・出典・クレジットの文・事業者の HP（Bus-Vision の条件）
FEEDS = [
    ("toei__toeibus", "toei__toeibus", 13, "東京都交通局", "都営バス", BY4, ODPT, "東京都交通局・公共交通オープンデータ協議会", None),
    ("nagoyacity__citybus", "nagoyacity__citybus", 23, "名古屋市交通局", "市バス GTFS-JP データ（2026 年 3 月 28 日改正）", BY4,
     ("BODIK（名古屋市）", "https://data.bodik.jp/dataset/231002_7109030000_bus-gtfs-jp"), "名古屋市", None),
    ("kagoshimacity__citybus", "kagoshimacity__citybus", 46, "鹿児島市交通局", "鹿児島市営バス GTFS-JP（2026 年 10 月 1 日改正）", BY4,
     ("BODIK（鹿児島市）", "https://data.bodik.jp/dataset/462012_bus-kagoshimacity-kagoshima-jp"), "鹿児島市", None),
    ("oitabus__oitabus", "oitabus__oitabus", 44, "大分バス", "大分バス GTFS データ", BY4,
     ("BODIK（大分県）", "https://data.bodik.jp/dataset/440001_gtfs01_oitabus"), "大分県", None),
    ("buskyo-8__hiroden", "buskyo-8", 34, "広島電鉄", "広島電鉄", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-9__hiroshimabus", "buskyo-9", 34, "広島バス", "広島バス", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-10__hirokou", "buskyo-10", 34, "広島交通", "広島交通（広交観光・井原線を含む）", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-11__geiyo", "buskyo-11", 34, "芸陽バス", "芸陽バス", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-12__bihoku", "buskyo-12", 34, "備北交通", "備北交通", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-13__bonbus", "buskyo-13", 34, "エイチ・ディー西広島", "エイチ・ディー西広島（ボンバス）", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-14__faubourg", "buskyo-14", 34, "フォーブル", "フォーブル", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-15__jrchugoku", "buskyo-15", 34, "JR バス中国", "JR バス中国", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-17__sasaki", "buskyo-17", 34, "ささき観光", "ささき観光（おおのハートバス）", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-18__kure", "buskyo-18", 34, "呉市", "呉市生活バス", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-19__hatsukaichi", "buskyo-19", 34, "廿日市市", "廿日市市自主運行バス", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-53__onomichi", "buskyo-53", 34, "おのみちバス", "おのみちバス", CC0, BUSKYO, "広島県バス協会", None),
    ("buskyo-54__asahi", "buskyo-54", 34, "朝日交通", "朝日交通 阿戸熊野線（阿戸線）", CC0, BUSKYO, "広島県バス協会", None),
    ("ryobi__ryobibus", "ryobi__ryobibus_1203", 33, "両備バス", "両備バス", BY4, BV, "両備システムズ Bus-Vision", "https://www.ryobi-holdings.jp/bus/"),
    ("okaden__okadenbus", "okaden__okadenbus", 33, "岡電バス", "岡電バス", BY4, BV, "両備システムズ Bus-Vision", "https://www.okayama-kido.co.jp/bus/"),
    ("chutetsu__chutetsubus", "chutetsu__chutetsubus", 33, "中鉄バス", "中鉄バス（β 版）", BY4, BV, "両備システムズ Bus-Vision", "http://www.chutetsu-bus.co.jp/"),
    ("hakkou__meguringo", "hakkou__meguringo", 33, "八晃運輸", "八晃運輸（めぐりん）", BY4, BV, "両備システムズ Bus-Vision", "https://megurin-okayama.com/"),
    # 11/25（決め事の追記 11 の後）。条件は data/raw/kiyaku/extra/ の odpt_sendai_*・fukui_*・kotoden_gtfs.html・busvision_wakayama.html。
    # 京福バスは feed_info に「日本バス情報協会の関係者・支持者は利用禁止。GTFSデータリポジトリへのCCライセンスでの登録禁止」があり入れない。
    # 前橋の ODPT 4 者は説明文に同じ型の文か「案内利用はバス会社に公開許可を得ましょう」があり、前橋市のデータセットはリソースが無く、入れない
    ("sendaicity__citybus", "sendaicity__citybus", 4, "仙台市交通局", "仙台市営バス（2026 年 12 月 1 日〜12 月 30 日の版）", BY4,
     ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/sendai_municipal_bus_realtime_information"), "仙台市交通局", None),
    ("fukutetsu__fukutetsubus", "fukutetsu__fukutetsubus", 18, "福井鉄道", "福鉄バス", BY4, FUKUI, "福井県・福井鉄道", None),
    ("yamatokotsu__yamatokotsu", "yamatokotsu__yamatokotsu", 18, "大和交通", "大和交通", BY4, FUKUI, "福井県・大和交通", None),
    ("kotodenbus__kotodenbus", "kotodenbus__kotodenbus", 37, "ことでんバス", "ことでんバス（2026 年 10 月 1 日改正）", BY4,
     ("ことでんバス 交通データ（GTFS）の公開", "https://www.kotoden.co.jp/publichtm/gtfs/index.html"), "ことでんバス株式会社", None),
    ("wakayamabus__wakayamabus", "wakayamabus__wakayamabus", 30, "和歌山バス", "和歌山バス", BY4, BVW, "両備システムズ Bus-Vision", "https://www.wakayamabus.co.jp/"),
    ("wakayamabusnaga__wakayamabusnaga", "wakayamabusnaga__wakayamabusnaga", 30, "和歌山バス那賀", "和歌山バス那賀", BY4, BVW, "両備システムズ Bus-Vision",
     "https://wakayamabusnaga.com/"),
    # 12/3（決め事の追記 13）。条件は data/raw/kiyaku/extra/ の *_1203・odpt_1203/・bv_1203/、取ったものは fetch_list_1203.tsv。
    # 外したもの：ODPT のその筋屋の型の文（群馬バス・群馬中央・関越・日本中央・上信観光・高崎市・利根・赤磐・青森 2 つ・京福。11/25 の前橋と同じ扱い）、
    # gtfs-data.jp と同じ事業者の重なり（やんばる急行・大新東・京成千葉ウエスト・国立市 2・瑞穂町 2・永井運輸・立川市）、船を含むもの（伊江村・伊是名・渡嘉敷・伊平屋・座間味・粟国）、
    # 12/9 に便が 0（北中城・日ノ丸自動車＝12/16 からの版・米子市だんだんバス＝1/4 からの版・名古屋 SRT）
    ("ottop-chuokotsu__chuokotsu", "ottop-chuokotsu__chuokotsu", 47, "中央交通", "中央交通", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・中央交通", None),
    ("ottop-higashibus__higashibus", "ottop-higashibus__higashibus", 47, "東バス", "東バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・東バス", None),
    ("ottop-iriomotekotsu__iriomotekotsu", "ottop-iriomotekotsu__iriomotekotsu", 47, "西表島交通", "西表島交通", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・西表島交通", None),
    ("ottop-okinawabus__okinawabus", "ottop-okinawabus__okinawabus", 47, "沖縄バス", "沖縄バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・沖縄バス", None),
    ("ottop-miyakokyoei__miyakokyoei", "ottop-miyakokyoei__miyakokyoei", 47, "宮古協栄バス", "宮古協栄バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・宮古協栄バス", None),
    ("ottop-kyowabus__kyowabus", "ottop-kyowabus__kyowabus", 47, "共和バス", "共和バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・共和バス", None),
    ("ottop-toyobus__toyobus", "ottop-toyobus__toyobus", 47, "東陽バス", "東陽バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・東陽バス", None),
    ("ottop-yachiyobus__yachiyobus", "ottop-yachiyobus__yachiyobus", 47, "八千代バス・タクシー", "八千代バス・タクシー", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・八千代バス・タクシー", None),
    ("ottop-yonagunitown__yonagunitown", "ottop-yonagunitown__yonagunitown", 47, "与那国町", "与那国町", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・与那国町", None),
    ("ottop-taramavill__taramavill", "ottop-taramavill__taramavill", 47, "多良間村", "多良間村", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・多良間村", None),
    ("ottop-karrykanko__karrykanko", "ottop-karrykanko__karrykanko", 47, "カリー観光", "カリー観光", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・カリー観光", None),
    ("ottop-taketomikotsu__taketomikotsu", "ottop-taketomikotsu__taketomikotsu", 47, "竹富島交通", "竹富島交通", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・竹富島交通", None),
    ("ottop-yomitanvill__yomitanvill", "ottop-yomitanvill__yomitanvill", 47, "読谷村", "読谷村", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・読谷村", None),
    ("ottop-nanjocity__nanjocity", "ottop-nanjocity__nanjocity", 47, "南城市（Ｎバス）", "南城市（Ｎバス）", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・南城市（Ｎバス）", None),
    ("ottop-okinawacity__okinawacity", "ottop-okinawacity__okinawacity", 47, "沖縄市循環バス", "沖縄市循環バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・沖縄市循環バス", None),
    ("ottop-kunigamivill__kunigamivill", "ottop-kunigamivill__kunigamivill", 47, "国頭村", "国頭村", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・国頭村", None),
    ("ottop-kumejimatown__kumejimatown", "ottop-kumejimatown__kumejimatown", 47, "久米島町", "久米島町", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・久米島町", None),
    ("ottop-iejimakankobus__iejimakankobus", "ottop-iejimakankobus__iejimakankobus", 47, "伊江島観光バス", "伊江島観光バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・伊江島観光バス", None),
    ("ottop-nakagusukuvill__nakagusukuvill", "ottop-nakagusukuvill__nakagusukuvill", 47, "中城村", "中城村", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・中城村", None),
    ("ottop-higashivill__higashivill", "ottop-higashivill__higashivill", 47, "東村", "東村", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・東村", None),
    ("ottop-tokashikikankobus__tokashikikankobus", "ottop-tokashikikankobus__tokashikikankobus", 47, "とかしき観光バス", "とかしき観光バス", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・とかしき観光バス", None),
    ("ottop-itomancity__itomancity", "ottop-itomancity__itomancity", 47, "糸満市", "糸満市", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・糸満市", None),
    ("ottop-yuirail__yuirail", "ottop-yuirail__yuirail", 47, "沖縄都市モノレール（ゆいレール）", "沖縄都市モノレール（ゆいレール）", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・沖縄都市モノレール（ゆいレール）", None),
    ("ottop-tokyobus__tokyobus", "ottop-tokyobus__tokyobus", 47, "東京バス（沖縄）", "東京バス（沖縄）", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・東京バス（沖縄）", None),
    ("ottop-urumacity__urumacity", "ottop-urumacity__urumacity", 47, "うるま市", "うるま市", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・うるま市", None),
    ("ottop-nagocity__nagocity", "ottop-nagocity__nagocity", 47, "名護市（なご丸）", "名護市（なご丸）", BY4, ('OTTOP（沖縄県公共交通オープンデータ）', 'https://www.ottop.org/gtfs-opendata'), "OTTOP・名護市（なご丸）", None),
    ("tottori-1__bus1", "tottori-1__bus1", 31, "日本交通", "日本交通", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・日本交通", None),
    ("tottori-3__bus3", "tottori-3__bus3", 31, "鳥取市", "鳥取市", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・鳥取市", None),
    ("tottori-4__bus4", "tottori-4__bus4", 31, "岩美町", "岩美町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・岩美町", None),
    ("tottori-5__bus5", "tottori-5__bus5", 31, "若桜町", "若桜町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・若桜町", None),
    ("tottori-6__bus6", "tottori-6__bus6", 31, "八頭町", "八頭町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・八頭町", None),
    ("tottori-7__bus7", "tottori-7__bus7", 31, "三朝町", "三朝町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・三朝町", None),
    ("tottori-8__bus8", "tottori-8__bus8", 31, "琴浦町", "琴浦町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・琴浦町", None),
    ("tottori-11__bus11", "tottori-11__bus11", 31, "南部町", "南部町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・南部町", None),
    ("tottori-12__bus12", "tottori-12__bus12", 31, "日南町", "日南町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・日南町", None),
    ("tottori-13__bus13", "tottori-13__bus13", 31, "日野町", "日野町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・日野町", None),
    ("tottori-14__bus14", "tottori-14__bus14", 31, "江府町", "江府町", BY21, ('鳥取県オープンデータカタログ（鳥取県バス情報）', 'https://odp-pref-tottori.tori-info.co.jp/bus.html'), "鳥取県・江府町", None),
    ("saga__sagabus", "saga__sagabus", 41, "佐賀市交通局・昭和自動車ほか", "佐賀県の路線バス（opendata.sagabus.info）", BY4,
     ("BODIK（佐賀市）・opendata.sagabus.info", "https://data.bodik.jp/dataset/412015_bus"), "佐賀県の路線バス事業者", None),
    ("chugokubus__chugokubus", "chugokubus__chugokubus", 34, "中国バス", "中国バス", CC0, BUSKYO, "広島県バス協会", None),
    ("tomotetsu__tomotetsubus", "tomotetsu__tomotetsubus", 34, "鞆鉄道", "鞆鉄バス", CC0, BUSKYO, "広島県バス協会", None),
    ("ikasa__ikasabus", "ikasa__ikasabus", 34, "井笠バスカンパニー", "井笠バス", CC0, BUSKYO, "広島県バス協会", None),
    ("niigatacity__kubus", "niigatacity__kubus", 15, "新潟市", "区バス（新潟交通延伸路線を除く）", BY21,
     ("新潟市オープンデータ（GTFS－JPデータ 区バス・住民バス）", "https://www.city.niigata.lg.jp/shisei/seisaku/it/open-data/opendata-kankou/od-busgtfsjp.html"), "新潟市", None),
    ("niigatacity__juminbus", "niigatacity__juminbus", 15, "新潟市", "北区バス冬季臨時便・住民バス", BY21,
     ("新潟市オープンデータ（GTFS－JPデータ 区バス・住民バス）", "https://www.city.niigata.lg.jp/shisei/seisaku/it/open-data/opendata-kankou/od-busgtfsjp.html"), "新潟市", None),
    ("odpt-higashimurayamacity__alllines", "odpt-higashimurayamacity__alllines", 13, "東村山市", "東村山市コミュニティバス", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/higashi_murayama_city_alllines"), "東村山市・公共交通オープンデータ協議会", None),
    ("odpt-higashiyamatocity__alllines_cc0", "odpt-higashiyamatocity__alllines_cc0", 13, "東大和市", "東大和市コミュニティバス", CC0, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/higashiyamato_city_all_lines_cc0"), "東大和市・公共交通オープンデータ協議会", None),
    ("odpt-hitachiautomobiletransportation__alllines", "odpt-hitachiautomobiletransportation__alllines", 13, "日立自動車交通", "文京区コミュニティバス（B-ぐる）", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/hitachi_automobile_transportation_all_lines"), "日立自動車交通・公共交通オープンデータ協議会", None),
    ("odpt-hitachiautomobiletransportation__chiyoda_alllines", "odpt-hitachiautomobiletransportation__chiyoda_alllines", 13, "日立自動車交通", "千代田区地域福祉交通（風ぐるま）", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/hitachi_automobile_transportation_chiyoda_alllines"), "日立自動車交通・公共交通オープンデータ協議会", None),
    ("odpt-hitachiautomobiletransportation__kitaalllines", "odpt-hitachiautomobiletransportation__kitaalllines", 13, "日立自動車交通", "北区コミュニティバス（K-バス）", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/hitachi_automobile_transportation_kita_all_lines"), "日立自動車交通・公共交通オープンデータ協議会", None),
    ("odpt-joshinhire__alllines", "odpt-joshinhire__alllines", 10, "上信ハイヤー", "上信ハイヤー", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/joshin_hire_all_lines"), "上信ハイヤー・公共交通オープンデータ協議会", None),
    ("odpt-kiyosecity__kiyobus", "odpt-kiyosecity__kiyobus", 13, "清瀬市", "きよバス", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/kiyose_city_kiyo_bus"), "清瀬市・公共交通オープンデータ協議会", None),
    ("odpt-kokubunjicity__kokubunji_city_bunbus", "odpt-kokubunjicity__kokubunji_city_bunbus", 13, "国分寺市", "ぶんバス", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/kokubunji_city_kokubunji_city_bunbus"), "国分寺市・公共交通オープンデータ協議会", None),
    ("odpt-machidacity__alllines", "odpt-machidacity__alllines", 13, "町田市", "町田市コミュニティバス", CC0, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/machida_city_all_lines"), "町田市・公共交通オープンデータ協議会", None),
    ("odpt-midoricity__alllines", "odpt-midoricity__alllines", 10, "みどり市", "みどり市", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/midori_city_all_lines"), "みどり市・公共交通オープンデータ協議会", None),
    ("odpt-miyakevill__allline", "odpt-miyakevill__allline", 13, "三宅村", "三宅村営バス", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/miyake_vill_all_line"), "三宅村・公共交通オープンデータ協議会", None),
    ("odpt-nishitokyocity__alllines", "odpt-nishitokyocity__alllines", 13, "西東京市", "はなバス", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/nishitokyo_city_all_lines"), "西東京市・公共交通オープンデータ協議会", None),
    ("odpt-tokyosuginamicity__greenslowmobility", "odpt-tokyosuginamicity__greenslowmobility", 13, "杉並区", "杉並区グリーンスローモビリティ", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/tokyo_suginami_city_green_slow_mobility"), "杉並区・公共交通オープンデータ協議会", None),
    ("odpt-tokyotaitocity__megurinccby40", "odpt-tokyotaitocity__megurinccby40", 13, "台東区", "めぐりん", BY4, ("公共交通オープンデータセンター（ODPT）の公開データ", "https://ckan.odpt.org/dataset/tokyo_taito_city_megurin_ccby40"), "台東区・公共交通オープンデータ協議会", None),
]


def feed_info(p: Path) -> dict:
    z = zipfile.ZipFile(p)
    n = [x for x in z.namelist() if x.split("/")[-1] == "feed_info.txt"]
    return next(csv.DictReader(io.TextIOWrapper(z.open(n[0]), encoding="utf-8-sig"))) if n else {}


def main() -> None:
    log = {}
    with open(X / "fetch_log.tsv", encoding="utf-8") as f:
        for r in csv.reader(f, delimiter="\t"):
            log[r[0]] = r
    body, dl = [], []
    for key, src, pref, op, fname, (lic, lic_url), (sname, spage), credit, op_url in FEEDS:
        org, fid = key.split("__", 1)
        cands = [src] if "__" in src else [f"{src}.current", f"{src}.latest"]
        best = None
        for c in cands:
            p = X / "raw" / f"{c}.zip"
            if not p.exists():
                continue
            fi = feed_info(p)
            st = fi.get("feed_start_date", "")
            h = hashlib.sha256(p.read_bytes()).hexdigest()
            if st and st > DAY:
                continue
            if best is None or (st > best[1] and h != best[2]):
                best = (c, st, h, fi)
        assert best, key
        c, st, h, fi = best
        shutil.copyfile(X / "raw" / f"{c}.zip", X / f"{key}.zip")
        r = log[c]
        body.append({
            "organization_id": org, "organization_name": op, "organization_pref_id": pref, "organization_web_url": op_url,
            "feed_id": fid, "feed_name": fname, "feed_pref_id": pref, "feed_license": lic, "feed_license_url": lic_url,
            "latest_feed_start_date": fi.get("feed_start_date", ""), "latest_feed_end_date": fi.get("feed_end_date", ""),
            "source_name": sname, "source_page": spage, "credit": credit, "operator_url": op_url, "picked": c,
        })
        dl.append([fid, org, r[1], r[2], r[3], r[4], r[5]])
        print(f"{key}：{c}（開始 {st}・終わり {fi.get('feed_end_date')}）")
    (X / "listing_extra.json").write_text(json.dumps({"body": body, "note": "scripts/extra_listing.py（11/24）"}, ensure_ascii=False, indent=1), encoding="utf-8")
    with (X / "download_log.tsv").open("w", encoding="utf-8") as f:
        for r in dl:
            f.write("\t".join(r) + "\n")


if __name__ == "__main__":
    main()
