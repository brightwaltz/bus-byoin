# -*- coding: utf-8 -*-
"""全国 N1（11/23 夜）：判定を出せる市区町村（count.json で停留所の近い病院あり。11/24 の追記 7 から、そろい 80% の線では絞らない）を 1 つずつ、
束（nation_bundle.py）→ 町字の一覧（city_towns.py）→ Python の正解（city_truth.py）→ JS との突き合わせ（tests/js_day_check_city.mjs）の順に流す。
決め事：作業メモ（非公開）の追記 3〜7。

使い方: python3 -I scripts/nation_build_all.py [--only 43100,23425] [--force]
- 結果は data/work/nation/<日>/build_results.json（市区町村ごと：成否・段・時間・大きさ・突き合わせの行）。済んだものは --force が無ければ飛ばす。
- 各段の出力は data/work/m<5 桁>/build.log。
- 決め事の追記 4 の標本（熊本市・蟹江町・高知市・魚津市）と追記 7 の標本（さいたま市）・追記 8 の標本（広島市）は --stops も流す。
- 並び順は approx_by_city.json（scripts/nation_approx.py）の標柱の数の少ない順。
- 突き合わせで食い違いが 1 つでもあれば、その市区町村は「落ちた」とし、配らない（数に出す）。
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DAY = "20261209"
NAT = ROOT / "data/work/nation" / DAY
STOPS_SAMPLE = {"43100", "23425", "39201", "16204", "11100", "34100"}   # 34100 広島市は追記 8（足した公開元で束が変わる政令市で標柱が最多）


def run(cmd: list[str], log, timeout: int) -> tuple[int, str, float]:
    t0 = time.time()
    try:
        p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=timeout)
        out, code = p.stdout + p.stderr, p.returncode
    except subprocess.TimeoutExpired as e:
        out, code = f"時間切れ（{timeout} 秒）\n{(e.stdout or '')}", -9
    dt = time.time() - t0
    log.write(f"$ {' '.join(cmd)}\n{out}\n[終わり {code}・{dt:.0f} 秒]\n\n")
    log.flush()
    return code, out, dt


def main() -> None:
    args = sys.argv[1:]
    force = "--force" in args
    only = None
    if "--only" in args:
        only = set(args[args.index("--only") + 1].split(","))
    cnt = json.loads((NAT / "count.json").read_text(encoding="utf-8"))
    approx = json.loads((NAT / "approx_by_city.json").read_text(encoding="utf-8"))
    codes = [c["city"] for c in cnt["cities"] if c["near"] > 0]
    codes.sort(key=lambda k: approx.get(k, {}).get("stops", 0))
    if only:
        codes = [c for c in codes if c in only]
    res_p = NAT / "build_results.json"
    res = json.loads(res_p.read_text(encoding="utf-8")) if res_p.exists() else {}
    print(f"市区町村 {len(codes)}・済み {sum(1 for c in codes if res.get(c, {}).get('ok'))}", flush=True)
    for i, code in enumerate(codes):
        if not force and res.get(code, {}).get("ok"):
            continue
        key = f"m{code}"
        (ROOT / "data/work" / key).mkdir(parents=True, exist_ok=True)
        r = {"code": code, "ok": False, "stage": "", "sec": {}}
        with open(ROOT / "data/work" / key / "build.log", "w", encoding="utf-8") as log:
            steps = [
                ("bundle", ["python3", "-I", "scripts/nation_bundle.py", code], 3600),
                ("towns", ["python3", "-I", "scripts/city_towns.py", key], 600),
                ("truth", ["python3", "-I", "scripts/city_truth.py", key, "16"], 7200),
                ("js", ["node", "tests/js_day_check_city.mjs", key, "150"] + (["--stops"] if code in STOPS_SAMPLE else []), 7200),
            ]
            for name, cmd, to in steps:
                rc, out, dt = run(cmd, log, to)
                r["sec"][name] = round(dt, 1)
                if name == "bundle":
                    m = re.search(r"tt\.json：.*?([\d,]+) バイト", out)
                    r["tt_bytes"] = int(m.group(1).replace(",", "")) if m else None
                    m = re.search(r"選べる曜日 (\[.*?\])", out)
                    r["weekdays"] = m.group(1) if m else None
                    m = re.search(r"選べる日付（.*?）(\d+)：", out)
                    r["dates"] = int(m.group(1)) if m else None
                if name == "js":
                    r["js_lines"] = [ln.strip() for ln in out.splitlines() if "食い違い" in ln or "中央値" in ln or "同じ集合" in ln]
                    r["mismatch"] = sum(int(x) for x in re.findall(r"食い違い (\d+)", out))
                if rc != 0:
                    r["stage"] = name
                    r["error"] = out.strip().splitlines()[-1][:300] if out.strip() else f"終了コード {rc}"
                    break
            else:
                r["ok"] = r.get("mismatch", 1) == 0
                r["stage"] = "done" if r["ok"] else "js"
        res[code] = r
        res_p.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{i + 1}/{len(codes)} {code} {'通った' if r['ok'] else '落ちた（' + r['stage'] + '）'} "
              f"{sum(r['sec'].values()):.0f} 秒 tt {r.get('tt_bytes')}", flush=True)
    done = [res[c] for c in codes if c in res]
    print(f"終わり：{len(done)} 中 通った {sum(1 for r in done if r['ok'])}・落ちた {sum(1 for r in done if not r['ok'])}", flush=True)


if __name__ == "__main__":
    main()
