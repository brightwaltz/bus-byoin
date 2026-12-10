# -*- coding: utf-8 -*-
"""全国（11/24、決め事の追記 8）：公開元を足した後、束のフィードの組が変わる市区町村を選ぶ。
停留所の近い病院がある市区町村ごとに nation_bundle.py --pick-only を流し（並列）、今の data/work/m<5 桁>/config.json の feeds と比べる。

使い方: python3 -I scripts/nation_affected.py [並列数 8]
出力: data/work/nation/<日>/affected.json  {"changed": [...], "new": [...], "same": 数, "errors": {...}}
"""
from __future__ import annotations

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
W = ROOT / "data/work/nation/20261209"


def pick(code: str) -> tuple[str, dict | str]:
    p = subprocess.run(["python3", "-I", "scripts/nation_bundle.py", code, "--pick-only"], cwd=ROOT, capture_output=True, text=True, timeout=900)
    try:
        return code, json.loads(p.stdout.strip().splitlines()[-1])
    except Exception:
        return code, (p.stdout + p.stderr).strip()[-300:]


def main() -> None:
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 8
    cnt = json.loads((W / "count.json").read_text(encoding="utf-8"))
    codes = [c["city"] for c in cnt["cities"] if c["near"] > 0]
    changed, new, same, errs = [], [], 0, {}
    with ThreadPoolExecutor(n) as ex:
        for code, r in ex.map(pick, codes):
            if isinstance(r, str):
                errs[code] = r
                continue
            cfg = ROOT / "data/work" / f"m{code}" / "config.json"
            if not cfg.exists():
                new.append(code)
                continue
            old = json.loads(cfg.read_text(encoding="utf-8"))
            if sorted(old["feeds"]) != r["pick"] or sorted(old.get("held", [])) != sorted(r["held"]):
                changed.append({"code": code, "add": sorted(set(r["pick"]) - set(old["feeds"])), "drop": sorted(set(old["feeds"]) - set(r["pick"]))})
            else:
                same += 1
    out = {"changed": changed, "new": new, "same": same, "errors": errs}
    (W / "affected.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"市区町村 {len(codes)}：変わる {len(changed)}・新しく作る {len(new)}・同じ {same}・読めない {len(errs)}")


if __name__ == "__main__":
    main()
