# -*- coding: utf-8 -*-
"""全国：フィードの置き場と一覧（11/24、決め事の追記 8）。GTFS データリポジトリ（data/raw/gtfs-all）と、
それ以外の公開元（data/raw/gtfs-extra、scripts/fetch_extra.sh → scripts/extra_listing.py）を同じ形で引く。

- raw_zip(鍵)：<org>__<feed>.zip の場所
- all_zips()：両方の zip
- listing()：(org, feed) → 一覧の行（gtfs-data.jp の行と同じ項目。gtfs-extra の行には source_name・source_page・credit・operator_url も）
- download_rows()：取った控え（列は gtfs-all の download_log.tsv と同じ：feed・org・url・HTTP・バイト・sha256・時刻）
"""
from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAWS = [ROOT / "data/raw/gtfs-all", ROOT / "data/raw/gtfs-extra"]
LISTINGS = [ROOT / "data/raw/gtfs-all/listing_20261203_merged.json", ROOT / "data/raw/gtfs-extra/listing_extra.json"]


def raw_zip(key: str) -> Path:
    for d in RAWS:
        p = d / f"{key}.zip"
        if p.exists():
            return p
    raise FileNotFoundError(key)


def all_zips() -> list[Path]:
    return sorted((p for d in RAWS for p in d.glob("*__*.zip")), key=lambda p: p.name)


def listing() -> dict[tuple[str, str], dict]:
    out = {}
    for p in LISTINGS:
        if p.exists():
            for x in json.loads(p.read_text(encoding="utf-8"))["body"]:
                out[(x["organization_id"], x["feed_id"])] = x
    return out


def download_rows() -> list[list[str]]:
    rows = []
    for d in RAWS:
        p = d / "download_log.tsv"
        if p.exists():
            with p.open(encoding="utf-8") as f:
                rows += [r for r in csv.reader(f, delimiter="\t")]
    return rows
