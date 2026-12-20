# Per-gauge warning areas for the automated alarm

Status: design for the owner's review. Nothing here is built.

## Why

The automated alarm warns the whole basin zone whichever gauge fires (`auto_alarm_publish()`
reads `warning_zone_tambons` for the gauge's zone). Two Watches from PAT002 (19 and 20 Dec 2026)
each went to all 76 Pattani tambons, about 40 of them upstream of the gauge, as far as Betong.
A false alarm on that scale costs trust. While such an alert stands, another gauge in the zone
reaching the same level also publishes nothing.

PAT002 was unticked on 20 Dec (it appears to sit in the pool of the Pattani barrage). That
treats one gauge; the area rule affects all five zones.

## Goals

- A gauge warns the places its water can affect: its own tambon, downstream, and the floodplain
  beside that stretch.
- One gauge's alert never silences another gauge's alert for places it did not cover.
- No tambon loses automatic warning without the owner having seen it on a list first.

Not goals: travel-time forecasts, changing any threshold, changing the manual alert console,
changing what rain, forecasts or the dam do (advisory only, safety rule 2).

Anti-goal: an area so tight that a flooded tambon is left out. When in doubt, include it.

## Approaches

1. **A reviewed list of tambons per gauge (recommended).** Generated from the flow network,
   checked by the owner on a map, stored in the database. Predictable and easy to correct by
   hand. It must be regenerated when gauges or zones change.
2. **Work the area out at alarm time** from river distances along the zone. No list to maintain,
   but hard to review, and the database has no flow network.
3. **Keep zone-wide areas and only disarm noisy gauges.** No code. Upstream areas are still
   warned by every gauge that is left.

## Design (approach 1)

### Which tambons a gauge covers

1. **Path:** every tambon of the gauge's zone that the gauge's water passes through
   (`pipeline/basins`, already traced for each gauge).
2. **Beside the path:** zone tambons with at least 1 km² in flood-hazard class High or Medium
   on floodplain that the river floods, or whose local side streams join it, **at or below** the
   gauge. Land that only drains down to the gauge from upstream does not count.
3. **Gauge's own floodplain:** neighbouring tambons just upstream on the same flat floodplain are
   included where their flood-prone land is level with or below the gauge's.
4. **Added by hand:** the Pattani delta distributaries (the flow network gives each cell one
   direction, so it cannot find them), and any backwater from a barrage, tide or confluence.
   For gauges below Bang Lang, the tambons in `dam_tambons` downstream of the gauge are proposed
   for review.

Rule 2 is essential. With the path alone, 102 of the 208 tambons in the five zones would be on
no armed gauge's path (20 Dec, 27 gauges; Pattani 30 of 76, Sai Buri 30 of 60, U-Taphao 18 of
30, Kolok 17 of 26, Bang Nara 7 of 16). Many of those are floodplain beside a river, for
example delta tambons in Mueang Pattani and Nong Chik.

### Data

`gauge_tambons(station_id, tambon_code, reason)` with `reason` one of `path`, `floodplain`,
`backwater`, `manual`, and a per-gauge "reviewed" mark. RLS on; admins write, the alarm reads.
Seeded by a new seed file that never removes a `manual` row. `pipeline/basins` gains a command
that writes the seed and a per-gauge map and list for review; it refuses to write if the hazard
rasters are missing.

### Alarm behaviour

- **Area:** the gauge's rows, only once the list is marked reviewed. Otherwise the whole zone,
  with a warning in the admin console. This covers a new or moved gauge, a part-built list, and
  tidal gauges with no traced path.
- **Covered:** a tambon is covered at a level when any real alert (automatic, a person's or a
  dam's) issued in the last 48 hours is in force on it at that level or higher. In drill mode a
  drill in force counts too, as now (decision 14 Dec). Skip a new alert only if **every** tambon
  of its area is covered; otherwise publish to the whole area.
- **Everything now keyed by zone is keyed by area instead:** the 12-hour quiet test (same
  gauge), replacing a held draft (same gauge only), "a person acted meanwhile" (their alerts must
  cover the whole area), and the supersede chain.
- **Superseding:** as now for lower levels wholly inside the new area (including a person's,
  while `chain_human` is on). At the same level, supersede only **automatic** alerts wholly
  inside it.
- **All-clear:** goes to the tambons of the alert it answers, and is held while any of them
  - has another alert in force at Watch or higher, from any source; or
  - is in the area of another armed gauge still within 0.3 m of, or above, its Watch line (the
    line the alarm itself grades that gauge on), or of a gauge whose alert it superseded.
  It is checked again when a held draft comes due. It is also still subject to the rain hold.
- **Held drafts** (sanity check) use the same area and cover rule.
- Reservoir alarms are unchanged; they already use `dam_tambons`.

### Bell and map

`gauge_at_watch()` (the bell for a rising gauge) and `zone_water_falling()` (public) also judge
by zone. Left alone, a rising gauge whose tambons nobody warned would ring no bell, and a place
could read "falling" because of a different river. Both move to the gauge's area.

### Effect on other parts

LINE cost falls, since fewer tambons are reached. The public map's zone outlines and the manual
console keep using zones. The bell's zone lines are unchanged.

## Accepted costs

- Two gauges with partly overlapping areas can leave two alerts at one level, and shared tambons
  get a second push (and LINE message).
- A tambon above every armed gauge gets no automatic river alert. It had one only because a
  gauge downstream of it rose. Admins can still alert it.
- Flooding from local rain on a side stream with no gauge is not covered, as today.
- The Pattani barrage explanation for PAT002 is inferred from levels; RID has not confirmed it.

## Before it goes live

1. Owner reviews each gauge's list and map, and a before-and-after table listing, for every
   tambon, which armed gauges warned it and which will. The table is rebuilt whenever a gauge is
   armed or disarmed.
2. RLS tests for `gauge_tambons` for every role.
3. Alarm tests: area per gauge; whole-zone fallback; an upstream alert after a downstream one and
   the reverse; a held draft surviving another gauge's draft; all-clear held by an overlapping
   gauge, by a person's alert and by a silent gauge.
4. One drill per zone.

Until it is built, the alarm stays zone-wide.

## Left to the builder

Exact function changes (start from the live `pg_get_functiondef()`), the measure of "drains to
or is flooded from the path", and the review page's layout.

## Open for the owner

1. **A silent gauge and the all-clear.** Proposed: if an overlapping armed gauge has no reading
   for 3 hours, hold the all-clear and tell the admins. The same for a gauge that stays above
   Watch for days. The cost is an alert standing longer than it should.
2. **Upstream floodplain (rule 3).** Proposed: include it, erring towards warning.
3. **Backwater additions at the start.** Proposed: none until RID or field knowledge says so.
4. Generating the lists needs the hazard rasters in `pipeline/out/`, which are not on every
   laptop.
