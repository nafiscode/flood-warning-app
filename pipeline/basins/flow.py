"""The flow network on the 30 m grid: snapping a gauge to its channel, walking downstream to the
sea, and the land that drains to a point.

Everything here reads the rasters the hazard module left on disk (WhiteboxTools D8 over FABDEM,
mapped rivers burned in). Nothing is modelled and nothing is fetched.
"""

from __future__ import annotations

import math

import numpy as np
import rasterio
from rasterio.warp import transform as warp_transform

# WhiteboxTools' D8 pointer: powers of two clockwise from north-east -> (row step, column step).
# Same table as thresholds/basins.py, imported from there so there is one definition.
from thresholds.basins import STEPS

NODATA = -32768.0


def cell_area_km2(cell_m: float) -> float:
    return (cell_m * cell_m) / 1e6


def to_cell(transform, crs, lon: float, lat: float) -> tuple[int, int]:
    """Grid (row, col) of a longitude/latitude."""
    xs, ys = warp_transform("EPSG:4326", crs, [lon], [lat])
    r, c = rasterio.transform.rowcol(transform, xs[0], ys[0])
    return int(r), int(c)


def to_lonlat(transform, crs, rows, cols) -> tuple[list[float], list[float]]:
    xs, ys = rasterio.transform.xy(transform, np.asarray(rows), np.asarray(cols))
    lo, la = warp_transform(crs, "EPSG:4326", list(np.atleast_1d(xs)), list(np.atleast_1d(ys)))
    return lo, la


def snap(accum: np.ndarray, row: int, col: int, cells: int) -> tuple[int, int, float]:
    """Move a position to the cell with the most water passing through it within `cells`, and say
    how far it moved. The same rule as thresholds/basins.snap, and right for a river MOUTH, where
    the biggest thing in reach is the main stem by definition."""
    rows, cols = accum.shape
    r0, c0 = max(0, row - cells), max(0, col - cells)
    r1, c1 = min(rows, row + cells + 1), min(cols, col + cells + 1)
    win = accum[r0:r1, c0:c1]
    dr, dc = np.unravel_index(int(np.nanargmax(win)), win.shape)
    sr, sc = r0 + int(dr), c0 + int(dc)
    return sr, sc, math.hypot(sr - row, sc - col)


def snap_gauge(accum: np.ndarray, row: int, col: int, cells: int, main_frac: float,
               min_cells: int) -> dict:
    """Move a GAUGE to the nearest cell that is plainly on the main channel near it.

    `snap` - take the biggest thing in reach - is wrong for a gauge. Searched over a short reach it
    finds a trickle: at X.40A, the Pattani zone's own key gauge, 360 m of search returned a cell
    with 1 km2 draining through it, because the listed position sits 2 km from the river and the
    biggest thing within 360 m of it is a ditch. Searched over a long reach it can jump to a
    different river altogether.

    So: a cell counts as the main channel if at least `main_frac` of the window's largest flow
    passes through it (and at least `min_cells` in absolute terms), and of those the NEAREST is
    taken - the standard Jenson snap. That finds the channel a gauge is on without being drawn to
    whichever bigger river happens to be in range, and the distance moved is returned so a large
    move can be doubted rather than trusted.
    """
    rows, cols = accum.shape
    r0, c0 = max(0, row - cells), max(0, col - cells)
    r1, c1 = min(rows, row + cells + 1), min(cols, col + cells + 1)
    win = np.where(np.isfinite(accum[r0:r1, c0:c1]), accum[r0:r1, c0:c1], 0.0)
    here = float(win[row - r0, col - c0])
    biggest = float(win.max())
    thresh = max(float(min_cells), main_frac * biggest)
    rr, cc = np.nonzero(win >= thresh)
    if rr.size == 0:                      # nothing channel-like in reach: fall back, and say so
        dr, dc = np.unravel_index(int(np.argmax(win)), win.shape)
        sr, sc = r0 + int(dr), c0 + int(dc)
        return {"row": sr, "col": sc, "moved_cells": math.hypot(sr - row, sc - col),
                "how": "largest in reach (no channel found)", "at_listed_cells": here,
                "biggest_in_reach_cells": biggest}
    d2 = (rr - (row - r0)) ** 2 + (cc - (col - c0)) ** 2
    order = np.lexsort((-win[rr, cc], d2))   # nearest first; ties go to the larger flow
    i = int(order[0])
    sr, sc = r0 + int(rr[i]), c0 + int(cc[i])
    return {"row": sr, "col": sc, "moved_cells": math.hypot(sr - row, sc - col),
            "how": "nearest main channel", "at_listed_cells": here,
            "biggest_in_reach_cells": biggest}


def downstream(pointer: np.ndarray, row: int, col: int, cell_m: float,
               max_steps: int = 400_000) -> list[tuple[int, int, float]]:
    """(row, col, km from the start) down the pointers until the path leaves the grid, meets a cell
    with no pointer (the sea, or a sink), or would repeat a cell."""
    rows, cols = pointer.shape
    out = [(row, col, 0.0)]
    seen = {(row, col)}
    dist, r, c = 0.0, row, col
    for _ in range(max_steps):
        code = int(pointer[r, c])
        if code not in STEPS:
            break
        dr, dc = STEPS[code]
        nr, nc = r + dr, c + dc
        if not (0 <= nr < rows and 0 <= nc < cols) or (nr, nc) in seen:
            break
        dist += cell_m * (math.sqrt(2.0) if dr and dc else 1.0)
        r, c = nr, nc
        seen.add((r, c))
        out.append((r, c, dist / 1000.0))
    return out


def valley_floor(dem: np.ndarray, rows, cols, half: int = 3) -> np.ndarray:
    """The lowest ground within `half` cells of each path cell: the valley floor rather than
    whichever bank the path happens to sit on."""
    out = np.empty(len(rows), dtype="float64")
    for i, (r, c) in enumerate(zip(rows, cols)):
        a = dem[max(0, r - half):r + half + 1, max(0, c - half):c + half + 1]
        out[i] = np.nanmin(a) if np.isfinite(a).any() else np.nan
    return out


def worst_climb(z: np.ndarray) -> tuple[float, int]:
    """The worst sustained rise against the flow along a profile, and where it ends.

    This is the test of whether a traced path is a river or an artefact. Depression-breaching cuts
    through road and rail fill on purpose, which is right; the same cut can also join two
    catchments across a low divide, which is wrong. On the UNBURNED DEM a real valley gives a few
    metres at most (embankments on a flat plain); a path forced over a divide gives tens.
    """
    run, worst, where = 0.0, 0.0, 0
    for i in range(1, len(z)):
        d = z[i] - z[i - 1]
        if not np.isfinite(d):
            continue
        run = max(0.0, run + d)
        if run > worst:
            worst, where = run, i
    return worst, where


def ridge_between(dem: np.ndarray, transform, crs, a: tuple[float, float],
                  b: tuple[float, float], samples: int = 400, half: int = 3) -> dict:
    """The highest ground on a straight line between two places, taking the lowest cell near the
    line at each step. Used to ask whether a neighbouring river is really a separate basin."""
    xs, ys = warp_transform("EPSG:4326", crs, [a[0], b[0]], [a[1], b[1]])
    prof = []
    for t in np.linspace(0.0, 1.0, samples):
        x = xs[0] + (xs[1] - xs[0]) * t
        y = ys[0] + (ys[1] - ys[0]) * t
        r, c = rasterio.transform.rowcol(transform, x, y)
        w = dem[max(0, r - half):r + half + 1, max(0, c - half):c + half + 1]
        prof.append(np.nanmin(w) if np.isfinite(w).any() else np.nan)
    prof = np.array(prof, dtype="float64")
    km = math.hypot(xs[1] - xs[0], ys[1] - ys[0]) / 1000.0
    i = int(np.nanargmax(prof))
    return {"km": km, "profile": prof, "highest_m": float(prof[i]),
            "highest_at_km": km * i / samples}


def read_grids(pointer_path, accum_path):
    """The pointer and accumulation grids, with the transform and CRS they share."""
    with rasterio.open(pointer_path) as ps, rasterio.open(accum_path) as acs:
        if ps.shape != acs.shape:
            raise SystemExit("the pointer and accumulation grids are not the same shape")
        return ps.read(1), acs.read(1), ps.transform, ps.crs


def read_dem(path):
    """A DEM on the same grid, with nodata as NaN."""
    with rasterio.open(path) as ds:
        a = ds.read(1).astype("float32")
    return np.where(a == NODATA, np.nan, a)
