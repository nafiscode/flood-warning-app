"""Which tambons a basin covers, and which of them an alert should be drafted for.

Shares are counted on the 30 m grid, not from the basin's drawn outline. That matters: the outline
written for the map keeps only the largest piece and fills its holes (thresholds/basins.outline),
so a tambon on a ragged edge can lose most of its true share to the simplification. Counting cells
is exact at the grid's own resolution.
"""

from __future__ import annotations

import csv
from pathlib import Path

import numpy as np
import rasterio


def tambon_grid(transform, crs, shape, cache: Path) -> tuple[np.ndarray, list[dict]]:
    """A uint16 grid of tambon index + 1 (0 = no tambon), and the tambons in index order.

    The outlines come from the database seed in EPSG:4326 and the working grid is UTM 47N, so they
    have to be reprojected before they are burned in - `hazard.tambons.index_raster` is that step,
    reused here rather than written again. Rasterising 377 outlines over 123 million cells takes a
    while, so the grid is cached; delete the cache if the tambon seed or the working grid changes.
    """
    from hazard import tambons as tb

    tams = tb.tambon_geometries()
    if cache.exists():
        with rasterio.open(cache) as src:
            if src.shape == shape:
                grid = src.read(1)
                if grid.any():
                    return grid, tams
        cache.unlink()

    grid = tb.index_raster(tams, str(crs), transform, shape)
    if not grid.any():
        raise SystemExit("the tambon grid came out empty - the outlines and the grid do not overlap")
    cache.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(cache, "w", driver="GTiff", height=shape[0], width=shape[1], count=1,
                       dtype=grid.dtype, crs=crs, transform=transform, nodata=0, compress="deflate",
                       tiled=True, blockxsize=512, blockysize=512, BIGTIFF="IF_SAFER") as dst:
        dst.write(grid, 1)
    return grid, tams


def flood_prone(csv_path: Path) -> dict[str, float]:
    """km2 of each tambon in the High or Medium flood-hazard class (hazard/tambons.py output)."""
    if not csv_path.exists():
        return {}
    out = {}
    with open(csv_path, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            out[r["tambon_code"]] = float(r["high_km2"]) + float(r["medium_km2"])
    return out


def shares(mask: np.ndarray, grid: np.ndarray, tams: list[dict]) -> dict[str, dict]:
    """Per tambon touched by the basin: how much of its land is inside, counted in grid cells."""
    n = len(tams) + 1
    total = np.bincount(grid.reshape(-1), minlength=n)
    inside = np.bincount(grid[mask].reshape(-1), minlength=n)
    out = {}
    for i, t in enumerate(tams, start=1):
        if inside[i] == 0 or total[i] == 0:
            continue
        out[t["code"]] = {"code": t["code"], "name_th": t["name_th"], "name_en": t["name_en"],
                          "cells": int(inside[i]), "share": float(inside[i]) / float(total[i])}
    return out


def choose(sh: dict[str, dict], prone: dict[str, float], on_path: set[str],
           min_share: float, min_prone_km2: float) -> dict[str, dict]:
    """The tambons an alert is drafted for, and why each is in or out.

    Two ways in, and both still need flood-prone land:
      share    enough of the tambon's land drains to the same outlet
      path     the river itself runs through it

    The second exists because the share test alone drops the town at the mouth: a coastal tambon
    stretches along the shore outside the basin, so its share falls under the bar even though the
    part inside is exactly the floodplain the river arrives on. The other three zones patch this by
    naming whole districts (`alert_include_districts`); naming the cells the channel crosses is the
    same repair measured rather than chosen.
    """
    out = {}
    for code, s in sh.items():
        pr = prone.get(code, 0.0)
        by_share = s["share"] >= min_share
        by_path = code in on_path
        keep = (by_share or by_path) and pr >= min_prone_km2
        reason = ("land drains here" if by_share else "") + \
                 (" and " if by_share and by_path else "") + \
                 ("the channel runs through it" if by_path else "")
        if not keep:
            reason = ("too little flood-prone land" if pr < min_prone_km2
                      else f"only {s['share'] * 100:.0f}% of its land drains here")
        out[code] = {**s, "prone_km2": pr, "keep": keep, "by_share": by_share,
                     "by_path": by_path, "reason": reason}
    return out
