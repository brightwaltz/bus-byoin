#!/bin/bash
# 決まった検査 12 本（11/23 夜に一つにまとめた。中身は 11/23 に流した 12 本と同じ）。使い方: bash tests/run_all.sh > 出力.txt 2>&1
# 1 本でも落ちたら最後に「落ちた」と、落ちた検査の名前を出す（途中で止めない）
cd "$(dirname "$0")/.." || exit 1
fails=()
t0=$(date +%s)
while IFS= read -r cmd; do
  [ -z "$cmd" ] && continue
  echo "=== $cmd"
  bash -c "$cmd" || fails+=("$cmd")
done <<'LIST'
python3 -m unittest discover -s tests -q
node tests/jp_find_check.mjs
node tests/addr_check.mjs
node tests/addr_town_check.mjs
node tests/js_check.mjs
node tests/js_now_check.mjs
node tests/js_shape_check.mjs
node tests/js_burden_check.mjs
node tests/js_return_check.mjs
node tests/js_day_check.mjs 20261209 150 --stops
node tests/js_day_check_city.mjs kumamoto 150 --stops
node tests/js_kmin_check.mjs
LIST
echo "かかった時間 $(( $(date +%s) - t0 )) 秒"
if [ ${#fails[@]} -eq 0 ]; then echo "12 本とも通った"; else printf '落ちた：%s\n' "${fails[@]}"; exit 1; fi
