#!/bin/sh
# T4 の照らす相手（事業者の公開の時刻表）と、市の境界（国土数値情報 N03）を data/raw/ に取る。11/19 に手で取ったものと同じ URL。
# PDF は事業者の著作物なので git に入れない（data/raw/ は .gitignore）。名乗りは一般的な名前にし、間をあける。
set -eu
cd "$(dirname "$0")/.."
UA="Mozilla/5.0 (compatible; data-check/0.1)"
get() { curl -sS -A "$UA" --max-time 120 -L -o "$1" "$2"; sleep 1.5; }
mkdir -p data/raw/timetable/tosaden data/raw/timetable/naco data/raw/timetable/tram data/raw/n03
# とさでん交通 路線別（令和 8 年 10 月 1 日。25・26 は県交北部、27 は東部交通、28 は高陵交通）
for i in $(seq 1 28); do get "data/raw/timetable/tosaden/${i}_weekday.pdf" "https://www.tosaden.co.jp/bus/rosen/timetable/20261001_pdf/${i}_weekday.pdf"; done
get data/raw/timetable/tosaden/11_earthday.pdf "https://www.tosaden.co.jp/bus/rosen/timetable/20261001_pdf/11_earthday.pdf"
# 南国市 NACO バス（R8.4.1〜、上り・下り × 2 路線）
# 95301 前浜～ＪＡ高知病院線・95300 植田～ＪＡ高知病院線は 11/22 に足した
for fid in 105812 105817 105815 105816 105819 105820 105821 105822 95301 95300; do get "data/raw/timetable/naco/$fid.pdf" "https://www.city.nankoku.lg.jp/download/?t=LD&id=8231&fid=$fid"; done
# とさでん交通 電停別（令和 8 年 2 月 21 日）。電停名（ひらがな）→ PDF の対応は、五十音の一覧の頁から作る
for k in a ka sa ta na ha ma ya ra wa; do get "data/raw/timetable/tram/station_$k.html" "https://www.tosaden.co.jp/train/station_$k.php"; done
python3 - <<'PY'
import glob, json, re
m = {}
for f in glob.glob("data/raw/timetable/tram/station_*.html"):
    s = open(f, encoding="utf-8", errors="replace").read()
    for h, x in re.findall(r'href="(\./pdf/jikoku_[^"]+\.pdf)[^"]*"[^>]*>(.*?)</a>', s, flags=re.S):
        m.setdefault(re.sub(r"<[^>]+>", "", x).strip(), h)
json.dump(m, open("data/raw/timetable/tram/map.json", "w"), ensure_ascii=False)
PY
for f in asahimachi-1 asahimachi-3 dentetsu gomen-higashi gomen-nishi gomen gurando harimaya hasuike horizume hotaru ino \
         kagamigawa kamimachi-5 kencyomae kochi-bashi kochi-eki kochi-jyo oohashi ryoseki sanbashi-1 sanbashi-syako thiyoricho-2 \
         houeicho kako kamimachi-1 kamimachi-2 masugata miyanooku sanbashi-4 umenotuji asakura-jinja tabeshima; do   # 2 行目は 11/22 に足した
  get "data/raw/timetable/tram/$f.pdf" "https://www.tosaden.co.jp/train/pdf/jikoku_20260221/$f.pdf"
done
# 国土数値情報 行政区域（高知県、2025-01-01）
get data/raw/n03/n03_39.zip "https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_39_GML.zip"
mkdir -p data/raw/n03/x && unzip -oq data/raw/n03/n03_39.zip -d data/raw/n03/x
