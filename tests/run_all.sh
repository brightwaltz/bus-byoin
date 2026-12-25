#!/bin/bash
# 決まった検査 17 本（11/23 夜に一つにまとめた 12 本と、12/24・25 に足した js_sooner_check・js_trips_check・js_daymodel_check・js_words_check・js_net_check）。使い方: bash tests/run_all.sh > 出力.txt 2>&1
# 1 本でも落ちたら最後に「落ちた」と、落ちた検査の名前を出す（途中で止めない）。
# 検査どうしは互いに何も書かないので、同時に JOBS 本まで流す（既定 6。12/24、1 本ずつだと 17 分かかった）。出力は 1 本ごとにまとめて、下の順に出す
cd "$(dirname "$0")/.." || exit 1
t0=$(date +%s)
work=$(mktemp -d)
i=0
while IFS= read -r cmd; do
  [ -z "$cmd" ] && continue
  i=$((i + 1))
  printf '%s\n' "$cmd" > "$work/$(printf %02d "$i").cmd"
done <<'LIST'
python3 -m unittest discover -s tests -q
node tests/jp_find_check.mjs
node tests/addr_check.mjs
node tests/addr_town_check.mjs
node tests/js_check.mjs
node tests/js_now_check.mjs
node tests/js_shape_check.mjs
node tests/js_net_check.mjs
node tests/js_burden_check.mjs
node tests/js_return_check.mjs
node tests/js_sooner_check.mjs
node tests/js_trips_check.mjs
node tests/js_daymodel_check.mjs
node tests/js_words_check.mjs
node tests/js_day_check.mjs 20261209 150 --stops
node tests/js_day_check_city.mjs kumamoto 150 --stops
node tests/js_kmin_check.mjs
LIST
printf '%s\n' "$work"/*.cmd | xargs -n 1 -P "${JOBS:-6}" bash -c 's=$(date +%s); bash "$1" > "$1.log" 2>&1; echo $? > "$1.rc"; echo $(($(date +%s) - s)) > "$1.sec"' _
fails=()
for f in "$work"/*.cmd; do
  cmd=$(cat "$f")
  echo "=== ${cmd}  $(cat "$f.sec") 秒"
  cat "$f.log"
  [ "$(cat "$f.rc")" = 0 ] || fails+=("$cmd")
done
rm -r "$work"
echo "かかった時間 $(( $(date +%s) - t0 )) 秒"
if [ ${#fails[@]} -eq 0 ]; then echo "${i} 本とも通った"; else printf '落ちた：%s\n' "${fails[@]}"; exit 1; fi
