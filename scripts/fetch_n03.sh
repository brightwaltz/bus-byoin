#!/bin/bash
# 国土数値情報 行政区域 N03（2025-01-01 版）を都道府県ごとに取って展開する（全国 N1、11/23 夜）。名乗りは一般の名前。間は 2 秒。
# 使い方: scripts/fetch_n03.sh 13 14 27 …（2 桁の都道府県コード）。取ったものは data/raw/n03/n03_<県>.zip と x<県>/、控えは download_log.tsv
cd "$(dirname "$0")/../data/raw/n03" || exit 1
UA="Mozilla/5.0 (compatible; data-check/0.1)"
for p in "$@"; do
  [ -f "x$p/N03-20250101_$p.geojson" ] && continue
  url="https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_${p}_GML.zip"
  now=$(date -u +%FT%TZ)
  code=$(curl -sS -A "$UA" --max-time 300 -o "n03_$p.zip" -w "%{http_code}" "$url")
  if [ "$code" != "200" ]; then echo "失敗 $p HTTP $code"; rm -f "n03_$p.zip"; exit 1; fi
  printf "%s\t%s\t%s\t%s\t%s\n" "n03_$p.zip" "$url" "$(stat -f %z "n03_$p.zip")" "$(shasum -a 256 "n03_$p.zip" | cut -d' ' -f1)" "$now" >> download_log.tsv
  mkdir -p "x$p" && unzip -oqj "n03_$p.zip" "*.geojson" -d "x$p"
  ls "x$p"
  sleep 2
done
