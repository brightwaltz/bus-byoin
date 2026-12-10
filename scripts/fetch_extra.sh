#!/bin/bash
# gtfs-data.jp 以外の公開元の GTFS（11/24、決め事の追記 8。11/25 に 7 本を足した）。登録なしで取れて、条件を一次の出典で確かめたものだけ（data/raw/kiyaku/extra/）。
# 名乗りは一般の名前、1 本ずつ 2 秒あける。保存は data/raw/gtfs-extra/raw/<名前>.zip、控えは data/raw/gtfs-extra/fetch_log.tsv（extra_listing.py が gtfs-all と同じ列の download_log.tsv を作る）
# （広島は現在データ・未来データの両方を取り、12/9 に有効なほうを scripts/extra_pick.py で選ぶ）
cd "$(dirname "$0")/../data/raw/gtfs-extra" || exit 1
mkdir -p raw
UA="Mozilla/5.0 (compatible; data-check/0.1)"
H=https://ajt-mobusta-gtfs.mcapps.jp/static
LIST=(
  "toei__toeibus https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip"
  "nagoyacity__citybus https://data.bodik.jp/dataset/c5794008-8053-42ab-99b9-ee7f6fdf9a9e/resource/125a1d12-7df6-489c-abde-911856e05d1b/download/20260328_bus-gtfs-jp.zip"
  "kagoshimacity__citybus https://data.bodik.jp/dataset/a8d9d4cd-ee6d-4d79-98fe-6d37f046c537/resource/7e52d8fb-9a25-44ca-ad88-1f32bfb3d8b6/download/bus-kagoshimacity-kagoshima-jp-1.zip"
  "oitabus__oitabus https://data.bodik.jp/dataset/6b8c3167-971c-4c3c-ab84-4eae561be553/resource/9c3c2dbb-493a-40be-991d-44923919908c/download/gtfs01_oitabus.zip"
  "ryobi__ryobibus https://loc.bus-vision.jp/gtfs/ryobi/gtfsFeed"
  "okaden__okadenbus https://loc.bus-vision.jp/gtfs/okaden/gtfsFeed"
  "chutetsu__chutetsubus https://loc.bus-vision.jp/gtfs_v2/chutetsu/gtfsFeed"
  "hakkou__meguringo https://loc.bus-vision.jp/gtfs_v2/hakkou/gtfsFeed"
  # 11/25（決め事の追記 11 の後）：仙台市営バス（ODPT の鍵なしの口、12/1〜の版）・福井県の民間 3 者・ことでんバス・和歌山バス 2 者
  "sendaicity__citybus https://api-public.odpt.org/api/v4/files/odpt/SendaiMunicipal/bus_realtime_information.zip?date=20261201"
  # 京福バスは取った後、feed_info に「日本バス情報協会の関係者・支持者は利用禁止。GTFSデータリポジトリへのCCライセンスでの登録禁止」があり使わない（raw に残す）
  # "keifuku__keifukubus https://www.pref.fukui.lg.jp/doc/dx-suishin/opendata/gtfs_jp_d/fil/keifuku_bus.zip"
  "fukutetsu__fukutetsubus https://www.pref.fukui.lg.jp/doc/dx-suishin/opendata/gtfs_jp_d/fil/gtfs_fukutetu.zip"
  "yamatokotsu__yamatokotsu https://www.pref.fukui.lg.jp/doc/dx-suishin/opendata/gtfs_jp_d/fil/yamato_kotsu.zip"
  "kotodenbus__kotodenbus https://www.kotoden.co.jp/publichtm/gtfs/gtfsdata/latest/gtfs_kb.zip"
  "wakayamabus__wakayamabus https://loc.bus-vision.jp/gtfs/wakayama/gtfsFeed"
  "wakayamabusnaga__wakayamabusnaga https://loc.bus-vision.jp/gtfs_v2/wakayamabusnaga/gtfsFeed"
)
for n in 8 9 10 11 12 13 14 15 17 18 19 53 54; do
  LIST+=("buskyo-$n.current $H/$n/current_data.zip" "buskyo-$n.latest $H/$n/latest.zip")
done
for row in "${LIST[@]}"; do
  name="${row%% *}"; url="${row#* }"
  [ -s "raw/$name.zip" ] && continue
  now=$(date -u +%FT%TZ)
  code=$(curl -sS -L -A "$UA" --max-time 300 -o "raw/$name.zip" -w "%{http_code}" "$url")
  printf "%s\t%s\t%s\t%s\t%s\t%s\n" "$name" "$url" "$code" "$(stat -f %z "raw/$name.zip" 2>/dev/null)" "$(shasum -a 256 "raw/$name.zip" | cut -d' ' -f1)" "$now" >> fetch_log.tsv
  echo "$name $code $(stat -f %z "raw/$name.zip" 2>/dev/null) $(file -b "raw/$name.zip" | cut -c1-30)"
  [ "$code" = "200" ] || rm -f "raw/$name.zip"
  sleep 2
done
