"""The flow-network arithmetic behind a warning zone. Offline: no rasters on disk, no network."""

from __future__ import annotations

import numpy as np

from basins import flow, pick


# --------------------------------------------------------------------------- snapping a gauge

def test_snap_gauge_takes_the_nearest_main_channel_not_the_biggest_in_reach():
    """The failure this rule exists for: a trickle beside the gauge and the real river 6 cells off.

    `flow.snap` (biggest in reach) is fine at a river mouth. At a gauge, over a short search, it
    finds whatever ditch is closest - which is how X.40A, the Pattani zone's own key gauge, came
    out with 1 km2 behind it.
    """
    accum = np.full((21, 21), 5.0, "float32")
    accum[10, 11] = 2_000.0            # a ditch one cell east of the listed position
    accum[9:12, 16] = 900_000.0        # the main stem, six cells east: a channel, not one cell
    accum[10, 16] = 1_000_000.0        # most of it passes the cell level with the gauge

    big = flow.snap(accum, 10, 10, 8)
    assert (big[0], big[1]) == (10, 16)          # biggest in reach: the main stem, by luck

    near = flow.snap_gauge(accum, 10, 10, 8, main_frac=0.3, min_cells=1000)
    assert (near["row"], near["col"]) == (10, 16)
    assert near["how"] == "nearest main channel"
    # the ditch is nearer, but 2,000 is well under 30% of a million, so it is not the channel
    assert near["at_listed_cells"] == 5.0


def test_snap_gauge_is_not_dragged_to_a_bigger_river_next_door():
    """The opposite failure: a gauge genuinely on a modest channel, with a huge river in range.

    Both are channels by the fraction test, so the NEAREST wins - which is the point of snapping
    to the nearest rather than the largest.
    """
    accum = np.full((41, 41), 2.0, "float32")
    accum[20, 18:23] = 500_000.0       # the channel the gauge is on, two cells away
    accum[20, 38] = 1_000_000.0        # a bigger river, eighteen cells away
    s = flow.snap_gauge(accum, 20, 20, 25, main_frac=0.3, min_cells=1000)
    assert s["col"] == 20 and s["moved_cells"] == 0.0
    assert s["biggest_in_reach_cells"] == 1_000_000.0


def test_snap_gauge_says_so_when_there_is_no_channel_at_all():
    accum = np.full((11, 11), 3.0, "float32")
    accum[5, 7] = 9.0
    s = flow.snap_gauge(accum, 5, 5, 4, main_frac=0.3, min_cells=1000)
    assert s["how"].startswith("largest in reach")
    assert (s["row"], s["col"]) == (5, 7)


# --------------------------------------------------------------------------- walking downstream

def test_downstream_follows_the_pointers_and_measures_the_distance():
    p = np.zeros((5, 6), "int16")
    p[2, 0:4] = 2        # east along row 2
    p[2, 4] = 4          # then south-east, a diagonal step
    path = flow.downstream(p, 2, 0, cell_m=30.0)
    assert [(r, c) for r, c, _ in path] == [(2, 0), (2, 1), (2, 2), (2, 3), (2, 4), (3, 5)]
    assert path[4][2] == 0.12                                   # four 30 m steps, in km
    assert round(path[-1][2], 5) == round((4 * 30 + 30 * 2 ** 0.5) / 1000, 5)


def test_downstream_stops_at_the_sea_and_never_loops():
    p = np.zeros((3, 3), "int16")        # 0 everywhere: no pointer, so the path ends at once
    assert len(flow.downstream(p, 1, 1, 30.0)) == 1
    loop = np.array([[2, 8], [128, 32]], "int16")   # east, south, west, north: a 2x2 ring
    assert len(flow.downstream(loop, 0, 0, 30.0)) == 4


# --------------------------------------------------------------------------- is it a real valley

def test_worst_climb_is_small_down_a_valley_and_large_over_a_divide():
    valley = np.array([10.0, 9.0, 8.0, 8.4, 7.0, 6.0, 5.0])      # one 0.4 m bump
    climb, where = flow.worst_climb(valley)
    assert round(climb, 2) == 0.40 and where == 3

    over_a_divide = np.array([10.0, 12.0, 25.0, 40.0, 20.0, 5.0])
    climb2, _ = flow.worst_climb(over_a_divide)
    assert climb2 == 30.0

    # a run of rises adds up, and a fall in between resets only as far as zero
    assert flow.worst_climb(np.array([0.0, 1.0, 2.0, 1.5, 3.0]))[0] == 3.0


def test_worst_climb_ignores_gaps_in_the_dem():
    z = np.array([10.0, np.nan, 9.0, 9.5, 8.0])
    climb, _ = flow.worst_climb(z)
    assert round(climb, 2) == 0.50


# --------------------------------------------------------------------------- counting the shares

def test_shares_are_counted_in_cells_per_tambon():
    grid = np.array([[1, 1, 2], [1, 2, 2], [0, 2, 2]], "uint16")
    mask = np.array([[True, True, True], [False, True, False], [False, False, False]])
    tams = [{"code": "960101", "name_th": "ก", "name_en": "a"},
            {"code": "960102", "name_th": "ข", "name_en": "b"}]
    sh = pick.shares(mask, grid, tams)
    assert sh["960101"]["cells"] == 2 and round(sh["960101"]["share"], 3) == round(2 / 3, 3)
    assert sh["960102"]["cells"] == 2 and round(sh["960102"]["share"], 3) == 0.4
    # a tambon the basin does not touch is absent, not zero
    assert set(sh) == {"960101", "960102"}


def test_choose_keeps_the_town_the_channel_runs_through():
    """The repair this rule exists for.

    On the Bang Nara, บางนาค (23.9%) and ลำภู (23.7%) both fail the 30% share test, because a
    coastal tambon stretches along the shore outside the basin - yet ลำภู has more flood-prone land
    than any other tambon in that basin, and the river arrives on it.
    """
    sh = {
        "960508": {"code": "960508", "name_th": "a", "name_en": "a", "cells": 9, "share": 1.0},
        "960102": {"code": "960102", "name_th": "b", "name_en": "b", "cells": 2, "share": 0.237},
        "960403": {"code": "960403", "name_th": "c", "name_en": "c", "cells": 1, "share": 0.162},
        "960999": {"code": "960999", "name_th": "d", "name_en": "d", "cells": 9, "share": 1.0},
    }
    prone = {"960508": 4.9, "960102": 18.9, "960403": 3.3, "960999": 0.2}
    got = pick.choose(sh, prone, on_path={"960102"}, min_share=0.3, min_prone_km2=1.0)

    assert got["960508"]["keep"] and got["960508"]["by_share"]
    assert got["960102"]["keep"] and got["960102"]["by_path"] and not got["960102"]["by_share"]
    assert got["960102"]["reason"] == "the channel runs through it"
    assert not got["960403"]["keep"]                      # neither test
    assert not got["960999"]["keep"]                      # drains here, but almost no flood-prone land
    assert got["960999"]["reason"] == "too little flood-prone land"


def test_choose_needs_flood_prone_land_even_on_the_channel():
    """The path rule is a way past the share test, never past the flood-prone one: it must not
    turn a zone into a watershed map."""
    sh = {"960101": {"code": "960101", "name_th": "a", "name_en": "a", "cells": 1, "share": 0.05}}
    got = pick.choose(sh, {"960101": 0.4}, on_path={"960101"}, min_share=0.3, min_prone_km2=1.0)
    assert not got["960101"]["keep"]
