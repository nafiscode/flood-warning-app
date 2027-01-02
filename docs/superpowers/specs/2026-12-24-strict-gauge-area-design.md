# Strict gauge area: own tambon plus downstream only

Status: approved by the owner, 24 Dec 2026. Amends `2026-12-20-per-gauge-warning-areas-design.md`.

## Why

The X.119A alert of 24 Dec 2026 13:05 went to all 26 tambons of the Kolok zone, including tambons
upstream of Lantu bridge. The automated alarm takes its area from the gauge's zone, not from the
gauge. The same fault warned all 76 Pattani tambons on 19 and 20 Dec (PAT002).

## Rule (the owner's words: "strictly own tambon plus downstream")

An automatic gauge alert covers, sends to and draws on the map only:

1. the tambon the gauge stands in, and
2. the tambons its water passes through downstream (`pipeline/basins` path).

This replaces the 20 Dec design's rules 2 and 3 as defaults: no "beside the path" floodplain and
no upstream floodplain are added by the generator. A tambon can still be added **by hand**
(reason `manual`, e.g. delta distributaries, a barrage or tidal backwater). Nothing is added
silently.

## Goals / non-goals / anti-goals

- Goal: one rule for the alert's area, its sends (push and LINE), the map outline and the
  all-clear.
- Non-goals: any threshold, the manual alert console, what rain, forecasts or the dam do (rule 2),
  reservoir alarms (they keep `dam_tambons`).
- Anti-goal: a gauge that warns nobody. A reviewed gauge with no rows falls back to its whole
  zone, never to an empty area. A gauge with no traced path (tidal) stays zone-wide until a list
  is reviewed.

## Approaches (picked: 1)

1. Reviewed list per gauge (`gauge_tambons` + review mark, `gauge_area()`), as in the 20 Dec
   design, with the strict generator. Chosen: predictable, reviewable on a map, correctable by hand.
2. Work the area out at alarm time. Rejected: the database has no flow network and it cannot be
   reviewed.
3. Only disarm noisy gauges. Rejected: upstream tambons are still warned by every gauge left.

## Rollout

- First lists: X.119A, X.274, X.119 (Kolok zone). The owner reviews each on a map plus a
  before-and-after table (which gauges warned a tambon, and which will). Unreviewed gauges keep
  the whole zone until that review. Quiet time and dismissals are different: they belong to the
  gauge from the moment the migrations are applied, reviewed or not, so cancelling one gauge's
  alert lets another gauge of the zone publish. To stop a zone, untick its gauges.
- The X.119A alert in force (26 tambons) is left alone. Cancelling or shrinking it is the owner's
  call.
- Everything is built on branch `per-gauge-areas`; nothing is applied to `jaga-dev` and no RLS file
  is run against it without the owner's yes in that session. CI is the RLS check.

## Accepted costs

- A tambon beside a river but not on its path gets no automatic alert from that gauge. Admins can
  alert it by hand, or add it as `manual`.
- Two gauges with overlapping areas can leave two alerts at one level.

## Note on `docs/downstream-shadow-handoff.md`

That note says no area may be removed on a path-only inventory. This design is the owner's explicit
instruction to do that for the automatic alarm, so the lists are reviewed before they take effect
and the zone-wide fallback remains until then.

## Left to the builder

Exact function changes (start from live `pg_get_functiondef()`), the review page layout, and the
generator command. See the build plan.
