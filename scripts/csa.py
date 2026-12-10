"""Connection Scan Algorithm（前向き・逆向き）。時刻はその日の 0 時からの秒。

区間 c は (dep, arr, from, to, trip, pickup, drop, seq)。pickup は from で乗れるか、drop は to で降りられるか。
seq は便の中の順番。並べるときは必ず order_key（dep・arr・seq）を使う。同じ分に続く区間（0 分で着く）を
停留所の名前などで並べると、便の後ろの停留所から先に乗ったことになる（11/17 の突き合わせで見つけた誤り）。
徒歩の乗り換えは foot[s] = [(t, 秒), ...]（両方向に入れておく）。1 回だけ当てる（つなげて歩き続けはしない）。

病院の側の端では、乗り物と病院までの歩きの間に徒歩の乗り換えを挟まない（11/22）。病院から 500m 以内の停留所で
直接降りる・直接乗る。挟むと「病院から停留所までは直線で 500m まで」を超える（例：500m の外の中秦泉寺で降りて
290m 歩き、さらに 440m 歩いて高知赤十字病院）。前向きでは Forward.direct（降りてから歩いて着いたのを除く時刻）を、
逆向きでは病院の側の端の歩き（行きは walk_from_targets、帰りは walk_to_board）を切って使う。乗り物どうしの間の
徒歩の乗り換えは今までどおり。

乗り換えの余裕 slack は、乗り物を降りてから別の便に乗るときにだけ足す。出発地で最初に乗るときは足さない。
"""
from __future__ import annotations

from collections import defaultdict
from typing import NamedTuple

INF = 10 ** 9
NO_TRANSFER = INF   # slack にこれを渡すと乗り換えができない（乗る回数 1 回だけ。地図の「乗り換えなしで往復」、11/20）。
                    # 降りたあとの歩き（病院の側の 300m など）は今までどおり当たる。tests/test_csa.py の TestOneRide で総当たりと比べた


class Conn(NamedTuple):
    dep: int
    arr: int
    frm: str
    to: str
    trip: str
    pickup: bool = True
    drop: bool = True
    seq: int = 0


def order_key(c: Conn) -> tuple:
    return (c.dep, c.arr, c.seq)


class Forward(NamedTuple):
    arrive: dict      # 停留所に着く最も早い時刻（乗り物で着いた・歩いて着いた、余裕は含まない）
    parent: dict      # arrive を決めた区間（("conn", 乗った区間, 降りた区間) か ("foot", 元の停留所, 秒) か ("src",)）
    direct: dict      # 乗り物で降りて着いた・出発地に立っている・出発地から歩いて着いた、の最も早い時刻
                      # （降りてから歩いて着いたのを除く。病院の側の端で使う、11/22）
    dparent: dict     # direct を決めたもの（parent と同じ形。"foot" は出発地からの歩きだけ）


def forward(conns: list[Conn], sources: dict[str, int], foot: dict, slack: int,
            walk_from_sources: bool = True) -> Forward:
    """sources の停留所に、その時刻に歩いて着いて立っている。各停留所に最も早く着く時刻。conns は dep の昇順。

    walk_from_sources=False なら、出発地の隣の停留所へは歩かない（その標柱で直接乗る。家の位置からの計算で使う。
    家から 500m 以内の標柱は全部が出発地になるので、そこからさらに 300m 歩くと【仮】の最大 500m を超えるため）。
    """
    arrive: dict[str, int] = defaultdict(lambda: INF)
    ready: dict[str, int] = defaultdict(lambda: INF)   # その停留所で乗れる最も早い時刻
    parent: dict = {}
    direct: dict[str, int] = {}
    dparent: dict = {}
    for s, t in sources.items():
        if t < arrive[s]:
            arrive[s], ready[s], parent[s] = t, t, ("src",)
            direct[s], dparent[s] = t, ("src",)
    for s, t in (list(sources.items()) if walk_from_sources else ()):
        for k, w in foot.get(s, ()):
            if t + w < arrive[k]:
                arrive[k], parent[k] = t + w, ("foot", s, w)
                ready[k] = min(ready[k], t + w)
            if t + w < direct.get(k, INF):
                direct[k], dparent[k] = t + w, ("foot", s, w)
    veh: dict[str, int] = defaultdict(lambda: INF)     # 乗り物で着いた最も早い時刻
    pfoot: dict = {}   # 歩いて着いた停留所の、歩き出した所に着いた区間（道のりの復元用）
    boarded: dict[str, Conn] = {}   # 便ごとに、乗った区間
    for c in conns:
        if c.trip not in boarded:
            if not (c.pickup and ready[c.frm] <= c.dep):
                continue
            boarded[c.trip] = c
        if c.drop and c.arr < veh[c.to]:
            # 歩いて先に着いていても、乗り物で着いた所から歩き出す乗り換えは別に当てる（歩きは 1 回だけのため）
            veh[c.to] = c.arr
            if c.arr < direct.get(c.to, INF):
                direct[c.to], dparent[c.to] = c.arr, ("conn", boarded[c.trip], c)
            if c.arr < arrive[c.to]:
                arrive[c.to], parent[c.to] = c.arr, ("conn", boarded[c.trip], c)
            ready[c.to] = min(ready[c.to], c.arr + slack)
            for k, w in foot.get(c.to, ()):
                if c.arr + w < arrive[k]:
                    arrive[k], parent[k] = c.arr + w, ("foot", c.to, w)
                    pfoot[k] = ("conn", boarded[c.trip], c)
                ready[k] = min(ready[k], c.arr + w + slack)
    return Forward(dict(arrive), {**parent, **{("veh", k): v for k, v in pfoot.items()}}, direct, dparent)


def latest(conns_desc: list[Conn], targets: dict[str, int], foot: dict, slack: int,
           walk_from_targets: bool = True, walk_to_board: bool = True, walk_only: bool = True) -> dict[str, int]:
    """targets の停留所に、その時刻までに着けばよい。各停留所から乗る便の、最も遅い出発時刻。

    conns_desc は order_key の降順。返す値は「その停留所で、この時刻の便に乗れば間に合う」時刻。
    徒歩の乗り換えで隣の停留所から乗る場合は、隣で乗る時刻から歩く秒を引いた時刻（歩き出す時刻）を返す。

    端の歩きは 3 か所あり、家の側で切れるようにしてある（既定はすべて歩く＝T3・T4 の動き）。
      walk_from_targets  行き先の停留所の隣で降りて歩く（行き先の側）
      walk_to_board      出発地から隣の停留所へ歩いて乗る（出発地の側）
      walk_only          バスに乗らずに歩いて着く組（出発地が行き先か、その隣）を返す
    病院の側の端も切る（11/22）：行き（行き先＝病院の近くの停留所）は walk_from_targets=False、
    帰り（出発地＝病院の近くの停留所）は walk_to_board=False。
    バスに乗らずに隣の行き先へ歩く組（walk_only）は、どちらかの端で歩いてよければ数える（乗り物が無いので、
    病院の側の決まりにはかからない。家の側の端の歩きにあたる。T3 のまとまりの計算で前向きと合わせるため）。
    """
    need: dict[str, int] = defaultdict(lambda: -INF)   # 乗り物か歩きで、この時刻までに着いていればよい
    for s, t in targets.items():
        need[s] = max(need[s], t)
    for s, t in (list(targets.items()) if walk_from_targets else ()):
        for k, w in foot.get(s, ()):
            need[k] = max(need[k], t - w)
    board: dict[str, int] = defaultdict(lambda: -INF)  # ここで乗る便の最も遅い出発
    ok: set[str] = set()
    for c in conns_desc:
        if c.trip not in ok:
            if not (c.drop and c.arr <= need[c.to]):
                continue
            ok.add(c.trip)
        if not c.pickup or c.dep <= board[c.frm]:
            continue
        board[c.frm] = c.dep
        t = c.dep - slack          # 乗り物で着いて乗り換えるなら、この時刻までに
        if t > need[c.frm]:
            need[c.frm] = t
        for k, w in foot.get(c.frm, ()):
            if t - w > need[k]:
                need[k] = t - w
    out = dict(board)
    # 出発地から歩いて隣で乗る（1 回だけ）
    for s, t in (list(board.items()) if walk_to_board else ()):
        for k, w in foot.get(s, ()):
            if t - w > out.get(k, -INF):
                out[k] = t - w
    # 出発地がそのまま行き先の停留所か、その隣（バスに乗らずに歩いて行ける）
    for s, t in (targets.items() if walk_only else ()):
        out[s] = max(out.get(s, -INF), t)
        if walk_from_targets or walk_to_board:
            for k, w in foot.get(s, ()):
                out[k] = max(out.get(k, -INF), t - w)
    return out


def journey(fw: Forward, stop: str, direct: bool = False) -> list[tuple]:
    """forward の結果から、stop までの道のりを出発の順に返す。

    direct=True なら fw.direct[stop] の道のり（最後に降りてから歩かない。病院の側の端で使う）。
    """
    legs = []
    s = stop
    if direct:
        p = fw.dparent.get(s)
        if p is None or p[0] == "src":
            return legs
        if p[0] == "foot":   # 出発地から歩いて着いた（乗らない）
            return [("歩く", p[1], s, p[2])]
        b, e = p[1], p[2]
        legs.append(("乗る", b.frm, e.to, b.dep, e.arr, b.trip))
        s = b.frm
    while s in fw.parent:
        p = fw.parent[s]
        if p[0] == "src":
            break
        if p[0] == "foot":
            legs.append(("歩く", p[1], s, p[2]))
            pv = fw.parent.get(("veh", s))
            if pv is not None:   # 乗り物で p[1] に着いてから歩いた
                b, e = pv[1], pv[2]
                legs.append(("乗る", b.frm, e.to, b.dep, e.arr, b.trip))
                s = b.frm
            else:
                s = p[1]
        else:
            b, e = p[1], p[2]
            legs.append(("乗る", b.frm, e.to, b.dep, e.arr, b.trip))
            s = b.frm
    return legs[::-1]


class Rounds(NamedTuple):
    board: list   # board[k][s]：乗る回数 k 回まで（k＝1..K）で、s から乗る便の最も遅い出発。board[0] は空
    ptr: list     # ptr[k][s] = (乗る区間, 降りる区間, その値が決まった回)
    src: list     # src[k][x]：その回の need[x] を決めたもの。("target",)・("tfoot", 行き先, 秒)・("board", 回)・("foot", 回, 乗る停留所, 秒)


def latest_rounds(conns_desc: list[Conn], targets: dict[str, int], foot: dict, slack: int, K: int,
                  walk_from_targets: bool = True) -> Rounds:
    """latest を乗る回数で区切る。k＝1..K ごとに、乗る回数 k 回までで各停留所から乗れる最も遅い出発。

    出発地の側の歩き（latest の walk_to_board・walk_only）はしない。返す値はその停留所で乗る便の発車時刻そのもの。
    回 k の走査では、便を降りてよいかを回 k−1 の need で決める（同じ走査の中で便をつながない）ので、乗る回数が k を超えない。
    同じ出発時刻なら少ない回数の道のりを残す（board[k] は board[k−1] を引き継ぎ、より遅い便があるときだけ置き換える）。
    道のりは route() で復元する。K を十分大きくすれば latest(…, walk_to_board=False, walk_only=False) と同じ値になる。
    """
    need0, src0 = {}, {}
    for s, t in targets.items():
        if t > need0.get(s, -INF):
            need0[s], src0[s] = t, ("target",)
    if walk_from_targets:
        for s, t in targets.items():
            for k, w in foot.get(s, ()):
                if t - w > need0.get(k, -INF):
                    need0[k], src0[k] = t - w, ("tfoot", s, w)
    needs, srcs, boards, ptrs = [need0], [src0], [{}], [{}]
    for k in range(1, K + 1):
        prev_need, prev_board = needs[-1], boards[-1]
        board, ptr = dict(prev_board), dict(ptrs[-1])
        exit_conn: dict[str, Conn] = {}   # 便ごとに、降りる区間（走査で最初に見つかった＝便の中で最も後ろの、降りてよい区間）
        for c in conns_desc:
            if c.trip not in exit_conn:
                if not (c.drop and c.arr <= prev_need.get(c.to, -INF)):
                    continue
                exit_conn[c.trip] = c
            if c.pickup and c.dep > board.get(c.frm, -INF):
                board[c.frm] = c.dep
                ptr[c.frm] = (c, exit_conn[c.trip], k)
        need, src = dict(prev_need), dict(srcs[-1])
        for x, dep in board.items():
            if prev_board.get(x) == dep:
                continue   # 前の回から変わっていない（その寄与は prev_need に入っている）
            t = dep - slack
            if t > need.get(x, -INF):
                need[x], src[x] = t, ("board", k)
            for y, w in foot.get(x, ()):
                if t - w > need.get(y, -INF):
                    need[y], src[y] = t - w, ("foot", k, x, w)
        needs.append(need)
        srcs.append(src)
        boards.append(board)
        ptrs.append(ptr)
    return Rounds(boards, ptrs, srcs)


def route(r: Rounds, k: int, s: str) -> list[tuple]:
    """latest_rounds の結果から、s を board[k][s] に出る道のりを返す（journey と同じ形の区間の並び）。"""
    legs: list[tuple] = []
    x, j = s, k
    while True:
        c, e, kset = r.ptr[j][x]
        legs.append(("乗る", c.frm, e.to, c.dep, e.arr, c.trip))
        nxt = r.src[kset - 1][e.to]   # 降りてよいかは、乗った回の 1 つ前の need で決めた
        if nxt[0] == "target":
            return legs
        if nxt[0] == "tfoot":
            legs.append(("歩く", e.to, nxt[1], nxt[2]))
            return legs
        if nxt[0] == "board":
            x, j = e.to, nxt[1]
        else:
            legs.append(("歩く", e.to, nxt[2], nxt[3]))
            x, j = nxt[2], nxt[1]
