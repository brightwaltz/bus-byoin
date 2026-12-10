"""4 分の 1 地域メッシュ（JIS X 0410）の番号の付け方を確かめる。python3 -m unittest discover tests"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from area_tables import mesh_center, mesh_code, mesh_ij  # noqa: E402


def code(lat, lon):
    return mesh_code(*mesh_ij(lat, lon))


class TestMesh(unittest.TestCase):
    def test_first_mesh(self):
        # 1 次：緯度×1.5 の整数部 2 桁＋経度−100 の整数部 2 桁。高知市は 5033
        self.assertEqual(code(33.5597, 133.5311)[:4], "5033")
        self.assertEqual(len(code(33.5597, 133.5311)), 10)

    def test_second_third(self):
        # 1 次の南西の角のすぐ北東は 2 次 00・3 次 00・2 分の 1 は 1・4 分の 1 は 1
        self.assertEqual(code(33 + 1 / 3 + 1e-6, 133 + 1e-6), "5033000011")
        # 1 次の北東の角のすぐ南西は 2 次 77・3 次 99・2 分の 1 は 4・4 分の 1 は 4
        self.assertEqual(code(34 - 1e-6, 134 - 1e-6), "5033779944")

    def test_quadrants(self):
        # 3 次（緯度 30 秒×経度 45 秒）の中の 2 分の 1：南西 1・南東 2・北西 3・北東 4。4 分の 1 も同じ並び
        lat0, lon0 = 33 + 1 / 3, 133.0
        d_lat, d_lon = 30 / 3600, 45 / 3600
        for (fy, fx), (h, q) in {(0.1, 0.1): ("1", "1"), (0.1, 0.6): ("2", "1"), (0.6, 0.1): ("3", "1"),
                                 (0.6, 0.6): ("4", "1"), (0.4, 0.4): ("1", "4"), (0.3, 0.1): ("1", "3"),
                                 (0.1, 0.3): ("1", "2")}.items():
            c = code(lat0 + fy * d_lat, lon0 + fx * d_lon)
            self.assertEqual(c[8:], h + q, (fy, fx, c))

    def test_center_roundtrip(self):
        for lat, lon in ((33.5597, 133.5311), (33.4801, 133.3999), (33.70, 133.62)):
            i, j = mesh_ij(lat, lon)
            clat, clon = mesh_center(i, j)
            self.assertEqual(mesh_code(*mesh_ij(clat, clon)), mesh_code(i, j))
            self.assertLess(abs(clat - lat), 7.5 / 3600)
            self.assertLess(abs(clon - lon), 11.25 / 3600)


if __name__ == "__main__":
    unittest.main()


class CodeInverse(unittest.TestCase):
    def test_code_ij_roundtrip(self):
        from area_tables import code_ij, mesh_code, mesh_ij
        for lat, lon in [(33.559394, 133.543262), (33.634663, 133.528699), (33.50, 133.47), (33.3334, 133.0001), (33.9999, 133.9999)]:
            ij = mesh_ij(lat, lon)
            self.assertEqual(code_ij(mesh_code(*ij)), ij)
        self.assertEqual(mesh_code(*code_ij("5033000822")), "5033000822")
