#!/bin/sh
# 高知市の原本を data/raw/ に取り直す（T2）。名乗りは一般的な名前にする（プロジェクトの名前を外に送らない）。
# GTFS：gtfs-data.jp の鍵なし API（ライセンスは各フィードの頁で CC BY 4.0 と確かめた。リポジトリの利用規約 PDF は 11/23 に読んだ：docs/規約.md）。
# 病院：医療情報ネット（ナビイ）のオープンデータ、基準日 2026-06-01。
set -eu
cd "$(dirname "$0")/.."
UA="Mozilla/5.0 (compatible; data-check/0.1)"
mkdir -p data/raw/gtfs-kochi data/raw/unz-kochi data/raw/navii
while read -r org feed; do
  curl -sS -A "$UA" --max-time 120 -L -o "data/raw/gtfs-kochi/$feed.zip" \
    "https://api.gtfs-data.jp/v2/organizations/$org/feeds/$feed/files/feed.zip"
  rm -rf "data/raw/unz-kochi/$feed" && mkdir -p "data/raw/unz-kochi/$feed"
  unzip -oq "data/raw/gtfs-kochi/$feed.zip" -d "data/raw/unz-kochi/$feed"
  sleep 1
done <<'EOF'
tosaden-kotsu GTFS-Tosadentraffic_Regularbus
tosaden-kotsu GTFS-Tosadentraffic_Streetcar
khkhokubu-kotsu GTFS-Hokubutraffic_Localbus
kochi-tobu-kotsu GTFS-Tobutraffic_Localbus
kochi-koryo-kotsu GTFS-Koryotraffic_Localbus
jr-shikoku-bus-kochi GTFS-JRbus_Otochi
nangokucity GTFS-Nankokucity_Bus
EOF
for f in 01-1_hospital_facility_info_20260601 01-2_hospital_speciality_hours_20260601; do
  curl -sS -A "$UA" --max-time 120 -L -o "data/raw/navii/$f.csv.zip" "https://www.mhlw.go.jp/content/11121000/$f.csv.zip"
  unzip -oq "data/raw/navii/$f.csv.zip" -d data/raw/navii
done
