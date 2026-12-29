# Per-gauge warning areas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The automated alarm warns the places a gauge's water can reach, from a list the owner has reviewed, instead of the whole basin zone.

**Architecture:** A `gauge_tambons` table with a per-gauge review mark; `gauge_area()` returns the reviewed list, else the whole zone. The alarm's publish, cover, quiet, chain and all-clear rules are keyed by that area. `pipeline/basins` proposes the lists from the flow network; the owner reviews them.

**Tech Stack:** Postgres/PL-pgSQL (Supabase migrations), Vitest RLS tests, Next.js admin console, Python (`pipeline/`, numpy, rasterio, pytest).

**Spec:** `docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md`, **amended 24 Dec 2026 by** `docs/superpowers/specs/2026-12-24-strict-gauge-area-design.md` (owner-approved). Where they differ, the 24 Dec one wins.

## Amendment of 24 Dec 2026: strict area

The owner's rule: a gauge's area is **its own tambon plus the tambons its water passes through downstream**, nothing else. The generator adds no "beside the path" floodplain and no upstream floodplain; extras are `manual` only. Effects on this plan: `gauge_tambons.reason` is `path` or `manual` only (Task 1); Task 6 loses the hazard raster, the floodplain rules and `min_flood_prone_km2`, so generating the lists needs no hazard rasters; Task 7 first covers only X.119A, X.274 and X.119 (Kolok zone). The alert in force from X.119A (24 Dec 13:05, 26 tambons) is not touched. Nothing here changes tasks 2 to 5.

## Global Constraints

- Safety rule 2: nothing new publishes. This changes who the existing automated alarm reaches and when its all-clear goes.
- Safety rule 3: no level is hidden or lowered.
- Until a gauge's list is marked reviewed, its area is the whole zone.
- Strict rule (24 Dec): an area never holds a tambon upstream of the gauge unless its `reason` is `manual`.
- The first reviewed lists are X.119A, X.274 and X.119 only; every other gauge stays zone-wide until its list is reviewed.
- Review mark is lost when the list changes, or the station's `point` or `zone_id` changes.
- Cover window 48 h; quiet time `auto_alarm.quiet_hours` (12); all-clear margin `auto_alarm.clear.gauge_margin_m` (0.3 m); silent means no reading within `auto_alarm.max_age_h` (3 h).
- Reservoir alarms keep `dam_tambons` and today's all-clear.
- RLS on every new table; admins write, the alarm reads (its functions are `security definer`).
- No hardcoded UI strings: `messages/th.json` (source), `ms.json`, `en.json`.
- Before replacing any database function, start from the live `pg_get_functiondef()`, never from a migration file. New functions are revoked from `public, anon, authenticated` unless stated.
- Migration versions must be unique: `ls supabase/migrations | cut -c1-14 | sort | uniq -d` prints nothing.
- Work on a branch `per-gauge-areas` from `origin/main`, end with a pull request. CI on a throwaway database is the RLS check; `jaga-dev` is the live database, so nothing is applied to it and no RLS file is run against it without the owner's yes.

## One gap found in the design, and how this plan closes it

"Hold the all-clear while another alert is in force" would deadlock two overlapping automatic alerts: each would wait for the other for ever. So another alert does **not** hold when it is itself an automatic gauge alert that passes its own all-clear test now (stood long enough, water down, no rain hold, sensor trusted, no overlapping gauge high or silent). Both then clear in the same check. Every other alert (a person's, a dam's, an automatic one not yet clearable) holds. Task 3 tests this.


## Review Focus

- A path that clips a tambon by a sliver of a few cells, or a gauge standing on a tambon boundary: the sliver is dropped by `min_path_km` per tambon and the gauge's own tambon is chosen by its point (Task 6).
- The Kolok river runs along the border with Malaysia: a traced path leaving the four provinces yields only Thai tambons, never an empty list (Task 6).

- A reviewed gauge with no rows: the whole zone, never an empty area or an alert that is skipped for ever (Tasks 1, 2).
- An admin cancels a false alarm while a second gauge over the same ground is still above its line: the second publishes, even inside 12 h (Task 2).
- Two overlapping automatic alerts, both rivers back down: both get an all-clear (Task 3).
- The seed is re-run with an unchanged list: the review mark survives; with a changed list it is lost (Task 1).
- A silent gauge that is **not** armed: holds nothing (Task 3).

---

### Task 1: Lists, review mark and `gauge_area()`

**Files:**
- Create: `supabase/migrations/20261221090000_a8_gauge_areas.sql`
- Test: `tests/rls/gauge-areas.test.ts`

**Interfaces (produces):**
- `public.gauge_tambons(station_id uuid references stations on delete cascade, tambon_code text references tambons(code), reason text check in ('path','manual'), primary key (station_id, tambon_code))`
- `public.gauge_area_reviews(station_id uuid primary key references stations on delete cascade, reviewed_at timestamptz not null default now(), reviewed_by uuid references profiles(user_id) on delete set null)`
- `gauge_area_is_reviewed(p_station uuid) returns boolean`: a review row exists **and** the gauge has at least one tambon row.
- `gauge_area(p_station uuid) returns text[]`: sorted `gauge_tambons` codes when reviewed, else sorted `warning_zone_tambons` of the station's zone.
- `admin_gauge_areas() returns table(station_id uuid, code text, armed boolean, reviewed_at timestamptz, zone_wide boolean, tambons jsonb)`: one row per station with a zone; `tambons` is `[{code, name_th, name_en, reason}]` of the proposed list; `zone_wide = not gauge_area_is_reviewed`. Granted to `authenticated`, first line `perform public.admin_only()`.
- `admin_review_gauge_area(p_station uuid, p_reviewed boolean) returns void`: same grant and guard; `true` upserts the review and raises if the gauge has no rows; writes `audit_log` action `gauge_area_reviewed` / `gauge_area_review_removed`.

- [ ] **Step 1: Write the failing tests** (patterns: `tests/rls/auto-alarm-watch.test.ts`, `db.ts`, `fixtures.ts`):
  - `anon, a resident and a unit read and write neither table` (`expectDenied` or zero rows for select; insert/update/delete denied)
  - `an admin adds and removes rows and reads both tables`
  - `gauge_area is the whole zone until reviewed, then the list`
  - `a reviewed gauge with no rows is the whole zone`
  - `adding or removing a tambon drops the review`
  - `re-inserting the same rows with on conflict do nothing keeps the review`
  - `moving the station or changing its zone drops the review; other station updates keep it`
  - `only an admin can call admin_gauge_areas and admin_review_gauge_area, and marking is audited`
- [ ] **Step 2: Write the migration.** Policies follow `auto_alarm_gauges` (`public.is_admin()`), plus admin insert/update/delete on `gauge_tambons`; `gauge_area_reviews` is written only by the RPC. Triggers: `after insert or delete` on `gauge_tambons` deletes that station's review; `after update of point, zone_id` on `stations` does so when either `is distinct from` its old value.
- [ ] **Step 3: Check versions are unique**, run `npm run typecheck` and `npm run lint`. Expected: clean.
- [ ] **Step 4: Commit** `alarm: per-gauge tambon lists with a review mark`

### Task 2: The alarm warns and judges by area

**Files:**
- Create: `supabase/migrations/20261221090100_a8_alarm_by_area.sql`
- Test: `tests/rls/alarm-areas.test.ts`; update `tests/rls/alert-chain.test.ts` and any test that calls `auto_alarm_chain*`

**Interfaces:**
- Consumes: `gauge_area()`.
- Produces:
  - `auto_alarm_covered(p_area text[], p_level public.alert_level, p_since timestamptz, p_drill boolean) returns boolean`: false for an empty or null area; else every code has an alert not cancelled, not superseded, `alert_rank >= alert_rank(p_level)`, `issued_at >= p_since`, and (`not is_drill` or `p_drill`).
  - `auto_alarm_chain_area(p_area text[], p_level public.alert_level, p_drill boolean, p_same boolean) returns table(alert uuid, level public.alert_level, by_person boolean, tambons integer)`: alerts in force, same drill flag, rank above 0, every tambon inside `p_area`, and either a lower rank (a person's only while `chain_human`) or, when `p_same`, the same rank **and** published by the alarm. Worst first, then newest. Replaces `auto_alarm_chain` and `auto_alarm_chain_head`, which are dropped.

- [ ] **Step 1: Write the failing tests.** World: the two Pattani gauges of `auto-alarm-watch.test.ts`, mode `real`, hand-made reviewed lists: `down` ⊃ `up`, plus a `side` list partly overlapping `down`.
  - `an alert reaches the gauge's list, not the zone` (tambons equal the list)
  - `an unreviewed gauge reaches the whole zone`
  - `upstream first, then downstream: both publish and the downstream one supersedes the upstream one`
  - `downstream first: the upstream gauge inside it publishes nothing`
  - `partly overlapping lists: both stay in force`
  - `a person's alert at the same level over only part of the area does not stop the alarm, and is not superseded`
  - `after an admin cancels one gauge's alert, an overlapping gauge above its line publishes within 12 hours`
  - `the same gauge stays quiet for 12 hours`
  - `one gauge's held draft survives another gauge's draft`
  - `a held draft is marked sent only when people's alerts cover its whole area`
  - `a drill in force over the whole area stops the drill-mode alarm, over part of it does not`
  - `auto_alarm_covered is false for an empty area`
- [ ] **Step 2: Dump the live definitions** of `auto_alarm_check()` and `auto_alarm_publish(uuid)` to the scratchpad and compare them with the newest migrations (`20261205160000` plus the `20261214220000` patch for check). Any other difference: stop and tell the owner.
- [ ] **Step 3: Write the migration** from those definitions. In the gauge loop only (dam loop keeps its own tests):
  - `v_area := public.gauge_area(g.station_id)`; skip if empty. Loop order: larger areas first, then code.
  - Quiet test: `x.station_id = g.station_id` in place of `x.zone_id = g.zone_id`.
  - In-force guard: `auto_alarm_covered(v_area, r.level, now() - interval '48 hours', v_drill)`.
  - Replace held drafts: `station_id = g.station_id`.
  - Chain head: first row of `auto_alarm_chain_area(v_area, r.level, v_drill, true)`.
  - All-clear candidate list: the "no pending" test matches on `station_id` for gauge events, `dam_code` for dams.
  - Held drafts, "a person acted": gauge events use `auto_alarm_covered(gauge_area(e.station_id), e.level, e.created_at, false)`.
  - Publish: gauge `codes := gauge_area(e.station_id)`; chain call with `p_same = (e.dam_code is null)`; dams pass their `dam_tambons` codes. `return` keeps the old alert's tambons.
- [ ] **Step 4: Typecheck, lint, commit** `alarm: warn the gauge's area and judge by it`

### Task 3: The all-clear holds, and the admins are told

**Files:**
- Create: `supabase/migrations/20261221090200_a8_all_clear_holds.sql`
- Modify: `lib/notices.ts` (`ADMIN_QUEUES`, `ADMIN_QUEUE_HREF` → `/admin/signals`), the component that words a queue line (find by `silentGauge`), `messages/{th,en,ms}.json`
- Test: `tests/rls/all-clear-holds.test.ts`, the unit test that covers `ADMIN_QUEUES`

**Interfaces:**
- Consumes: `gauge_area()`, `auto_alarm_gauge_cleared()`, `auto_alarm_rain_holds()`, `auto_alarm_suspect()`.
- Produces:
  - `gauge_watch_line(p_station uuid) returns double precision`: the Watch `auto_alarm_reading()` grades on (key gauge: zone `key_level_m.watch`, else `gauge_levels.watch_m`).
  - `auto_alarm_gauges_hold(p_event uuid) returns text`: null, or `silent:<code>` / `high:<code>`. Looks at (a) other **armed** gauges whose `gauge_area` overlaps the alert's tambons and (b) gauges of alerts this alert superseded, directly or down the chain. High: newest fresh reading `>= gauge_watch_line - gauge_margin_m`. A gauge with no Watch line holds nothing.
  - `auto_alarm_clearable(p_event uuid) returns boolean`: stood `clear.min_hours`, `auto_alarm_gauge_cleared` returns a row, no rain hold, not suspect, `auto_alarm_gauges_hold` null.
  - `auto_alarm_clear_hold(p_event uuid) returns text`: the gauges hold, else `alert:<id>` when another alert in force at Watch or higher shares a tambon and is not (an alarm gauge event that is `auto_alarm_clearable`). Drill alerts count only against a drill.

- [ ] **Step 1: Write the failing tests** (age the alert past `min_hours`; ramp readings fresh):
  - `held while an overlapping armed gauge is within 0.3 m of its Watch; released below`
  - `held while an overlapping armed gauge is silent; a disarmed silent gauge holds nothing`
  - `held while the gauge of a superseded alert is high, armed or not`
  - `held while a person's Watch is in force on one of its tambons`
  - `two overlapping automatic alerts with both rivers down both get an all-clear`
  - `two overlapping automatic alerts, one too young: neither clears`
  - `a held all-clear draft lapses if a hold appears before its deadline`
  - `a reservoir all-clear is unchanged`
  - `a hold is logged once an hour and appears in the admins' bell as heldClear`
- [ ] **Step 2: Write the migration.** From the live `auto_alarm_check()` (after Task 2): for gauge events call `auto_alarm_clear_hold(e.event)` beside the rain guard, in both the draft and the due-draft paths. A hold writes `audit_log` action `auto_all_clear_held` with the reason (same once-an-hour rule) and drafts nothing, or lapses the due draft. Rebuild `admin_attention()` from its live definition, adding queue `heldClear`: alerts still in force with an `auto_all_clear_held` row in the last hour whose reason starts `silent:`, `high:` or `alert:`; `newest_id` the alert id.
- [ ] **Step 3: Add the queue to the web app.** English: "All-clear waiting: {count}"; Thai: "ยังไม่ประกาศกลับสู่ภาวะปกติ {count} รายการ"; Malay marked for the Patani Malay reader.
- [ ] **Step 4: Run** `npx vitest run --no-isolate`, `npm run typecheck`, `npm run lint` (PowerShell; `npm ci` first). Expected: all pass.
- [ ] **Step 5: Commit** `alarm: hold the all-clear while anything over the same ground is high or in force`

### Task 4: Bell for a rising gauge, and the "falling" marker

**Files:**
- Create: `supabase/migrations/20261221090300_a8_area_bell_falling.sql`
- Modify if needed: `lib/water-falling.ts`, `lib/zone-layer.ts`, `components/admin/Signals.tsx`, `app/api/public/status/route.ts`
- Test: `tests/rls/watch-crossed-bell.test.ts` or the existing files for both functions (find with `grep -ln "gauge_at_watch\|zone_water_falling" tests`), plus `tests/unit` for water-falling

**Interfaces:** `gauge_at_watch()` and `zone_water_falling()` keep their columns.
- `gauge_at_watch()`: the "nothing in force over this zone" test becomes `not auto_alarm_covered(gauge_area(s.id), 'watch', '-infinity', false)`.
- `zone_water_falling()`: one row per (zone, gauge): gauges of in-force automatic alerts (any level above 0), plus the key gauge of a zone with another alert in force. `tambons` is `gauge_area(gauge)`. A zone can now return several rows.

- [ ] **Step 1: Write the failing tests:** `a rising gauge whose list nobody was warned rings, though the zone has an alert elsewhere`; `a place is not marked falling because a gauge whose area excludes it is falling`; `two gauges of one zone give two rows`.
- [ ] **Step 2: Write the migration** from the live definitions.
- [ ] **Step 3: Check the consumers.** `fallingForAlert` matches on tambons and needs no change; `fallingForZone` takes the deepest row, which stays right. Add the unit test `fallingForZone returns the deepest of two rows for one zone`.
- [ ] **Step 4: Run unit tests, typecheck, lint; commit** `alarm: bell and falling marker follow the gauge's area`

### Task 5: The admins see and review each area

**Files:**
- Modify: `app/[locale]/admin/signals/page.tsx`, `app/[locale]/admin/signals/actions.ts`, `components/admin/Signals.tsx`, `messages/{th,en,ms}.json`
- Create: `lib/gauge-areas.ts`; Test: `tests/unit/gauge-areas.test.ts`

**Interfaces:**
- Consumes: `admin_gauge_areas()`, `admin_review_gauge_area()`.
- Produces: `toGaugeAreas(rows: unknown): GaugeArea[]` with `{stationId, code, armed, reviewedAt: string | null, zoneWide, tambons: {code, nameTh, nameEn, reason}[]}`; server action `reviewGaugeArea(locale: string, form: FormData)` with fields `station`, `reviewed`.

- [ ] **Step 1: Write the failing test** `toGaugeAreas drops a row without a station id and keeps zoneWide true when absent`.
- [ ] **Step 2: Implement** the reader, the action (pattern: `setAutoAlarm`), and beside each gauge's auto-alarm tick: "Warns the whole zone (list not reviewed)" or "Warns {count} subdistricts", the names with reasons in a `<details>`, and a 48 px button to mark reviewed or remove the mark. Button disabled when the list is empty.
- [ ] **Step 3: Run unit tests, typecheck, lint, format check; check at 360 px; commit** `console: show and review each gauge's warning area`

### Task 6: The pipeline proposes the lists (strict: own tambon plus downstream)

**Files:**
- Create: `pipeline/basins/areas.py`, `scripts/export-gauge-zones.mjs`, `pipeline/tests/test_gauge_areas.py`
- Modify: `pipeline/basins/__main__.py`, `pipeline/basins/config.yaml`, `pipeline/basins/METHODS.md`, `CLAUDE.md` (Commands)

**Interfaces:**
- `node scripts/export-gauge-zones.mjs` (read-only, `SUPABASE_DB_URL`) writes `pipeline/out/basins/zones.json`: `[{basin, tambons: [code], gauges: [{code, armed}]}]`.
- `areas.path_cells(pointer, gauge_rc, end_rc) -> list[tuple[int, int]]`: the cells the water follows from the gauge cell (first) down the flow pointer to `end_rc`. Only that line: not the land that drains to it, not a side stream.
- `areas.pick_area(zone_codes: set[str], own: str, path_km: dict[str, float], manual: dict[str, str], min_path_km: float) -> dict[str, str]` (code to reason): `own` is always in as `path`; every other zone tambon whose `path_km` is at least `min_path_km` is `path`; each `manual` entry is in as `manual`, inside the zone or not. Nothing else is ever added.
- `python -m basins areas` writes `supabase/seed/66_gauge_tambons.sql`, `pipeline/basins/areas.md`, `out/basins/areas/<CODE>.geojson`.

Config added under `gauge_areas:`: `min_tambon_path_km: 0.5` (a choice for the owner to check at review) and `manual: {}` (`CODE: {tambon: "manual"}`). The gauge's own tambon is the one whose polygon holds the gauge's point (`tambons.tambon_geometries`).

- [ ] **Step 1: Write the failing tests** on small synthetic grids:
  - `path_cells follows the pointer from the gauge to the end, starts at the gauge cell, and leaves out upstream cells and a stream joining downstream`
  - `pick_area: own tambon in even with a short path; a tambon crossed for less than min_path_km out; upstream zone tambons out; manual outside the zone in`
  - `the seed never deletes a manual row and re-running it changes no rows` (assert on the SQL text)
- [ ] **Step 2: Run** `cd pipeline; uv run pytest tests/test_gauge_areas.py`. Expected: FAIL, no module `basins.areas`.
- [ ] **Step 3: Implement.** Reuse `Grids`, `trace_gauge` and `tambons.tambon_geometries`; `path_km` is the length of the traced line inside each tambon. Refuse (exit with the missing file's name) if the pointer, DEM or `zones.json` is missing. A gauge that cannot be snapped, or has no traced path (the tidal ones), gets no list and is named in the report, so it stays zone-wide. Seed per gauge: delete non-manual rows not in the new list, then insert `on conflict do nothing`, joining `stations` on `source = 'thaiwater'` and `code`. No hazard raster is read.
- [ ] **Step 4: `areas.md`** holds, per gauge, its tambons and reasons; then one table per zone, a row per tambon: armed gauges warning it **before** and **after**; rows with none after are listed first.
- [ ] **Step 5: Run** `uv run pytest`. Expected: PASS. **Commit** `pipeline: propose each gauge's warning area`

### Task 7: Pull request, the lists, review, go live

Needs the owner, and a machine with the flow-pointer and DEM files `pipeline/basins` already uses. No hazard rasters are needed any more.

- [ ] **Step 1: Open the pull request.** CI runs lint, types, unit, e2e and RLS on a fresh database. Expected: green.
- [ ] **Step 2: Before merging, list armed gauges with no reading for 3 h** and ask the owner to disarm them or accept that they hold all-clears over their zone (SKN002 has been silent since 3 Dec).
- [ ] **Step 3: With the owner's yes,** run the pre-flight of `docs/runbook.md` ("Applying the per-gauge area migrations"), apply the five migrations (`20261221090000`, `090100`, `090150`, `090200`, `090300`) to `jaga-dev` in order, confirm with `pg_get_functiondef`, then merge. No gauge is reviewed yet, so areas are still whole zones; quiet time and dismissals belong to each gauge at once.
- [ ] **Step 4: On the pipeline machine:** `node scripts/export-gauge-zones.mjs`; `cd pipeline; uv run python -m basins areas`. Only X.119A, X.274 and X.119 are proposed for review first. Any tambon the owner wants added (a barrage or tidal backwater, the Pattani delta distributaries) goes in `gauge_areas.manual` and is labelled `manual`.
- [ ] **Step 5: Owner reviews** `areas.md` and the GeoJSON in ArcGIS Pro (UTM 47N), one zone at a time.
- [ ] **Step 6: With the owner's yes,** load the seed, and the owner marks each gauge reviewed. Review a whole zone in one sitting, so no half-reviewed zone lets a zone-wide neighbour hold narrow all-clears.
- [ ] **Step 7: One drill per zone** (`auto_alarm.mode`; never in flood season without the owner's say, because no real automatic alert goes out while the mode is `drill`), check the tambons reached against `areas.md`.
- [ ] **Step 8: Record** in `docs/decisions.md` and `docs/state.md`; rebuild `areas.md` whenever a gauge is armed or disarmed.
