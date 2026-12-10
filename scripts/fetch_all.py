# -*- coding: utf-8 -*-
"""全国（N0、11/23 夜）：gtfs-data.jp の一覧のうち 2026-12-09 が有効なフィードを 1 本ずつ直列に取る。
決め事：作業メモ（非公開）の追記 3。規約は docs/規約.md（第6条ア・イ：妨げない取り方）。

使い方: python3 -I scripts/fetch_all.py data/raw/gtfs-all/listing_20261123.json
- 置き場は data/raw/gtfs-all/<organization_id>__<feed_id>.zip（git の外）。zip は展開しない。
- 控えは data/raw/gtfs-all/download_log.tsv（feed・組織・URL・HTTP・バイト・sha256・取得時刻 UTC）。途中で止めても、控えにあるものは取らずに続きから。
- 熊本・高知で今日（11/23）取ったフィードは、一覧の last_published_at が取得日より前なら、手元の zip を写して取らない。
- 間は 2 秒。失敗が 5 本続いたら止める。空きが 10GB を切ったら止める。名乗りは一般の名前（プロジェクトの名前を外に送らない）。
"""
from __future__ import annotations

import csv
import datetime as dt
import hashlib
import json
import shutil
import sys
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data/raw/gtfs-all"
LOG = OUT / "download_log.tsv"
UA = "Mozilla/5.0 (compatible; data-check/0.1)"
DAY = "2026-12-09"
LICENSES = {"CC BY 4.0", "CC0 1.0", "CC BY 2.1 JP", "CC-BY"}   # 「CC-BY」は数えるときに feed_license_url で版を決める
URL = "https://api.gtfs-data.jp/v2/organizations/{org}/feeds/{feed}/files/feed.zip"
LOCAL = [ROOT / "data/raw/gtfs-kumamoto", ROOT / "data/raw/gtfs-kochi"]


def local_copy(feed: dict) -> Path | None:
    """今日取った手元の zip（熊本・高知）。一覧の公開日が取得日より後なら使わない。"""
    for d in LOCAL:
        log = d / "download_log.tsv"
        if not log.exists():
            continue
        for r in csv.reader(open(log, encoding="utf-8"), delimiter="\t"):
            if len(r) >= 5 and r[0] == feed["feed_id"] and f"/organizations/{feed['organization_id']}/" in r[1]:
                got = r[4][:10]
                p = d / f"{feed['feed_id']}.zip"
                if p.exists() and (feed.get("last_published_at") or "9") < got:
                    return p
    return None


def main() -> None:
    body = json.load(open(sys.argv[1], encoding="utf-8"))["body"]
    feeds = [x for x in body if not x.get("feed_is_discontinued")
             and (x.get("latest_feed_start_date") or "9") <= DAY <= (x.get("latest_feed_end_date") or "")
             and (x.get("feed_license") or "").strip() in LICENSES]
    OUT.mkdir(parents=True, exist_ok=True)
    done = set()
    if LOG.exists():
        for r in csv.reader(open(LOG, encoding="utf-8"), delimiter="\t"):
            if len(r) >= 4 and r[3] == "200":
                done.add((r[1], r[0]))
    print(f"対象 {len(feeds)} 本・控えにあるもの {len(done)} 本", flush=True)
    fails = 0
    n = 0
    with open(LOG, "a", encoding="utf-8", newline="") as lf:
        w = csv.writer(lf, delimiter="\t")
        for f in feeds:
            org, fid = f["organization_id"], f["feed_id"]
            if (org, fid) in done:
                continue
            free = shutil.disk_usage(OUT).free
            if free < 10 * 1024 ** 3:
                print(f"空きが {free / 1024 ** 3:.1f}GB で 10GB を切った。止める", flush=True)
                break
            dst = OUT / f"{org}__{fid}.zip"
            url = URL.format(org=org, feed=fid)
            now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            lc = local_copy(f)
            if lc:
                shutil.copyfile(lc, dst)
                data = dst.read_bytes()
                w.writerow([fid, org, url, "200", len(data), hashlib.sha256(data).hexdigest(), now, f"local:{lc.name}"])
                lf.flush()
                continue
            # 取得は curl（この Mac の python3.8 は証明書の束を持たず、11/23 の 1 回目は 5 本続けて証明書の検証で失敗して止まった）
            r = subprocess.run(["curl", "-sS", "-L", "-A", UA, "--max-time", "180", "-o", str(dst), "-w", "%{http_code}", url],
                               capture_output=True, text=True)
            code = r.stdout.strip()
            if r.returncode == 0 and code == "200":
                data = dst.read_bytes()
                w.writerow([fid, org, url, code, len(data), hashlib.sha256(data).hexdigest(), now, ""])
                fails = 0
                n += 1
                if n % 25 == 0:
                    print(f"{n} 本取った（直近 {org}/{fid} {len(data)} バイト）", flush=True)
            else:
                if dst.exists():
                    dst.unlink()
                w.writerow([fid, org, url, code or "curl", 0, "", now, (r.stderr or "").strip()[:120]])
                fails += 1
                print(f"失敗 {org}/{fid}：HTTP {code} {r.stderr.strip()[:120]}", flush=True)
                if fails >= 5:
                    print("失敗が 5 本続いた。止める", flush=True)
                    break
            lf.flush()
            time.sleep(2)
    print(f"終わり：この回に取った {n} 本", flush=True)


if __name__ == "__main__":
    main()
