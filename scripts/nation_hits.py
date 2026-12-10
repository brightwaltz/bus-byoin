# -*- coding: utf-8 -*-
"""全国 N0（11/23 夜）：フィードの文の当たり（制限の語）を、同じ文ごとにまとめて人が読めるように並べる。
決め事の追記 3：当たった文は全部結果に引き、登録・利用・転載を制限する文なら外す。制限でない文なら入れる。仕分けは人が読んで決める。

使い方: python3 -I scripts/nation_hits.py [日]          → data/work/nation/<日>/hits_groups.txt（まとめた文と、そのフィード）
        python3 -I scripts/nation_hits.py [日] --write  → hits_rules.json（人が書いた仕分け：文の型 → use／why）から
                                                          feed_decisions.json を作る。型に当たらない文があれば止まる
文をまとめるときは、日付・時刻・数字・URL・メールアドレス・事業者の名前（feed_info の先頭の欄）を伏せて比べる。
"""
from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def norm(line: str) -> str:
    s = re.sub(r"https?://\S+", "<URL>", line)
    s = re.sub(r"[\w.+-]+@[\w.-]+", "<MAIL>", s)
    s = re.sub(r"\d+", "0", s)
    # feed_info の欄（カンマ区切り）のうち、制限の語のある欄だけを残す（先頭の事業者名・URL などは伏せる）
    cells = [c for c in s.split(",") if re.search("禁止|許可|許諾|登録|承認|問い合わせ|問合せ|無断|転載|商用", c)]
    return ",".join(cells).strip()


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    ymd = args[0] if args else "20261209"
    work = ROOT / "data/work/nation" / ymd
    scan = json.loads((work / "feeds_scan.json").read_text(encoding="utf-8"))
    groups = defaultdict(list)
    for r in scan:
        for h in r.get("hits", []):
            groups[norm(h["line"])].append((f"{r['org']}__{r['feed']}", h["file"], h["line"]))
    if "--write" not in sys.argv:
        out = []
        for i, (k, v) in enumerate(sorted(groups.items(), key=lambda kv: -len(kv[1]))):
            out.append(f"## 型 {i + 1}（{len({f for f, _, _ in v})} フィード）\n{k}\n  例：{v[0][2][:500]}\n  フィード：" +
                       "・".join(sorted({f for f, _, _ in v})))
        (work / "hits_groups.txt").write_text("\n\n".join(out) + "\n", encoding="utf-8")
        print(f"文の型 {len(groups)}・当たりのあるフィード {len({f for v in groups.values() for f, _, _ in v})} → {work / 'hits_groups.txt'}")
        return
    rules = json.loads((work / "hits_rules.json").read_text(encoding="utf-8"))   # [{"pattern": 正規表現, "use": bool, "why": 文}]
    dec = {}
    miss = []
    for k, v in groups.items():
        rule = next((r for r in rules if re.search(r["pattern"], k)), None)
        if not rule:
            miss.append(k)
            continue
        for f, _, _ in v:
            prev = dec.get(f)
            # 1 つのフィードに型が 2 つ以上あれば、外す方を取る
            if prev is None or (prev["use"] and not rule["use"]):
                dec[f] = {"use": rule["use"], "why": rule["why"]}
    if miss:
        print("仕分けの無い型：\n" + "\n".join(miss[:20]))
        sys.exit(1)
    (work / "feed_decisions.json").write_text(json.dumps(dec, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"仕分け {len(dec)} フィード：入れる {sum(d['use'] for d in dec.values())}・外す {sum(not d['use'] for d in dec.values())}")


if __name__ == "__main__":
    main()
