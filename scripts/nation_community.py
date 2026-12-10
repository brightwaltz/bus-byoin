# -*- coding: utf-8 -*-
"""全国 N1（11/23 夜）：判定ありの市区町村で、国土数値情報のコミュニティバス（区分 3）だけが停まる停留所のうち、150m 以内に使う時刻表データの
停留所があるものを数える。決め事の物差し（民間・公営の路線バス）の外の分。状態は変えず、画面の試しの注意に添える（nation_index.py が読む）。
使い方: python3 -I scripts/nation_community.py   出力: data/work/nation/20261209/community_check.json {"<5 桁>": [停留所, 近くにあるもの]}
"""
import json, re, sys, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from nation_count import city_map, csv_zip, Grid, ABR, P11, MATCH_M

w = Path(__file__).resolve().parent.parent / "data/work/nation/20261209"
c = json.load(open(w / "count.json"))
use = {f["feed"] for f in c["feeds"] if f["use"]}
ok = {x["city"] for x in c["cities"] if x["ratio"] is not None and x["ratio"] >= 0.8 and x["near"] > 0}
stops = [(float(l.split("\t")[2]), float(l.split("\t")[3])) for l in open(w / "stops_active.tsv", encoding="utf-8") if l.split("\t")[0] in use]
sg = Grid(stops)
cmap = city_map()
tp = []
for zp in sorted(ABR.glob("mt_town_pos_pref*.csv.zip")):
    for r in csv_zip(zp):
        cc = cmap.get(r["lg_code"][:5])
        if r["rep_lat"] and cc:
            tp.append((float(r["rep_lat"]), float(r["rep_lon"]), cc[2]))
tg = Grid(tp, cell=0.02)
pt_re = re.compile(r'<gml:Point gml:id="([^"]+)">\s*<gml:pos>([\d.]+) ([\d.]+)</gml:pos>')
bs_re = re.compile(r'<ksj:BusStop gml:id="[^"]+">(.*?)</ksj:BusStop>', re.S)
loc_re = re.compile(r'<ksj:loc xlink:href="#([^"]+)"/>')
brt_re = re.compile(r"<ksj:brt>(\d)</ksj:brt>")
cnt = {}
for zp in sorted(P11.glob("P11-22_*_GML.zip")):
    z = zipfile.ZipFile(zp)
    s = z.read([n for n in z.namelist() if re.fullmatch(r"P11-22_\d\d\.xml", n.split("/")[-1])][0]).decode("utf-8")
    pts = {m.group(1): (float(m.group(2)), float(m.group(3))) for m in pt_re.finditer(s)}
    for m in bs_re.finditer(s):
        kinds = set(brt_re.findall(m.group(1)))
        if "3" not in kinds or kinds & {"1", "2"}:
            continue
        lm = loc_re.search(m.group(1))
        if not lm or lm.group(1) not in pts:
            continue
        la, lo = pts[lm.group(1)]
        t, _ = tg.nearest(la, lo)
        if not t or t[2] not in ok:
            continue
        x = cnt.setdefault(t[2], [0, 0])
        x[0] += 1
        x[1] += any(True for _ in sg.near(la, lo, MATCH_M))
names = {x["city"]: x["name"] for x in c["cities"]}
json.dump(cnt, open(w / "community_check.json", "w"))
low = sorted(((v[1] / v[0], k) for k, v in cnt.items() if v[0] >= 10), key=lambda t: t[0])
print(f"判定あり {len(ok)} のうち、コミュニティバスだけの停留所がある {len(cnt)}・そのうち 10 本以上で 50% 未満 {sum(1 for r, _ in low if r < 0.5)}")
for code in ["23425", "36383", "06426", "21341", "39301", "43505"]:
    v = cnt.get(code)
    print(code, names.get(code), v, f"{v[1]/v[0]:.0%}" if v else "")
for r, k in low[:15]:
    print(f"  {k} {names[k]} {cnt[k][1]}/{cnt[k][0]} = {r:.0%}")
