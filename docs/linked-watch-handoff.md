# Linked precautionary Watch for Mai Kaen district: review candidate

**Status: not released. Ships switched off. The SQL has never been run against any database.**
Requested by the owner, 27 Dec 2026.

**No automatic dispatch and no migration on any live or shared database until the SQL has passed
integration tests and every gate below is closed.** That covers applying the migration, switching
it on and the catch-up. Keep this branch off `main` until then: once the migration file is there, a
database push for any other change would apply it too.

## Why

On 27 Dec the SKN003 automatic Watch covered the Sai Buri zone's 60 tambons. None of Mai Kaen
district's four was among them. The zone rule (single-outlet D8 flow, 30% of a tambon draining to
the mouth or the traced channel crossing it) leaves them all out, although each has High or Medium
flood-hazard land (`supabase/seed/45_hazard_by_tambon.sql`):

| Code | Tambon | High + Medium, km² |
|---|---|---|
| 940801 | Sai Thong | 8.64 |
| 940802 | Mai Kaen | 3.82 |
| 940803 | Talo Krai Thong | 1.15 |
| 940804 | Don Sai | 3.11 |

The share of each tambon that drains to the Sai Buri is not available. Do not read it as zero.

Sources as supplied with the request (not re-read while building this):

- RID, 23 Nov 2025, warns low-lying Talo Krai Thong along Khlong Koto (คลองกอตอ):
  <https://radiopattani.prd.go.th/th/content/article/detail/id/1038/iid/446449>
- RID, 15 Sep 2026, treats Koto, Mai Kaen and Sai Buri as linked:
  <https://www.rid.go.th/th/rid_news/28791>
- Fine Arts historical geography: Khlong Koto branches from the Sai Buri and rejoins downstream.

The requester confirmed the exact Thai spelling, **คลองกอตอ** (Khlong Koto), from the cited RID
article. The current resident text does not name the canal. The Malay wording has **not** been
validated.

Only Talo Krai Thong has a specific historical warning, and it is historical. Covering the other
three is a precaution the owner asked for. It is not evidence that they are flooded, or at the
same risk.

## What the candidate does

A separate alert, never added to the zone's recipients. This table describes the code as written.
Rows marked with a gate number are **not accepted behaviour**.

| Question | Behaviour |
|---|---|
| Trigger | An alert the automated alarm published for a `sai_buri` zone gauge: still in force, real, gauge still ticked, two fresh readings still at or above Watch |
| Level | Watch only, whatever the source level |
| Area | 940801 to 940804 |
| Repeat ticks, source steps up | Same alert, no new message; next-update time moves |
| Tambon already at Watch or worse from anything else | Left off; added (and only its followers told) when that ends |
| Person's all-clear for a tambon since the trigger | That tambon is not added |
| Source ends | Watch stays. No all-clear, no silent removal, **no admin prompt** (G2) |
| River returns within 12 h (`quiet_hours`) | **Nothing new is sent** (G1) |
| River returns after 12 h | New Watch replaces the old, sent again |
| Person cancels or replaces it | Not brought back unless the source level rises, or a new episode |
| Drill mode, drill alert, person's Sai Buri alert, other zone | Nothing |
| Alert issued before switch-on | Nothing, unless an admin runs the catch-up |
| Delivery | Push to followers of the four and to admins; LINE only if `watch_line` is on, and only to people with a place in the four |

No existing function, zone, gauge, threshold, alert, subscriber or setting changes. The server
code asks two extra database functions and ignores them if they do not exist.

Files: `supabase/migrations/20261227120000_a8_linked_watch.sql`, `lib/push-server.ts`,
`lib/line-server.ts`, `tests/rls/linked-watch.test.ts`, `tests/unit/linked-watch-*.test.ts`.

## Safety gates (all open)

- **G1. 12-hour rebound suppression.** A river that drops out and returns within 12 h sends
  nothing, although the standing Watch may be old or already past its next-update time.
- **G2. Stale linked Watch with no admin prompt.** After the source ends, the Watch stays with the
  grey "not updated" marker until somebody cancels it. Only `audit_log`
  (`linked_watch_source_ended`) records the moment. No admin is told.
- **G3. A local all-clear can cover the stronger linked Watch.** A newer all-clear from a local
  gauge is what screens show for that tambon until it closes (about 1 h), although the linked
  Watch is still in force.
- **G4. Replay handling.** A replay (`pipeline/replay`) with the alarm in real mode would set this
  off like a real alarm. Nothing in the code tells replayed readings apart or blocks it.
- **G5. Possible suppression of a local Watch.** If any of the four is, or later becomes, part of a
  warning zone or dam area, the linked Watch counts there as "a Watch already in force" and could
  stop that area's own automatic Watch. Tests only detect this in seeded data; nothing prevents
  it. Read-only check for existing data:
  `select 'zone' as kind, tambon_code from warning_zone_tambons where tambon_code like '9408%'
  union all select 'dam', tambon_code from dam_tambons where tambon_code like '9408%';`
- **G6. SQL integration.** All of `linked-watch.test.ts` must pass on a disposable database (CI's
  `rls` job or equivalent). It has not run.
- **G7. A genuine authenticated admin workflow.** There is no admin UI or API route for the
  switch, the preview, the catch-up or the stop. The database functions exist, but they must be
  reached through a signed-in admin's own session, so that the check and the audit entry name the
  real person. That workflow is not built. No switch-on or catch-up until it exists and is tested.
- **G8. Owner's policy decision.** This widens safety rule 2. If accepted, `CLAUDE.md` and
  `docs/spec.md` need amending.
- **G9. Wording review** by a Thai and a Patani Malay reader
  (`alert_templates.linked_watch_sai_buri`), including whether to name คลองกอตอ.
- **G10. No rehearsal by drill.** It does nothing in drill mode by design. Decide how delivery is
  rehearsed before release.

## Release order

No release steps are authorised yet. First close G1 to G10, with the code and tests changed as
those decisions require. A release plan is then written and approved: migration, confirmation that
the switch is off, and switch-on and any catch-up through the authenticated admin workflow of G7.

## Stop and roll back (to be completed with G7)

- Stop: the database function `admin_set_linked_watch(false)` stops new Watches and further
  messages and drops the unsent queue. A standing Watch stays until cancelled in the alert
  console. The authenticated way to call the function is part of G7.
- Remove: a new migration (never edit an applied one) that unschedules `jaga-linked-watch`, drops
  the `linked_watch_*` and `admin_*linked_watch*` functions and the tables `linked_watch_outbox`
  and `linked_watch_state`, and sets the template `active = false`. Past alerts stay as records.

## Known limits

- Only the automatic alarm triggers it. A person's Sai Buri alert does not.
- Messages can take up to about 10 minutes: `push_tick_owed()` was deliberately not changed.
- Someone following both a zone tambon and one of the four gets both messages.
- A tambon added later shows the alert's original issue time.
- The template is visible in the manual alert picker, labelled "Mai Kaen district only".

## Found on the way, not changed

`line_auto_alert_due()` and `line_auto_alert_sent()` (migration `20261122180000`) are revoked
from `anon` and never granted back, but the server tick calls them as `anon`. From the migrations,
**automatic-alarm LINE messages are refused and silently skipped**; web push is unaffected. No
test covers it. Read-only check:
`select has_function_privilege('anon', 'public.line_auto_alert_due(text)', 'execute');`
If `false`, it needs its own fix. The linked Watch uses its own, granted, functions. A fix would
send LINE for alarm alerts from the last day that are still in force, so time it with care.
