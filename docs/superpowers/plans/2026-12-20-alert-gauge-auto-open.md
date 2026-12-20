# Open the gauge that set off an alert: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The map opens the gauge panel by itself for the river gauge that set off a Watch, Warning or Evacuate.

**Architecture:** `public_alert_status()` passes on the station code of an automatic alert. A pure function picks which gauges to open; a small hook decides when; `DashboardView` opens them with the `lightGauges` it already has.

**Tech Stack:** Next.js 16, TypeScript strict, next-intl, Supabase SQL, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-alert-gauge-auto-open-design.md`

## Global Constraints

- Map page only. The home screen, the alert cards and alert issuing do not change.
- Levels that open a gauge: `watch`, `warning`, `evacuate`. Never `return` or `normal`.
- Level is shown as icon + text + colour (`AlertBadge`); a drill also carries `DrillMark`.
- All UI words live in `messages/{th,ms,en}.json`; Thai is the source.
- Never edit an applied migration. Before replacing `public_alert_status()`, compare the live `pg_get_functiondef()` with `supabase/migrations/20261109120100_a12_dam_operator.sql` (lines 783-818).
- Applying the migration and running any RLS file against `jaga-dev` each need the owner's yes in that session. One RLS file at a time.
- Unit tests from PowerShell: `npx vitest run --no-isolate <file>`. e2e: one spec, `--workers=1`.
- `main` deploys to the live site. The code must work before the migration is applied (no `gauge` field, nothing opens).

## Review Focus

- A cached or offline alert status must open nothing (it may have been cancelled): Task 3, "stale status".
- A first-visit reader who is already tapping or scrolling is not moved: Task 3, "reader has acted".
- Switching province must not spring a gauge open for an old alert: Task 3, "seen in every province".
- A trigger code with no matching gauge (retired station, gauges still loading) opens nothing and is retried when gauges arrive: Task 2 and Task 3.
- The map's opening flight must end on the gauge, not override it: Task 4, manual check.

---

### Task 1: The public answer names the gauge

**Files:**
- Create: `supabase/migrations/20261220120000_a8_alert_gauge_public.sql`
- Modify: `lib/public-status.ts` (`PublicAlert`, `toPublicAlert`)
- Test: `tests/rls/auto-alarm-issuer.test.ts`, `tests/unit/public-status-gauge.test.ts` (new)

**Interfaces:**
- Produces: `PublicAlert.gauge?: string | null`, the station code; set only when `details.kind === "auto_alarm"` and `details.gauge` is a non-empty string.

- [ ] **Step 1: Write the failing unit test**

```ts
const row = { alert_id: "a", hazard_type: "flood", level: "warning", reason: "r",
  messages: { th: "x" }, issued_at: "2026-12-20T00:00:00Z",
  next_update_at: "2026-12-20T03:00:00Z", tambons: ["940101"] };
it("carries the station code of an automatic alert", () => {
  expect(toPublicAlert({ ...row, details: { kind: "auto_alarm", gauge: "X.174" } })?.gauge).toBe("X.174");
});
it.each([null, { kind: "auto_alarm" }, { kind: "auto_alarm", gauge: "" }, { kind: "dam_release", gauge: "X.174" }])(
  "has no gauge for %o", (details) => {
    expect(toPublicAlert({ ...row, details })?.gauge).toBeNull();
  });
```

- [ ] **Step 2:** `npx vitest run --no-isolate tests/unit/public-status-gauge.test.ts` — expect FAIL.
- [ ] **Step 3: Add the field** to `PublicAlert` and `toPublicAlert`. Rerun; expect PASS.
- [ ] **Step 4: Change the RLS expectation** in `auto-alarm-issuer.test.ts`: the auto alert's `details` equals `{ kind: "auto_alarm", gauge: "X.40A" }`; the manual one stays `null`. Update the file's header comment: the gauge code is passed on, value and event are not.
- [ ] **Step 5: Write the migration.** `create or replace function public.public_alert_status()` with the current body; only the last `when` changes:

```sql
when 'auto_alarm' then jsonb_strip_nulls(jsonb_build_object(
     'kind', 'auto_alarm', 'gauge', a.signals_snapshot ->> 'gauge'))
```

Keep the `grant execute ... to anon, authenticated`. Check `ls supabase/migrations | cut -c1-14 | sort | uniq -d` prints nothing.

- [ ] **Step 6: With the owner's yes**, apply with `npm run db:push -- --dry-run` (read the list: other unapplied migrations must not go with it; if they would, use `node .claude/local/apply-migration.mjs`), then run that one RLS file. Expect PASS.
- [ ] **Step 7: Commit** `alerts: the public answer names the gauge that set off an automatic alert`.

### Task 2: Which gauges to open

**Files:**
- Modify: `lib/map-console.ts`
- Test: `tests/unit/map-console.test.ts`

**Interfaces:**
- Consumes: `PublicAlert.gauge`.
- Produces:

```ts
export type Trigger = { gaugeId: string; alert: PublicAlert };
export function triggeredGauges(
  alerts: readonly PublicAlert[],
  gauges: readonly { id: string; code?: string | null }[],
  province: string,               // "" means all four
  myTambons: readonly string[],
): Trigger[];
```

Keep: flood, `gauge` set, level in watch/warning/evacuate, some tambon starting with `province`, a gauge with that code. Order: evacuate, warning, watch; then alerts naming one of `myTambons`; then newest `issuedAt`. One entry per gauge, the first wins. `auto` needs no separate check: only automatic alerts carry `gauge`.

- [ ] **Step 1: Write the failing tests**, building alerts with `exampleAlert` from `lib/dev-examples`:
  - an evacuate comes before a warning and a watch;
  - at the same level the alert naming my tambon comes first, else the newer one;
  - `return` alerts, alerts without `gauge`, unknown codes and another province give `[]`;
  - two alerts on one gauge give one entry, the higher level.
- [ ] **Step 2:** run the file; expect FAIL.
- [ ] **Step 3: Implement.** Rerun; expect PASS.
- [ ] **Step 4: Commit** `map: pick the gauges that set off the alerts in force`.

### Task 3: The map opens them

**Files:**
- Create: `components/map/useAlertGauge.ts`
- Modify: `components/map/DashboardView.tsx`, `messages/th.json`, `messages/ms.json`, `messages/en.json`
- Test: `tests/unit/alert-gauge-open.test.tsx` (new; render `DashboardView` the way `tests/unit/map.test.tsx` does)

**Interfaces:**
- Consumes: `triggeredGauges`, `Trigger`, the existing `lightGauges(open, lit, where, withMe)`, `revealPanel`, `fresh`, `province`, `myTambons`.
- Produces:

```ts
export function useAlertGauge(args: {
  ready: boolean;                 // fresh status and gauges both present
  all: readonly Trigger[];        // every province
  here: readonly Trigger[];       // the province on screen
  linked: boolean;                // openDam, openFocus, openLit or openReports
  root: RefObject<HTMLElement | null>;
  open: (triggers: readonly Trigger[], first: Trigger, scroll: boolean) => void;
}): void;
```

Behaviour:
- Keeps a set of seen alert ids. On each run with `ready`, every id in `all` is added to it.
- Opens when `here` holds an id not seen before; `first` is the first such entry.
- On the first ready run (arrival), opens nothing if `linked`, or if the reader has acted: `window.scrollY > 0`, or a `pointerdown`, `keydown`, `wheel` or `touchmove` inside `root`, or `touched` in the view (folded into `linked` by the caller).
- On arrival `scroll` is true. For an alert that arrives later, the panel opens and `scroll` is `window.scrollY === 0`.

In `DashboardView`:
- `open` calls `lightGauges(gauge, litGauges, scroll ? "panel" : "stay", true)`.
- The `walk` state becomes `{ ids: readonly string[]; kind: "rising" | "alert" } | null`. With two or more triggers set `kind: "alert"`; with one set `null`. The `CardSteps` label is `steps.rising` or `steps.alertGauges`.
- The gauge card, when its gauge is in `all`, shows above `GaugeSection`: a `<div data-gauge-trigger={alert.id}>` with `DrillMark` if `alert.drill`, then `map.gauge.setOff` and `AlertBadge level={alert.level}`. This shows however the card was opened.

Words:

| key | th | ms | en |
|---|---|---|---|
| `map.gauge.setOff` | สถานีนี้ทำให้มีการแจ้งเตือน | Stesen ini mencetuskan amaran | This gauge set off an alert |
| `map.steps.alertGauges` | เลือกสถานีอื่นที่ทำให้มีการแจ้งเตือน | Pilih stesen lain yang mencetuskan amaran | Choose another gauge that set off an alert |

Check the Malay against the terms `messages/ms.json` already uses for station and alert.

- [ ] **Step 1: Write the failing tests** (status with one `warning` whose `gauge` matches an example gauge's `code`):
  - opens: `[data-selected="gauge"]` and `[data-gauge-trigger]` with `[data-level="warning"]` appear with no tap;
  - stale status (`checkedAt` an hour old): neither appears;
  - `openFocus="dam"`: no gauge card;
  - reader has acted (`pointerDown` on the root before the status arrives): no gauge card;
  - seen in every province: an alert in 95 while the map shows 94, then switch to 95: no gauge card;
  - gauges arrive after the status: the card opens then;
  - closed or replaced by another selection, then rerendered with the same status: stays closed;
  - a new alert id on a second rerender: opens again;
  - two triggers: the evacuate gauge is shown and Next shows the other;
  - a drill: `[data-drill-mark]` is inside the card.
- [ ] **Step 2:** run the file; expect FAIL.
- [ ] **Step 3: Implement** the hook, then the three `DashboardView` changes and the words.
- [ ] **Step 4:** run the new file, `map.test.tsx`, `map-console.test.ts`, `alert-pager.test.tsx`, then `npm run lint` and `npm run typecheck`, each on its own. Expect all clean.
- [ ] **Step 5: Commit** `map: open the gauge that set off an alert`.

### Task 4: Real screens, and the records

**Files:**
- Modify: `app/[locale]/dev/map/page.tsx`, `components/dev/Examples.tsx`, `lib/dev-examples.ts` (give gauge `g1` a `code` if it has none), `tests/e2e/map-console.spec.ts`, `docs/decisions.md`, `docs/spec.md` (the map section), `docs/state.md`

**Interfaces:**
- Produces: `/dev/map?trigger=1`, where the example warning carries `gauge` = g1's code. Without the parameter the page is unchanged, so no existing e2e moves.

- [ ] **Step 1: Write two e2e tests** on `/th/dev/map?trigger=1`:
  - laptop (1440×900): `[data-selected="gauge"]` is in view inside the right rail;
  - phone (360×640): the card exists, `[data-map-frame]` is in view, and the page scrolled at most once (position unchanged 3 s later).
- [ ] **Step 2: Add the parameter**, build, and run `npx playwright test tests/e2e/map-console.spec.ts --workers=1`. Compare any failure against the same run on the commit before Task 1.
- [ ] **Step 3: Look at it** at both widths in a browser, on the public map with the opening flight: the flight ends on the gauge and the hotlines stay reachable.
- [ ] **Step 4: Record it** in `docs/decisions.md` (dated entry: option 2, owner, 20 Dec 2026), `docs/spec.md` and `docs/state.md` (whether the migration is applied).
- [ ] **Step 5: Commit** `map: example and browser tests for the alert gauge; records`.
