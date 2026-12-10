"""時刻表データの版と期限を、GTFS データリポジトリの API で確かめる（11/23）。

使い方: python3 scripts/check_versions.py   （外に取りに行く。名乗りは一般的な名前、1 フィードごとに 1 秒あける）
出力:  site/data/versions.json（画面の「時刻表データの期限」の 1 行が読む）と、標準出力の表

計算に入れた版（site/data/base.json の feeds）と、リポジトリの今の版（rid=current）・次の版（rid=next）を比べる。
次の版があるか、今の版が計算に入れた版と違うときは「取り直しが要る」と出す（取り直しは scripts/fetch_kochi.sh から
README の「時刻表を新しくするには」の手順で）。ここでは取り直さない。
"""
import datetime as dt
import json
import sys
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UA = "Mozilla/5.0 (compatible; data-check/0.1)"
API = "https://api.gtfs-data.jp/v2/organizations/{org}/feeds/{feed}"
# fetch_kochi.sh の並びのうち計算に入れる 5 つ（ingest.SKIP_FEEDS を除く）
FEEDS = [
    ("tosaden-kotsu", "GTFS-Tosadentraffic_Regularbus"),
    ("tosaden-kotsu", "GTFS-Tosadentraffic_Streetcar"),
    ("khkhokubu-kotsu", "GTFS-Hokubutraffic_Localbus"),
    ("kochi-tobu-kotsu", "GTFS-Tobutraffic_Localbus"),
    ("nangokucity", "GTFS-Nankokucity_Bus"),
]


def fetch(org: str, feed: str) -> dict:
    # fetch_kochi.sh と同じく curl で取る（この Mac の python3.8 は証明書の束を持たない）
    out = subprocess.run(["curl", "-sS", "-A", UA, "--max-time", "30", API.format(org=org, feed=feed)],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(out)["body"]


def local_date(feed: str):
    p = ROOT / "data/raw/gtfs-kochi" / f"{feed}.zip"
    return dt.date.fromtimestamp(p.stat().st_mtime).isoformat() if p.exists() else None


def main() -> int:
    base = json.loads((ROOT / "site/data/base.json").read_text())
    used = {f["feed"]: f for f in base["feeds"]}
    rows = []
    for org, feed in FEEDS:
        b = fetch(org, feed)
        files = {f["rid"]: f for f in b.get("gtfs_files", [])}
        cur, nxt = files.get("current"), files.get("next")
        u = used.get(feed[len("GTFS-"):] if feed.startswith("GTFS-") else feed, {})
        mine = (u.get("start"), u.get("end"))
        theirs = (cur["from_date"].replace("-", ""), cur["to_date"].replace("-", "")) if cur else (None, None)
        rows.append({
            "feed": feed, "operator": u.get("operator"), "used_version": u.get("version"), "used_start": mine[0], "used_end": mine[1],
            "current_memo": cur and (cur.get("memo") or "").strip().replace("\n", " "), "current_from": theirs[0], "current_to": theirs[1],
            "current_published": cur and cur.get("published_at", "")[:10],
            "next": bool(nxt), "next_from": nxt and nxt["from_date"].replace("-", ""), "discontinued": b.get("is_discontinued", False),
            # 手元の zip（data/raw/gtfs-kochi）を取った日より後にリポジトリで公開された版は、期間が同じでも取り直しが要る
            "local_fetched": local_date(feed),
            "needs_update": bool(nxt) or theirs != mine or (cur is not None and (cur.get("published_at", "")[:10] > (local_date(feed) or ""))),
        })
        time.sleep(1)
    out = {"checked_at": dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).strftime("%Y-%m-%d"), "feeds": rows,
           "earliest_end": min(r["used_end"] for r in rows if r["used_end"])}
    (ROOT / "site/data/versions.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    for r in rows:
        print(f"{r['operator']}：計算に入れた版 {r['used_start']}〜{r['used_end']}「{r['used_version']}」／リポジトリの今の版 "
              f"{r['current_from']}〜{r['current_to']}「{r['current_memo']}」（公開 {r['current_published']}）"
              f"／手元は {r['local_fetched']} に取った{'／次の版あり ' + str(r['next_from']) if r['next'] else '／次の版なし'}{'／取り直しが要る' if r['needs_update'] else ''}")
    print(f"確かめた日 {out['checked_at']}・計算に入れた版でいちばん早く切れる日 {out['earliest_end']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
