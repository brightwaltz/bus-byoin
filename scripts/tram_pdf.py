"""とさでんの電停別時刻表（PDF、A3 横・左半分が平日）から、平日の時刻を読む。T4 の照合用。

使い方: python3 scripts/tram_pdf.py data/raw/timetable/tram/harimaya.pdf
ページごとに {"title": 電停名と乗り場, "dest": 方面, "times": [分, ...]} を返す。
読み方：時の数字は左端（幅の 4% より左）。分の数字は、その時の数字の少し下（y＋5〜＋26。下の凡例の「00」を拾わないため）の、
左半分（幅の半分より左）の数字。電停によって A3 横と A4 縦の版があるので、位置はページの幅に合わせる。
"""
from __future__ import annotations

import html
import re
import subprocess
import sys


def words(pdf: str, page: int) -> list[tuple[float, float, str]]:
    out = subprocess.run(["pdftotext", "-bbox", "-f", str(page), "-l", str(page), pdf, "/dev/stdout"],
                         capture_output=True, text=True).stdout
    return [(float(x), float(y), html.unescape(t)) for x, y, t in
            re.findall(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="[\d.]+">(.*?)</word>', out)]


def read(pdf: str) -> list[dict]:
    n = int(re.search(r"Pages:\s+(\d+)", subprocess.run(["pdfinfo", pdf], capture_output=True, text=True).stdout).group(1))
    info = subprocess.run(["pdfinfo", "-f", "1", "-l", str(n), pdf], capture_output=True, text=True).stdout
    widths = {int(a): float(b) for a, b in re.findall(r"Page\s+(\d+) size:\s+([\d.]+)", info)}
    pages = []
    for p in range(1, n + 1):
        ws = words(pdf, p)
        W = widths.get(p, 1190.4)
        title = " ".join(t for x, y, t in ws if y < 30 and 0.3 * W < x < 0.6 * W)
        dest = " ".join(t for x, y, t in ws if 40 < y < 90 and x < 0.4 * W)
        hours = sorted((y, int(t)) for x, y, t in ws if x < 0.04 * W and t.isdigit() and 4 <= int(t) <= 24)
        times = []
        for i, (hy, h) in enumerate(hours):
            ny = hours[i + 1][0] if i + 1 < len(hours) else 10 ** 9
            for x, y, t in ws:
                m = re.sub(r"\D", "", t)
                if 0.042 * W < x < W / 2 and hy + 5 < y < min(hy + 26, ny + 5) and m and len(m) <= 2 and int(m) < 60:
                    times.append(h * 60 + int(m))
        pages.append({"page": p, "title": title, "dest": dest, "times": sorted(set(times))})
    return pages


if __name__ == "__main__":
    for pg in read(sys.argv[1]):
        print(pg["page"], pg["title"], "|", pg["dest"], "|", len(pg["times"]),
              " ".join(f"{t // 60}:{t % 60:02d}" for t in pg["times"][:40]))
