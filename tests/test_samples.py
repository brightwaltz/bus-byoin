"""見本の家（docs/見本の家.md、12/10）が規則どおりか。site/samples.js の SAMPLES_BY_CITY を、束から規則で選び直した答えと照らす。

規則（文書の写し。ここが参照の答え。台本 scripts/sample_homes.py とは別に書く）：
- 1 つ目「中心部」：市の境界の内側の標柱で、その日に乗れる発（flags の 1）を数え、同じ名前の標柱の発を足して最も多い名前。
  家の位置はその名前の標柱のうち発が最も多い標柱。同点は表の並びで先。
- 2 つ目「病院が遠い」：towns.json の代表点のうち、市の境界の内側で、500m 以内に家の側の標柱（home_stops）があるもの。
  いちばん近い病院（位置のある base.hospitals）までの距離が最も長いもの。同点は表の並びで先。
"""
import json
import math
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
BUNDLES = ["m06201", "m23100", "m24201", "m30201", "m33100", "m34100", "m36201", "m41201", "kumamoto", "m44201"]
HOME_M = 500


def dist_m(lat1, lon1, lat2, lon2):
    """site/calc.js の distM と同じ式。"""
    r = math.pi / 180
    x = (lon2 - lon1) * r * math.cos((lat1 + lat2) * r / 2)
    y = (lat2 - lat1) * r
    return 6371000 * math.sqrt(x * x + y * y)


def in_ring(lon, lat, ring):
    ok = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            ok = not ok
        j = i
    return ok


def load_samples():
    s = (SITE / "samples.js").read_text(encoding="utf-8")
    start = s.index("SAMPLES_BY_CITY")
    body = s[s.index("{", start): s.rindex("}") + 1]
    return json.loads(body)


def expected(bundle):
    d = SITE / "data" / bundle
    tt = json.loads((d / "tt.json").read_text(encoding="utf-8"))
    base = json.loads((d / "base.json").read_text(encoding="utf-8"))
    ring = json.loads((d / "city.json").read_text(encoding="utf-8"))
    towns = json.loads((d / "towns.json").read_text(encoding="utf-8"))["towns"]
    stops, c = tt["stops"], tt["conns"]
    deps = Counter()
    for k in range(0, len(c), 6):
        if c[k + 5] & 1:
            deps[c[k + 2]] += 1
    inside = [in_ring(s[2], s[1], ring) for s in stops]
    by_name = Counter()
    for i, s in enumerate(stops):
        if inside[i]:
            by_name[s[0]] += deps[i]
    best_n = max(by_name.values())
    first_name = next(s[0] for i, s in enumerate(stops) if inside[i] and by_name[s[0]] == best_n)
    poles = [i for i, s in enumerate(stops) if inside[i] and s[0] == first_name]
    pole = max(poles, key=lambda i: (deps[i], -i))
    center = {"name": first_name, "lat": stops[pole][1], "lon": stops[pole][2], "deps": best_n}

    hs = [(base["stops"][i][1], base["stops"][i][2]) for i in base["home_stops"]]
    hp = [(h["lat"], h["lon"]) for h in base["hospitals"] if h.get("lat") is not None and h.get("lon") is not None]
    far = None
    for ward, oaza, chome, kana, lat, lon in towns:
        if not in_ring(lon, lat, ring):
            continue
        if not any(dist_m(lat, lon, a, b) <= HOME_M for a, b in hs):
            continue
        m = min(dist_m(lat, lon, a, b) for a, b in hp)
        if far is None or m > far["m"]:
            far = {"name": oaza + (f"{chome}丁目" if chome else ""), "lat": lat, "lon": lon, "m": m}
    return center, far, ring


class TestSamples(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples = load_samples()

    def test_cities(self):
        self.assertEqual(sorted(self.samples), sorted(BUNDLES))
        for b in BUNDLES:
            self.assertEqual(len(self.samples[b]), 2, b)

    def test_rule(self):
        for b in BUNDLES:
            with self.subTest(b):
                center, far, ring = expected(b)
                s0, s1 = self.samples[b]
                self.assertEqual(s0["label"], f"{center['name']}（中心部）")
                self.assertAlmostEqual(s0["lat"], center["lat"], places=6)
                self.assertAlmostEqual(s0["lon"], center["lon"], places=6)
                self.assertIsNotNone(far)
                self.assertEqual(s1["label"], f"{far['name']}（病院が遠い）")
                self.assertAlmostEqual(s1["lat"], far["lat"], places=6)
                self.assertAlmostEqual(s1["lon"], far["lon"], places=6)
                for s in (s0, s1):
                    self.assertTrue(in_ring(s["lon"], s["lat"], ring), s["label"])
                    self.assertNotIn("t", s, "時刻つきの見本は作らない")


if __name__ == "__main__":
    unittest.main()
