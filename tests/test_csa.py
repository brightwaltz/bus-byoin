"""手で答えの出る小さな時刻表で、CSA の境目を確かめる。python3 -m unittest discover tests"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import random  # noqa: E402

from csa import INF, NO_TRANSFER, Conn, forward, journey, latest, latest_rounds, order_key, route  # noqa: E402

M = 60
SLACK = 3 * M


def asc(cs):
    return sorted(cs, key=order_key)


def desc(cs):
    return sorted(cs, key=order_key, reverse=True)


class TestForward(unittest.TestCase):
    def test_slack_boundary(self):
        # 便 1 で B に 9:00 着。便 2 は B を 9:03 発（余裕ちょうど）、便 3 は 9:02 発（足りない）
        cs = [Conn(8 * 3600, 9 * 3600, "A", "B", "t1"),
              Conn(9 * 3600 + 3 * M, 9 * 3600 + 20 * M, "B", "C", "t2"),
              Conn(9 * 3600 + 2 * M, 9 * 3600 + 10 * M, "B", "D", "t3")]
        fw = forward(asc(cs), {"A": 8 * 3600}, {}, SLACK)
        self.assertEqual(fw.arrive["C"], 9 * 3600 + 20 * M)
        self.assertNotIn("D", {k for k, v in fw.arrive.items() if v < 10 ** 9})

    def test_no_slack_at_origin(self):
        cs = [Conn(8 * 3600, 8 * 3600 + 10 * M, "A", "B", "t1")]
        fw = forward(asc(cs), {"A": 8 * 3600}, {}, SLACK)
        self.assertEqual(fw.arrive["B"], 8 * 3600 + 10 * M)

    def test_footpath_transfer(self):
        # B で降りて B2 へ 2 分歩き、余裕 3 分で 9:05 の便に乗れる。9:04 の便には乗れない
        foot = {"B": [("B2", 2 * M)], "B2": [("B", 2 * M)]}
        cs = [Conn(8 * 3600, 9 * 3600, "A", "B", "t1"),
              Conn(9 * 3600 + 5 * M, 9 * 3600 + 30 * M, "B2", "C", "t2"),
              Conn(9 * 3600 + 4 * M, 9 * 3600 + 10 * M, "B2", "D", "t3")]
        fw = forward(asc(cs), {"A": 8 * 3600}, foot, SLACK)
        self.assertEqual(fw.arrive["C"], 9 * 3600 + 30 * M)
        self.assertEqual(fw.arrive.get("D", 10 ** 9), 10 ** 9)
        legs = journey(fw, "C")
        self.assertEqual([l[0] for l in legs], ["乗る", "歩く", "乗る"])

    def test_drop_off_not_allowed(self):
        # 便 1 は B で降りられない（drop=False）。C までは乗れる
        cs = [Conn(8 * 3600, 8 * 3600 + 10 * M, "A", "B", "t1", True, False),
              Conn(8 * 3600 + 10 * M, 8 * 3600 + 20 * M, "B", "C", "t1")]
        fw = forward(asc(cs), {"A": 8 * 3600}, {}, SLACK)
        self.assertEqual(fw.arrive.get("B", 10 ** 9), 10 ** 9)
        self.assertEqual(fw.arrive["C"], 8 * 3600 + 20 * M)

    def test_pickup_not_allowed(self):
        cs = [Conn(8 * 3600, 8 * 3600 + 10 * M, "A", "B", "t1", False, True)]
        fw = forward(asc(cs), {"A": 8 * 3600}, {}, SLACK)
        self.assertEqual(fw.arrive.get("B", 10 ** 9), 10 ** 9)

    def test_loop_trip_passes_target_twice(self):
        # 循環の便が H を 8:10 と 8:50 に通る。早い方を取る
        cs = [Conn(8 * 3600, 8 * 3600 + 10 * M, "A", "H", "loop"),
              Conn(8 * 3600 + 10 * M, 8 * 3600 + 30 * M, "H", "X", "loop"),
              Conn(8 * 3600 + 30 * M, 8 * 3600 + 50 * M, "X", "H", "loop")]
        fw = forward(asc(cs), {"A": 8 * 3600}, {}, SLACK)
        self.assertEqual(fw.arrive["H"], 8 * 3600 + 10 * M)


    def test_walk_after_vehicle_even_if_walked_there_first(self):
        # 出発地 A から K へは歩いて先に着ける。でも K→X の歩きは、K に乗り物で着いてからしか使えない（歩きは 1 回）
        foot = {"A": [("K", 5 * M)], "K": [("A", 5 * M), ("X", 2 * M)], "X": [("K", 2 * M)]}
        cs = [Conn(8 * 3600, 8 * 3600 + 30 * M, "A", "K", "t1")]
        fw = forward(asc(cs), {"A": 8 * 3600}, foot, SLACK)
        self.assertEqual(fw.arrive["K"], 8 * 3600 + 5 * M)
        self.assertEqual(fw.arrive["X"], 8 * 3600 + 32 * M)
        self.assertEqual([l[0] for l in journey(fw, "X")], ["乗る", "歩く"])


class TestSameMinute(unittest.TestCase):
    """0 分で続く区間（11/17 に高知のデータで見つけた誤り）。停留所の名前の順が便の順と逆でも正しく扱う。"""
    CS = [Conn(15 * 3600 + 9 * M, 15 * 3600 + 9 * M, "z_P", "y_Q", "t", seq=1),
          Conn(15 * 3600 + 9 * M, 15 * 3600 + 9 * M, "y_Q", "x_R", "t", seq=2),
          Conn(15 * 3600 + 9 * M, 15 * 3600 + 20 * M, "x_R", "w_S", "t", seq=3)]

    def test_forward_same_minute(self):
        fw = forward(asc(self.CS), {"z_P": 15 * 3600 + 9 * M}, {}, SLACK)
        self.assertEqual(fw.arrive["w_S"], 15 * 3600 + 20 * M)

    def test_latest_cannot_board_after_exit(self):
        # 行き先が y_Q（便の 2 番目）なら、x_R（3 番目）から乗っても着かない
        L = latest(desc(self.CS), {"y_Q": 16 * 3600}, {}, SLACK)
        self.assertIn("z_P", L)
        self.assertNotIn("x_R", L)


class TestLatest(unittest.TestCase):
    def test_latest_with_transfer(self):
        # A→B は 7:00 発・8:00 発、B→H は 8:30 発（9:00 着）。締め切り 9:00 なら A は 8:00 発（B に 8:20 着、余裕あり）
        cs = [Conn(7 * 3600, 7 * 3600 + 20 * M, "A", "B", "a1"),
              Conn(8 * 3600, 8 * 3600 + 20 * M, "A", "B", "a2"),
              Conn(8 * 3600 + 30 * M, 9 * 3600, "B", "H", "b1")]
        L = latest(desc(cs), {"H": 9 * 3600}, {}, SLACK)
        self.assertEqual(L["A"], 8 * 3600)
        self.assertEqual(L["B"], 8 * 3600 + 30 * M)
        # 締め切りが 8:59 なら間に合わない
        L2 = latest(desc(cs), {"H": 9 * 3600 - M}, {}, SLACK)
        self.assertNotIn("A", L2)

    def test_latest_slack_boundary(self):
        # A→B 8:27 着、B→H 8:30 発：余裕 3 分ちょうどで乗れる。8:28 着なら乗れない
        cs = [Conn(8 * 3600, 8 * 3600 + 27 * M, "A", "B", "a1"),
              Conn(8 * 3600 + M, 8 * 3600 + 28 * M, "C", "B", "c1"),
              Conn(8 * 3600 + 30 * M, 9 * 3600, "B", "H", "b1")]
        L = latest(desc(cs), {"H": 9 * 3600}, {}, SLACK)
        self.assertEqual(L["A"], 8 * 3600)
        self.assertNotIn("C", L)

    def test_latest_drop_off_not_allowed(self):
        cs = [Conn(8 * 3600, 8 * 3600 + 10 * M, "A", "H", "t1", True, False)]
        L = latest(desc(cs), {"H": 9 * 3600}, {}, SLACK)
        self.assertNotIn("A", L)

    def test_latest_footpath_at_origin(self):
        # A から A2 へ 4 分歩いて、A2 を 8:00 発の便に乗る → A では 7:56 に歩き出せばよい
        foot = {"A": [("A2", 4 * M)], "A2": [("A", 4 * M)]}
        cs = [Conn(8 * 3600, 8 * 3600 + 30 * M, "A2", "H", "t1")]
        L = latest(desc(cs), {"H": 9 * 3600}, foot, SLACK)
        self.assertEqual(L["A"], 8 * 3600 - 4 * M)

    def test_latest_walk_only(self):
        # 出発地 A が行き先の停留所 H の隣なら、バスに乗らずに歩いて間に合う
        foot = {"A": [("H", 4 * M)], "H": [("A", 4 * M)]}
        L = latest(desc([]), {"H": 9 * 3600}, foot, SLACK)
        self.assertEqual(L["A"], 9 * 3600 - 4 * M)

    def test_forward_and_latest_agree(self):
        cs = [Conn(7 * 3600, 7 * 3600 + 20 * M, "A", "B", "a1"),
              Conn(8 * 3600, 8 * 3600 + 20 * M, "A", "B", "a2"),
              Conn(8 * 3600 + 30 * M, 9 * 3600, "B", "H", "b1")]
        L = latest(desc(cs), {"H": 9 * 3600}, {}, SLACK)
        ok = forward(asc(cs), {"A": L["A"]}, {}, SLACK)
        self.assertLessEqual(ok.arrive["H"], 9 * 3600)
        late = forward(asc(cs), {"A": L["A"] + M}, {}, SLACK)
        self.assertGreater(late.arrive.get("H", 10 ** 9), 9 * 3600)


class TestHomeSideWalk(unittest.TestCase):
    """家の位置からの計算では、家の側の端で隣の標柱へ歩かない（11/19、家から 500m 以内の標柱は全部が出発地になるため）。"""
    FOOT = {"A": [("A2", 4 * M)], "A2": [("A", 4 * M)]}

    def test_forward_no_walk_from_sources(self):
        cs = [Conn(8 * 3600, 8 * 3600 + 30 * M, "A2", "H", "t1")]
        self.assertEqual(forward(asc(cs), {"A": 7 * 3600}, self.FOOT, SLACK).arrive["H"], 8 * 3600 + 30 * M)
        fw = forward(asc(cs), {"A": 7 * 3600}, self.FOOT, SLACK, walk_from_sources=False)
        self.assertEqual(fw.arrive.get("H", INF), INF)

    def test_forward_still_walks_between_vehicles(self):
        # 出発地の側を切っても、乗り換えの歩きは残る
        foot = {"B": [("B2", 2 * M)], "B2": [("B", 2 * M)]}
        cs = [Conn(8 * 3600, 9 * 3600, "A", "B", "t1"),
              Conn(9 * 3600 + 5 * M, 9 * 3600 + 30 * M, "B2", "C", "t2")]
        fw = forward(asc(cs), {"A": 8 * 3600}, foot, SLACK, walk_from_sources=False)
        self.assertEqual(fw.arrive["C"], 9 * 3600 + 30 * M)

    def test_latest_no_walk_to_board(self):
        cs = [Conn(8 * 3600, 8 * 3600 + 30 * M, "A2", "H", "t1")]
        L = latest(desc(cs), {"H": 9 * 3600}, self.FOOT, SLACK, walk_to_board=False)
        self.assertNotIn("A", L)
        self.assertEqual(L["A2"], 8 * 3600)

    def test_latest_no_walk_only(self):
        foot = {"A": [("H", 4 * M)], "H": [("A", 4 * M)]}
        L = latest(desc([]), {"H": 9 * 3600}, foot, SLACK, walk_only=False)
        self.assertEqual(L, {})

    def test_latest_no_walk_from_targets(self):
        # 便は行き先 H の隣の H2 で止まる。行き先の側の歩きを切ると届かない
        foot = {"H": [("H2", 2 * M)], "H2": [("H", 2 * M)]}
        cs = [Conn(8 * 3600, 8 * 3600 + 30 * M, "A", "H2", "t1")]
        self.assertEqual(latest(desc(cs), {"H": 9 * 3600}, foot, SLACK)["A"], 8 * 3600)
        self.assertNotIn("A", latest(desc(cs), {"H": 9 * 3600}, foot, SLACK, walk_from_targets=False))


class TestHospitalSideWalk(unittest.TestCase):
    """病院の側の端では、乗り物と病院までの歩きの間に徒歩の乗り換えを挟まない（11/22）。H が病院の近くの停留所、X はその外。"""
    FOOT = {"X": [("H", 5 * M)], "H": [("X", 5 * M)]}

    def test_forward_direct_excludes_walk_after_ride(self):
        # X で 8:30 に降りて歩けば H に 8:35。H に直接着く便は 8:50
        cs = [Conn(8 * 3600, 8 * 3600 + 30 * M, "A", "X", "t1"),
              Conn(8 * 3600 + 10 * M, 8 * 3600 + 50 * M, "A", "H", "t2")]
        fw = forward(asc(cs), {"A": 7 * 3600}, self.FOOT, SLACK, walk_from_sources=False)
        self.assertEqual(fw.arrive["H"], 8 * 3600 + 35 * M)
        self.assertEqual(fw.direct["H"], 8 * 3600 + 50 * M)
        self.assertEqual([(l[0], l[1], l[2]) for l in journey(fw, "H", direct=True)], [("乗る", "A", "H")])
        self.assertEqual([l[0] for l in journey(fw, "H")], ["乗る", "歩く"])

    def test_forward_direct_keeps_walk_from_sources(self):
        # 出発地から歩いて着く（乗らない）のは direct に入る（T3 のまとまりの側の歩き）
        fw = forward([], {"X": 7 * 3600}, self.FOOT, SLACK)
        self.assertEqual(fw.direct["H"], 7 * 3600 + 5 * M)
        self.assertEqual(journey(fw, "H", direct=True), [("歩く", "X", "H", 5 * M)])
        self.assertNotIn("H", forward([], {"X": 7 * 3600}, self.FOOT, SLACK, walk_from_sources=False).direct)

    def test_forward_direct_keeps_walk_between_vehicles(self):
        foot = {"B": [("B2", 2 * M)], "B2": [("B", 2 * M)]}
        cs = [Conn(8 * 3600, 9 * 3600, "A", "B", "t1"),
              Conn(9 * 3600 + 5 * M, 9 * 3600 + 30 * M, "B2", "H", "t2")]
        fw = forward(asc(cs), {"A": 8 * 3600}, foot, SLACK, walk_from_sources=False)
        self.assertEqual(fw.direct["H"], 9 * 3600 + 30 * M)
        self.assertEqual([l[0] for l in journey(fw, "H", direct=True)], ["乗る", "歩く", "乗る"])

    def test_latest_walk_only_follows_either_end(self):
        # バスに乗らずに歩くだけの組は、どちらかの端で歩いてよければ数える
        L = latest(desc([]), {"H": 9 * 3600}, self.FOOT, SLACK, walk_from_targets=False)
        self.assertEqual(L["X"], 9 * 3600 - 5 * M)
        L = latest(desc([]), {"H": 9 * 3600}, self.FOOT, SLACK, walk_from_targets=False, walk_to_board=False)
        self.assertEqual(L, {"H": 9 * 3600})

    def test_random_forward_direct_and_latest_agree(self):
        # 逆向き（行き先の側の歩きなし）で出た最も遅い出発に出れば、前向きの direct で締め切りに間に合い、1 分後では間に合わない
        for seed in range(60):
            stops, cs, foot = random_timetable(seed)
            targets = {"S0": 12 * 3600, "S1": 11 * 3600}
            L = latest(desc(cs), targets, foot, SLACK, walk_from_targets=False, walk_to_board=False, walk_only=False)

            def reach(s, t):
                fw = forward(asc(cs), {s: t}, foot, SLACK, walk_from_sources=False)
                return any(fw.dparent.get(x, ("src",)) != ("src",) and fw.direct[x] <= lim for x, lim in targets.items())
            for s in stops:
                if s in targets:
                    continue
                if s in L:
                    self.assertTrue(reach(s, L[s]), f"seed {seed} {s}")
                    self.assertFalse(reach(s, L[s] + M), f"seed {seed} {s}")
                else:
                    self.assertFalse(reach(s, 0), f"seed {seed} {s}")


def random_timetable(seed: int, n_stops: int = 9, n_trips: int = 40):
    rnd = random.Random(seed)
    stops = [f"S{i}" for i in range(n_stops)]
    cs = []
    for t in range(n_trips):
        path = rnd.sample(stops, rnd.randint(2, 5))
        clock = rnd.randint(6 * 60, 11 * 60) * M
        for i, (a, b) in enumerate(zip(path, path[1:])):
            dep = clock
            clock += rnd.choice([0, 3, 7, 12]) * M
            cs.append(Conn(dep, clock, a, b, f"t{t}", rnd.random() > 0.1, rnd.random() > 0.1, i + 1))
    foot = {}
    for _ in range(4):
        a, b = rnd.sample(stops, 2)
        w = rnd.randint(1, 6) * M
        foot.setdefault(a, []).append((b, w))
        foot.setdefault(b, []).append((a, w))
    return stops, cs, foot


class TestRounds(unittest.TestCase):
    """乗る回数で区切った latest（画面に出す道のりは乗り換えの少ないものを選ぶため、11/19）。"""
    # 直通は 7:30 発（8:50 着）。乗り換え 1 回なら 8:00 発（B で 8:20 着、8:30 発で H に 8:55 着）。締め切り 9:00
    CS = [Conn(7 * 3600 + 30 * M, 8 * 3600 + 50 * M, "A", "H", "direct"),
          Conn(8 * 3600, 8 * 3600 + 20 * M, "A", "B", "a1"),
          Conn(8 * 3600 + 30 * M, 8 * 3600 + 55 * M, "B", "H", "b1")]

    def test_pareto_by_vehicles(self):
        r = latest_rounds(desc(self.CS), {"H": 9 * 3600}, {}, SLACK, 3)
        self.assertEqual(r.board[1]["A"], 7 * 3600 + 30 * M)
        self.assertEqual(r.board[2]["A"], 8 * 3600)
        self.assertEqual(r.board[3]["A"], 8 * 3600)
        self.assertEqual([l[0] for l in route(r, 1, "A")], ["乗る"])
        self.assertEqual([(l[1], l[2]) for l in route(r, 2, "A")], [("A", "B"), ("B", "H")])

    def test_same_departure_keeps_fewer_vehicles(self):
        # 8:00 発の直通もあれば、回 2 でも直通を残す
        cs = self.CS + [Conn(8 * 3600, 8 * 3600 + 58 * M, "A", "H", "direct2")]
        r = latest_rounds(desc(cs), {"H": 9 * 3600}, {}, SLACK, 3)
        self.assertEqual(r.board[1]["A"], 8 * 3600)
        self.assertEqual(len(route(r, 3, "A")), 1)

    def test_walk_between_vehicles_in_route(self):
        foot = {"B": [("B2", 2 * M)], "B2": [("B", 2 * M)]}
        cs = [Conn(8 * 3600, 8 * 3600 + 20 * M, "A", "B", "a1"),
              Conn(8 * 3600 + 25 * M, 8 * 3600 + 55 * M, "B2", "H", "b1")]
        r = latest_rounds(desc(cs), {"H": 9 * 3600}, foot, SLACK, 2)
        self.assertNotIn("A", r.board[1])
        self.assertEqual([l[0] for l in route(r, 2, "A")], ["乗る", "歩く", "乗る"])

    def test_random_timetables(self):
        # 回数を十分にとれば latest（出発地の側の歩きなし）と同じ。道のりは時刻の順・余裕・回数・締め切りを守る
        for seed in range(60):
            stops, cs, foot = random_timetable(seed)
            targets = {"S0": 12 * 3600, "S1": 11 * 3600}
            L = latest(desc(cs), targets, foot, SLACK, walk_to_board=False, walk_only=False)
            r = latest_rounds(desc(cs), targets, foot, SLACK, 12)
            self.assertEqual({s: t for s, t in r.board[12].items()}, L, f"seed {seed}")
            for k in range(1, 13):
                for s, dep in r.board[k].items():
                    legs = route(r, k, s)
                    rides = [l for l in legs if l[0] == "乗る"]
                    self.assertLessEqual(len(rides), k)
                    self.assertEqual(legs[0][3], dep)
                    clock, here = None, s
                    for l in legs:
                        if l[0] == "乗る":
                            self.assertEqual(l[1], here)
                            if clock is not None:
                                self.assertGreaterEqual(l[3], clock + SLACK, f"seed {seed} {s} k={k}")
                            clock, here = l[4], l[2]
                        else:
                            self.assertEqual(l[1], here)
                            clock, here = clock + l[3], l[2]
                    self.assertIn(here, targets)
                    self.assertLessEqual(clock, targets[here], f"seed {seed} {s} k={k}")
                    # 乗った区間が時刻表にある（同じ便で、乗る所から降りる所まで続いている）
                    for l in rides:
                        seg = sorted((c for c in cs if c.trip == l[5]), key=lambda c: c.seq)
                        i = next(i for i, c in enumerate(seg) if c.frm == l[1] and c.dep == l[3])
                        j = next(j for j, c in enumerate(seg) if j >= i and c.to == l[2] and c.arr == l[4])
                        self.assertTrue(seg[i].pickup and seg[j].drop)


def one_ride_brute(cs, s, t0, foot):
    """総当たり：s で t0 以後に 1 本だけ乗って（同じ便のまま乗り続けてよい）、各停留所に最も早く着く時刻。降りたら 1 回歩いてよい。"""
    best = {}
    trips = {}
    for c in cs:
        trips.setdefault(c.trip, []).append(c)
    for seg in trips.values():
        seg.sort(key=order_key)
        on = False
        for c in seg:
            if not on and c.frm == s and c.pickup and c.dep >= t0:
                on = True
            if on and c.drop:
                best[c.to] = min(best.get(c.to, INF), c.arr)
                for k, w in foot.get(c.to, ()):
                    best[k] = min(best.get(k, INF), c.arr + w)
    best.pop(s, None)
    return best


def one_ride_latest_brute(cs, targets, foot, walk_to_board):
    """総当たり：1 本だけ乗って targets に締め切りまでに着く、各停留所で乗る便の最も遅い発（walk_to_board なら隣から歩いて乗る）。"""
    board = {}
    trips = {}
    for c in cs:
        trips.setdefault(c.trip, []).append(c)
    for seg in trips.values():
        seg.sort(key=order_key)
        for i, c in enumerate(seg):
            if c.pickup and any(e.drop and e.to in targets and e.arr <= targets[e.to] for e in seg[i:]):
                board[c.frm] = max(board.get(c.frm, -INF), c.dep)
    out = dict(board)
    if walk_to_board:
        for y, t in board.items():
            for k, w in foot.get(y, ()):
                out[k] = max(out.get(k, -INF), t - w)
    return out


class TestOneRide(unittest.TestCase):
    """乗り換えなし（slack に NO_TRANSFER を渡す、11/20）。地図の「乗り換えなしで往復」の a1・d1 に使う。"""
    # 直通は 7:30 発（8:50 着）。乗り換えれば 8:00 発で 8:55 着
    CS = TestRounds.CS

    def test_forward_one_ride(self):
        fw = forward(asc(self.CS), {"A": 7 * 3600}, {}, NO_TRANSFER, walk_from_sources=False)
        self.assertEqual(fw.arrive["H"], 8 * 3600 + 50 * M)
        fw = forward(asc(self.CS), {"A": 7 * 3600 + 31 * M}, {}, NO_TRANSFER, walk_from_sources=False)
        self.assertEqual(fw.arrive.get("H", INF), INF)      # 直通を逃すと、乗り換えないと着かない
        self.assertEqual(forward(asc(self.CS), {"A": 7 * 3600 + 31 * M}, {}, SLACK).arrive["H"], 8 * 3600 + 55 * M)

    def test_latest_one_ride(self):
        L = latest(desc(self.CS), {"H": 9 * 3600}, {}, NO_TRANSFER, walk_to_board=False, walk_only=False)
        self.assertEqual(L["A"], 7 * 3600 + 30 * M)

    def test_walk_after_ride_still_counts(self):
        # 降りてから 1 回歩くのは乗り換えではない（病院の側の 300m）
        foot = {"B": [("H", 4 * M)], "H": [("B", 4 * M)]}
        cs = [Conn(8 * 3600, 8 * 3600 + 20 * M, "A", "B", "t1")]
        fw = forward(asc(cs), {"A": 0}, foot, NO_TRANSFER, walk_from_sources=False)
        self.assertEqual(fw.arrive["H"], 8 * 3600 + 24 * M)

    def test_random_timetables(self):
        for seed in range(60):
            stops, cs, foot = random_timetable(seed)
            for s in stops[:4]:
                fw = forward(asc(cs), {s: 7 * 3600}, foot, NO_TRANSFER, walk_from_sources=False)
                got = {k: v for k, v in fw.arrive.items() if v < INF and fw.parent.get(k) != ("src",)}
                self.assertEqual(got, one_ride_brute(cs, s, 7 * 3600, foot), f"seed {seed} {s}")
            targets = {"S0": 12 * 3600, "S1": 11 * 3600}
            for wtb in (True, False):
                L = latest(desc(cs), targets, foot, NO_TRANSFER, walk_from_targets=False, walk_to_board=wtb, walk_only=False)
                self.assertEqual(L, one_ride_latest_brute(cs, targets, foot, wtb), f"seed {seed} wtb={wtb}")
            # 乗る回数で区切った latest の 1 回目とも同じ
            r = latest_rounds(desc(cs), targets, foot, SLACK, 1, walk_from_targets=False)
            L = latest(desc(cs), targets, foot, NO_TRANSFER, walk_from_targets=False, walk_to_board=False, walk_only=False)
            self.assertEqual(r.board[1], L, f"seed {seed}")


if __name__ == "__main__":
    unittest.main()
