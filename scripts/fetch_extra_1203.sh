#!/bin/bash
# 12/3（決め事の追記 13）：登録なしで取れて、条件を一次の出典で確かめた公開元（data/raw/kiyaku/extra/ の *_1203・odpt_1203・bv_1203）。
# 一覧は data/raw/gtfs-extra/fetch_list_1203.tsv（名前<TAB>URL）。置き場・控え・名乗り・間は fetch_extra.sh と同じ。
cd "$(dirname "$0")/../data/raw/gtfs-extra" || exit 1
mkdir -p raw
UA="Mozilla/5.0 (compatible; data-check/0.1)"
while IFS=$'\t' read -r name url; do
  [ -s "raw/$name.zip" ] && continue
  now=$(date -u +%FT%TZ)
  code=$(curl -sS -L -A "$UA" --max-time 300 -o "raw/$name.zip" -w "%{http_code}" "$url")
  printf "%s\t%s\t%s\t%s\t%s\t%s\n" "$name" "$url" "$code" "$(stat -f %z "raw/$name.zip" 2>/dev/null)" "$(shasum -a 256 "raw/$name.zip" | cut -d' ' -f1)" "$now" >> fetch_log.tsv
  echo "$name $code $(stat -f %z "raw/$name.zip" 2>/dev/null) $(file -b "raw/$name.zip" | cut -c1-20)"
  [ "$code" = "200" ] || rm -f "raw/$name.zip"
  sleep 2
done < fetch_list_1203.tsv
