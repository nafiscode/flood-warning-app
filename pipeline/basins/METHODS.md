# Where each river gauge's water comes from and where it goes

A warning zone decides who is told to evacuate. It is a hydrological object — the land that shares
an outlet — and it has to be measured as one. This module measures it.

It exists because of a mistake. On 4 December 2026 X.73 บ้านตันหยงมัส was armed for the automatic
alarm on a zone drawn as the outline of อำเภอระแงะ, the district the gauge stands in. The flow
network says the water at X.73 **leaves that district after 1.3 km** and spends the next 22 km in
Yi-ngo and Narathiwat city, neither of which the zone warned. The upstream half was right and the
downstream half was missing, and no amount of care over the levels would have found that: it is a
question about the shape of the river, not about the gauge.

Nothing here publishes anything and nothing here sets a level (safety rule 2). It proposes who an
alert should be drafted for; an admin still decides, and the generated seed marks every threshold
it writes as provisional.

## What it reads

Nothing is fetched and nothing is modelled. Everything comes off the grid the hazard module left
on disk (`hazard/hand.py`, decision 2026-10-08):

| file | what it is |
|---|---|
| `out/hazard/burned/d8_pointer.tif` | D8 flow direction, WhiteboxTools, 30 m, UTM 47N |
| `out/hazard/burned/d8_accum.tif` | cells draining through each cell |
| `out/hazard/work/dem_utm.tif` | the **unburned** FABDEM, for checking a traced path |
| `out/hazard/tambons/hazard_by_tambon_*.csv` | km² of each tambon in hazard class High or Medium |
| `out/hazard/osm/waterways_*.json` | OSM waterways, for the name of the water at an outlet |
| `supabase/seed/30_tambons.sql` | tambon outlines, via `hazard.tambons` |

The pointer and accumulation are the *burned* pair: mapped rivers were incised into the DEM before
routing, so the water follows channels that exist rather than whatever a 30 m surface guesses. The
**unburned** DEM is a separate file and is only used for checking. `burned/dem_utm.tif` is not it —
that one has the river network cut into it and reads tens of metres below sea level inside the
trenches, which is how a first version of the path check produced nonsense.

## Moving a gauge onto its channel

A published gauge position and the channel a 30 m model drains by rarely agree to a cell;
`thresholds/config.yaml` already records 1.2 km for X.44. So a gauge has to be snapped, and how it
is snapped decides every number that follows.

Taking **the cell with the most flow within a short reach** — what `thresholds/basins.snap` does,
which is right for a river mouth — is wrong for a gauge. Searched over 360 m it finds a trickle: at
X.40A, the Pattani zone's own key gauge, it returned a cell with **1 km²** behind it, because the
listed position sits 1.3 km from the river and the biggest thing within 360 m of it is a ditch.
Searched over a long reach the same rule jumps to whichever bigger river is in range.

So `flow.snap_gauge` takes the **nearest cell that is plainly on the main channel**: a cell counts
if at least `snap_main_frac` (0.3) of the largest flow in the search window passes through it, and
at least `snap_min_cells` (1000, or 0.9 km²) in absolute terms. Of those, the nearest is taken.
This is the standard Jenson snap, and it finds the channel a gauge is on without being drawn to a
bigger river nearby.

The distance moved is reported with every result, and a move over `snap_warn_m` (900 m) is listed
in the report under *"gauges whose position had to be moved a long way"*. **The drainage area of a
gauge in that list is only as good as the move.** The snap cannot tell a gauge genuinely on a side
creek from one whose coordinates are wrong, so those rows want a human eye before a zone is drawn
from them.

### How well it agrees with work already reviewed

The three zones built in October were delineated independently, through `thresholds basins`, from
hand-checked points. Where they can be compared:

| gauge | this module | `thresholds` |
|---|---:|---:|
| X.40A (Pattani at Yala) | 3,206 km² | 3,213 km² (`below_dam` + `above_dam`) |
| X.44 (U-Taphao at Hat Yai) | 1,693 km² | 1,694 km² (`above_key`) |
| X.119A (Kolok) | 771 km² | 769 km² (`above_key`) |

Three agreements inside 0.4%, from different starting points. X.73's 524 km² is identical under
both snapping rules, which is why the Bang Nara result is trusted.

## Checking a traced path is a river

Depression-breaching cuts through road and rail fill on purpose, and must: a highway embankment is
not a catchment boundary. The same cut can also join two catchments across a low divide, which
would invent a river. `basins ridge <CODE>` is the test, and it asks two things of the **unburned**
surface:

1. **Does the valley descend?** The lowest ground within 90 m of each path cell, start to end. A
   real valley on a coastal plain gives a few metres of rise against the flow — embankments. A path
   forced over a divide gives tens.
2. **What stands between this gauge and the river next door?** The highest ground on a straight
   line to it.

For X.73 the valley falls 10.5 m → 1.7 m over 23.8 km with a worst sustained climb of 5.3 m, and
the Sai Buri — the river it was assumed to be on — lies behind **190.8 m** of rising ground. Those
two numbers are why the Bang Nara answer was believed over the assumption.

## Which tambons a basin alerts

Two tests, and a tambon needs one of them **and** the flood-prone one:

- **it drains here** — at least `min_share` (0.3) of the tambon's land drains to the same outlet;
- **or the channel runs through it** — the traced flow path of one of the basin's gauges crosses it;
- **and** at least `min_flood_prone_km2` (1.0) of the tambon is in hazard class High or Medium.

The first and third are `thresholds/config.yaml`'s own `alert_tambons` values, kept identical so
that anything built here and the three October zones are judged by one rule.

The second is new, and it is the repair for a specific failure. The share test alone **drops the
town at the mouth**: a coastal tambon stretches along the shore outside the basin, so its share
falls under the bar even though the part inside is exactly the floodplain the river arrives on. On
the Bang Nara, บางนาค (23.9%) and ลำภู (23.7%) both failed it — and ลำภู has 18.9 km² of flood-prone
land, more than any other tambon in that basin. On the Sai Buri, ตะลุบัน, which is Sai Buri town,
failed it at 15.4%. The three October zones all hit this and patched it by naming whole districts
(`alert_include_districts`: 9401 Mueang Pattani, 9011 Hat Yai, 9602 and 9613 Tak Bai and Kolok).
Naming the cells the channel actually crosses is the same repair, measured instead of chosen.

Shares are counted **in grid cells, not against the basin's drawn outline**. The outline written
for the map keeps only its largest piece and fills its holes (`thresholds.basins.outline`), so a
tambon on a ragged edge can lose most of its true share to the simplification — ตันหยงลิมอ read
3.6% against the outline and 3.5% against the cells, but on a less tidy boundary the gap is wider.

## What this cannot tell you

- **Contributing area is not discharge.** The accumulation grid says how much land drains past a
  point, in cells. Turning that into m³/s needs a rating curve at the gauge, and ThaiWater
  publishes none; `gauge_section` got the channel's shape but no rating. Every area here is a
  measure of how big a river is, not of how much water is in it.
- **There is no travel time here.** Nothing in a flow-direction grid says when water arrives.
  Measuring that needs the lag between a gauge and the next one down the river, which is what
  `dam_release/travel.py` does on the Pattani from five years of gauge pairs. **The Bang Nara has
  no second gauge** — X.73 and X.73A are the only two in sub-basin 339, and X.73A is upstream — so
  a warning there can say water is coming and not when. 24 km at 0.37 m/km is very flat; a number
  would be a guess, and safety rule 8 says not to dress one up as a forecast.
- **A tidal gauge cannot be zoned from this.** ONE037, ONE038, ONE039, SLA005 and PTTEP4 trace
  almost no path: they sit in the lagoon or at the shore, where D8 over a flat tidal surface is
  meaningless. The report marks them **tidal** and they must never be zoned from these figures.
- **A basin is not a floodplain.** The catchment of a mouth includes every hillside that drains to
  the river, and a house 200 m up a slope will not flood from it. The flood-prone test is what
  keeps a zone from being a watershed map; it is a filter, not a forecast of who gets wet.
- **The tambon outlines are the database's**, so the shares are only as good as those. A tambon
  whose boundary has moved since the seed was built will be counted against the old one.

## Each gauge's warning area

The owner, 24 Dec 2026: a gauge's alarm warns **its own tambon plus the tambons its water passes
through downstream**, nothing else. `areas` proposes that list; the alarm uses it only after an
admin marks it reviewed, and until then the gauge's area is its whole zone.

1. `node scripts/export-gauge-zones.mjs` (read-only) writes `out/basins/zones.json`: each zone's
   tambons and its gauges (code, armed, position, as the database has them).
2. The gauge is snapped to its channel and its water walked down the flow pointer (`trace_gauge`).
   Only that line counts: not the land draining to it, not a side stream, no hazard raster.
3. The tambon holding the gauge's **point** is always in. Every other tambon, **inside the zone or
   not**, is in when at least `gauge_areas.min_tambon_path_km` (0.5 km, a choice for the owner to
   check) of the line lies inside it; `areas.md` marks those outside the zone.
   `gauge_areas.manual` adds extras by hand; nothing else is ever added.

A list counts as reviewed only if it holds at least one `path` row: manual rows alone never narrow
the alarm.

**PATH STOPS SHORT.** A path should end within 1 km of a configured mouth, or of the sea (ground
in no tambon at sea level or without a height). Otherwise a pit or a break in the flow grid may
have cut the list short: the gauge is flagged at the top of `areas.md`, with its distance to the
zone's mouth. The list is kept for the owner to judge. A river with no configured mouth that ends
in a lake (U-Taphao) is flagged too.

A gauge with no channel in reach, a traced path under `gauges.min_path_km` (the tidal ones) or a
point inside no tambon gets no list, is named in `areas.md`, and stays zone-wide.

Read `areas.md` with these limits in mind:

- **Left out but named:** tambons crossed for less than the cut-off, and zone tambons within 150 m
  of the line. Add as manual any that should be warned.
- Rows added or removed in the admin console are not shown.
- **Along a border or coast the line can run just outside every tambon** (the Kolok). A riverbank
  tambon beside such a stretch can be missed; the kilometres outside are given per gauge.
- A flat 30 m surface can put the line on the wrong side of a tambon boundary.

The seed `supabase/seed/66_gauge_tambons.sql` never truncates and never deletes a `manual` row
(so removing an entry from `manual` here does not remove it from the database: do that in the admin
console). Re-running an unchanged list changes no rows, so the review mark survives; a changed list
loses it. After any tambon change, delete `out/basins/tambon_grid.tif` first, or the old outlines
are used. A `db reset` picks the file up through `seed/*.sql`. **Re-run `areas` after any zone or
station change.**

## Zone ids, and a trap

A zone's id is `thresholds.seed.zone_id(basin)` — md5 of `jaga-zone-<basin>` — the same function the
three October zones use. That is not tidiness. A zone created under a hand-made id gets created a
**second time**, under a different id, the day anybody adds it to `thresholds/config.yaml` and runs
`thresholds seed`; `stations.zone_id` would still point at the first and the alarm would read
thresholds from the wrong one. The first Ra-ngae zone did carry a hand-made id
(`96050000-1111-…`), so `basins/seed.py` lists it in `SUPERSEDED` and the generated seed moves
whatever still points at it before deleting it. That block is a no-op on a database that never had
it.

A zone also needs its **key gauge** written into `system_settings.signal_feed.zones.<basin>.gauges.key`,
by ThaiWater id. `gauge_role()` reads that setting and nothing else — **the role is not
geometric**. Without the entry every gauge in the zone has role `null`, and `auto_alarm_reading()`
then grades them all on their own Warning only, so a river over its Evacuate level would publish
Warning for ever. The generated seed writes it, and only when the zone has no entry yet, so an
admin's later change is never overwritten.

## Commands

```
uv run python -m basins gauges          # every gauge -> out/basins/gauges.csv + report.md
uv run python -m basins one X.73        # one gauge, printed
uv run python -m basins basin bang_nara # a mouth's basin and the tambons it would alert
uv run python -m basins ridge X.73      # is the river next door really separate?
uv run python -m basins zone bang_nara [--write]   # the SQL seed for a zone over that basin
uv run python -m basins areas           # each gauge's warning area -> seed 66 + areas.md
```

`gauges` and `basin` read two ~500 MB rasters, so they take a few minutes and a few GB of memory.
The tambon grid is rasterised once and cached at `out/basins/tambon_grid.tif`; delete it if the
tambon seed or the working grid ever changes.

## Open, and not for this module to decide

- **`thresholds/config.yaml` and `stations.csv` disagree about where two gauges are.** X.77 by
  **24 km** (ThaiWater puts station 1095877 on คลองใหญ่ in Than To; the config says Bannang Sata)
  and X.40A by 2.3 km. The October zones used the config's points. X.77 is armed. The report lists
  both and takes neither side: it is a question for the owner.
- **Two tambons are in two basins.** จะแนะ and ดุซงญอ straddle the Bang Nara / Sai Buri divide and
  qualify for both. That is real, and a tambon in two zones is warned by either — but somebody
  should confirm that is wanted before the Sai Buri zone goes in.
