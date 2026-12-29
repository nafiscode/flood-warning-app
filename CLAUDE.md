# Jaga (จากา): Claude Code project guide

## What this is
**Jaga** (Malay: "watch over, take care of"; Thai script จากา) is a non-profit flood early-warning and emergency-response web app for four provinces in southern Thailand: Pattani, Yala, Narathiwat and Songkhla.
This is life-safety software. Correctness, clarity and availability come before features.
Floods come first, but the design is hazard-agnostic: every alert, report, SOS and safe place carries a `hazard_type`. Other hazards (flash flood, landslide, fire, earthquake) appear only as "coming soon" placeholders until they are built (`docs/spec.md` section 13).

- Owner and super admin: Nafis, a GIS, remote-sensing and hydrology specialist who works in UTC+3. The service area runs on Asia/Bangkok time (UTC+7).
- Target go-live: 25 October 2026. Flood peak is November to December.
- Scope for 2026: the season-ready MVP defined in `docs/spec.md`. Alerts are issued by admins; the one automatic path is the automated alarm of safety rule 2.

## Reference docs
Read the relevant doc before starting a task. Don't load all of them every time.
- `docs/spec.md`: functional spec, roles, data model, privacy rules, workflows, alert levels, design direction
- `docs/science-plan.md`: hydrology and GIS methods, open data sources, the `pipeline/` modules
- `docs/prompts.md`: the phased build plan. The owner pastes one phase at a time.
- `docs/brand.md`: name, logo assets, color and alert tokens, typography, voice. Read it before any UI work.
- `docs/decisions.md`: decision log. Append an entry whenever a decision is made.
- `docs/state.md`: where things stand - live addresses, which database is live, what a session without keys can and cannot do. Read it first in a session that has only the repository (a cloud or phone session). Keep it current.
- `AGENTS.md`: Next.js 16 note, managed by `next dev` (don't edit the block). Next.js 16 differs from older versions (e.g. `proxy.ts` replaces middleware, request APIs are async-only, Turbopack builds by default): read the matching guide in `node_modules/next/dist/docs/` before writing Next.js code.

## Non-negotiable safety rules
1. Never block or delay an SOS.
   - No extra login wall, no verification step.
   - Required before sending: location (GPS, or a manual pin/text if GPS fails) and a phone number, or a tick "I can't give a number" (owner, 27 Nov 2026). The tick is the one way out, so nothing is ever refused for want of a number; the server still accepts a request without one.
   - Anonymous SOS is allowed. The phone field is shown prominently, with the hint "Without a number, rescuers can't call you."
   - **A place clearly outside the four provinces is shown 1784 and 1669 instead of a send button** (29 Nov 2026), on the SOS, food-and-water and flood-report screens: more than 10 km past the outline plus the fix's own accuracy, never when there is no fix, and a place the person picks themselves wins over the phone's fix. It is a screen on what the person sees; the server still accepts everything.
   - Never reject an SOS, even when rate-limited. While a case is open, a repeat SOS from the same device or phone merges into that case as an update. Above a threshold, new cases are flagged `suspected_spam` for admin review (admins can bulk-dismiss; authorities see the flag). They are still delivered.
   - When offline, queue the SOS and retry, and offer SMS and call fallbacks.
2. Only humans publish alerts, with one exception the owner chose on 14 Oct 2026. Code may compute signals and suggest a level.
   - The exception is the **automated alarm**, narrowed again by the owner on 9 Nov 2026: for a river gauge or reservoir an admin has ticked, when its two latest readings (both recent) reach the gauge's own threshold, Jaga **publishes at once** from the reviewed template, marked as not reviewed and written to `audit_log`, and *then* tells every admin - the bell, plus a notification that shakes with that level's pattern. No admin is waited for. The same goes for the automatic all-clear.
   - One case still waits: a reading that moved faster than `system_settings.auto_alarm.sanity` believes possible (default 2 m/h for a gauge, 5% of capacity an hour for a reservoir). That draft is **held**, every admin's phone rings with the deadline, the gauge is marked suspect until an admin clears it, and it publishes by itself at the end of the grace time (`grace_minutes`, 20 min) unless somebody acts. A faulty sensor can delay an alert; it can never stop one. If the river has gone back below by then, nothing is published. Before launch it publishes drills only.
   - Nothing else is ever auto-published: rain, forecasts, the dam and suggestions stay advisory.
3. Every alert shows its level, area, issuer, issue time, reason, and next-update time. Once the next-update time has passed, the alert keeps its level badge and gets a grey "not updated since [time]" marker. Stale is a marker, not a level; never hide or downgrade the level.
4. Official hotlines are always one tap away, including offline: 1784 (DDPM, disaster prevention), 1669 (medical emergency), 191 (police), 199 (fire).
5. Access to sensitive data is enforced by Postgres RLS (row-level security), never by the frontend alone.
   - Covered data: exact locations of SOS requesters, households and reporters; every personal phone number; authority POC phones; vulnerable-household data.
   - Only verified authorities covering that tambon, and admins, can read it. Vulnerable-household data additionally needs rescue or coordination capability.
   - A **dam operator** is not a team in the field (9 Nov 2026): a unit whose only capability is `dam` gets none of these reads, whatever its coverage area says - no SOS point or phone, no reporter, no vulnerable household, no case board. Its one power is sending its own dam's release notice, and only after an admin ties it to that dam. A unit that runs boats as well as a dam keeps everything a team has.
   - A verified team's people count as the team (24 Oct 2026): the owner and active dispatchers read what the team may read. A **field member** reads only the exact point and the requester's phone of a case **assigned to them**, until it closes; never vulnerable-household data. Every reveal is logged under their own account.
   - **An SOS nobody has taken for 30 minutes opens to every rescue team** (27 Nov 2026, `system_settings.sos_escalate_minutes`): the owner and active dispatchers of any verified team with the `rescue` capability read that case's exact point on a list outside their own coverage, and the sender's number through the logged `reveal_escalated_sos_phone()`, so they can arrange help outside the app. Never a field member, a dam-only or planning unit, or an ordinary user. It closes the moment a team accepts, the sender closes it, an admin clears it, or it is a supplies request or a suspected nuisance send, and after 72 hours without a word from the sender. No photo, voice note or name goes with it.
   - Personal phone numbers are never public. An organization's official phone is public only if the org opts in (`organizations.public_contact_opt_in`, default false).
   - One exception, and only this one: the POC phone of the unit that has **accepted** an SOS is shown to the sender of that case while it is open, so they can reach the team on its way (`docs/spec.md` 5.3). It is locked on for every unit (27 Nov 2026), and every reveal is logged like any other.
   - Authorities may read other units' POC phones only within shared coverage.
   - Every reveal of a phone number (including POC phones) or vulnerable-household record is written to `audit_log`.
6. The public map shows only aggregated or moderated data. Never show exact SOS points, rescue-team positions, or reporter identities.
7. Degrade gracefully. These must work offline: app shell, the user's alert status, top-3 safe places, hotlines, SOS queue.
8. Never present a forecast as certain. Show ranges, data timestamps and sources.
9. Keep donations away from emergencies, and keep their scope clear.
   - Donations fund only the app's maintenance and operation. Every donation screen says the app does not collect money or goods for disaster-affected people and links to official relief channels.
   - The Transparency tab on the main dashboard shows the numbers only. It is never the default tab, never auto-opened, and has no badges.
   - Never show donation prompts in SOS, report or alert flows, in notifications, or on the home screen while the user's tambon is at `warning` or `evacuate`.
   - Payments happen only by PromptPay QR, scanned in the donor's own banking app. The app never handles card or bank credentials.
   - Stipend payees and amounts per admin are private. Only totals are public.
   - The donation feature stays behind a feature flag (default off) until the owner turns it on.
10. Placeholders never imply "no risk". A "coming soon" hazard shows no data layer and no all-clear colors. It says forecasts are not available yet, then points to SOS and the right hotline. The same applies to provinces Jaga doesn't cover yet: they are shown disabled with "Jaga doesn't cover this province yet. In an emergency call 1784 or 1669."

## Stack
- **Web app:** Next.js (App Router, TypeScript strict), Tailwind CSS.
- **PWA:** Serwist (`@serwist/next`) for the service worker, offline cache and web push.
- **Backend:** Supabase: Postgres + PostGIS, Auth, RLS, Realtime, Storage, Edge Functions, Cron. Development runs against a free Supabase cloud project (`jaga-dev`) through the Supabase CLI (`npx supabase`); no Docker or local Supabase stack. Free projects pause after ~7 days without activity: restore from Dashboard → `jaga-dev` → **Restore project** (a few minutes). After 90 days paused a project can only be downloaded as a backup, so the migrations and seed must always rebuild it from scratch.
- **Maps:**
  - MapLibre GL JS with the OpenFreeMap basemap (no API key).
  - PMTiles for static layers (hazard, flood extents, stage-to-extent), hosted on Cloudflare R2 and read in MapLibre through the `pmtiles://` protocol from `NEXT_PUBLIC_TILES_BASE_URL`.
- **Large-file storage (Cloudflare R2):**
  - `jaga-tiles` (public: `hazard/`, `extents/`, `stage/`, `assets/`, `manifest.json`) and `jaga-rasters` (private: `dem/`, `sar/`, source COGs). R2 makes a whole bucket public or private, hence two buckets.
  - Science outputs only, never user data. SOS and report media stay in Supabase Storage behind RLS.
  - Keys are write-once and versioned (`hazard/<layer>/<YYYY-MM-DD>.pmtiles`); `manifest.json` names the current file per layer. Upload with `pipeline/r2sync`, which refuses to overwrite.
  - r2.dev URL for development only; `tiles.<domain>` (custom domain on Cloudflare) before launch.
  - Plain R2 storage only. No Workers or other paid Cloudflare products without asking.
  - Never add paid map tiles.
- **i18n:** next-intl with locales `th` (default), `ms` (Patani Malay, critical screens first) and `en` (fallback, dev and admin). Layouts must be RTL-safe in case Jawi script is chosen (use logical CSS properties).
- **Notifications:**
  - Primary: Web Push (VAPID, `web-push`).
  - Secondary: LINE Messaging API, sending multicast only to users in the affected tambons.
- **Auth:**
  - Normal users: LINE Login and phone OTP as equal options.
  - Authorities: phone OTP. Fallback if the SMS provider isn't ready by launch: LINE Login, with the admin verifying the POC phone by calling it during verification.
  - Admins: invite-only, by email magic link or phone OTP.
- **SMS:** Supabase Send SMS Hook calling a provider adapter. The provider is not chosen yet, so keep the interface generic and ship a dev/console adapter.
- **Science pipeline:** Python 3.11+ in `pipeline/` (earthengine-api, rasterio, geopandas, xarray, pysheds or WhiteboxTools, osmnx). Outputs are COG/PMTiles files (uploaded to R2 with `pipeline/r2sync`) plus tables loaded into Supabase.
- **Hosting:** Vercel for the web app and Supabase for the database. **Both stay on their free plans for the 2026 launch** (owner, 24 Oct), and the live site keeps reading `jaga-dev`; no `jaga-live` project and no Pro plan until traffic, a sponsor's credit or a trigger in `docs/runbook.md` ("Vercel's free plan limit is reached", "Supabase's free plan") calls for it. Because `jaga-dev` is the live database, never run `db:reset`, e2e or the RLS suite against it after launch without asking. **The full RLS suite and the full e2e run are left to CI** (owner, 28 Nov 2026: they burst the free instance's disk budget); on the laptop run one RLS file at a time, only with the owner's yes for that session.
- **Attribution:** show Open-Meteo attribution wherever its data appears (free non-commercial use; owner confirming for a non-profit).

## Budget guardrails
- Budget is $0/month while Vercel and Supabase stay on their free plans, about $45/month once both are Pro ($25 + $20), and at most $150/month from October to December. Neither free plan can bill: Vercel pauses the site at its limits and Supabase has no backups and may pause an idle project, so both have upgrade triggers (decisions.md, 24 Oct 2026).
- Ask before adding any dependency or service that costs money, bills per request, or needs a new account.
- Compress images on the client before upload: longest side 1600 px or less, JPEG/WebP quality about 0.7. Keep voice notes to 60 s or less.
- R2 stays inside its free tier (10 GB stored, 1M writes and 10M reads a month; downloads free). Tile reads go through the custom domain's cache before launch. Warn the owner if storage passes ~7 GB.
- Track LINE push-message usage against the monthly quota in the database. Warn admins at 70% and 90%.
- Users poll alert status (every 5 min, or on push/app open). Realtime subscriptions are only for the authority and admin consoles.

## Repo layout
```
app/                 Next.js routes: (public), (user), authority/, admin/
components/          UI components
lib/                 supabase clients, geo helpers, i18n, notifications, offline queue
messages/            th.json, ms.json, en.json (all UI text lives here)
public/brand/        Jaga logo SVGs (see docs/brand.md)
public/icons/        PWA, iOS and favicon PNGs
supabase/migrations  SQL migrations (never edit an applied migration)
supabase/functions   Edge Functions (ingestion, notifications, LINE webhook, SMS hook)
supabase/seed        seed data (admin boundaries, hotlines, templates)
pipeline/            Python science pipeline (see docs/science-plan.md)
pipeline/data/       gitignored here; a clone of the private repo nafiscode/jaga-data (see SETUP.md)
tests/               unit, e2e (Playwright), rls (SQL policy tests)
docs/                spec, science plan, prompts, decisions, runbook
SETUP.md             setting up a fresh Windows laptop
```
Scripts and config never use absolute paths or drive letters; everything is relative to the repo. Development happens in `C:\dev\jaga` on the owner's current laptop; a move to another machine (possibly with the repo on `D:`) is a later option, covered by SETUP.md, "Moving to another machine".

## Conventions
- **Database changes:** always via SQL migrations. Enable RLS on every table. Write policy tests in `tests/rls/` for every role.
- **Geography:**
  - Store geometry as EPSG:4326; use `geography` for distance queries.
  - Identify admin areas by official DOPA codes: province 2 digits, district 4 digits, tambon 6 digits.
- **Time:**
  - Store as `timestamptz` in UTC.
  - Display in Asia/Bangkok for users and authorities.
  - The admin console shows Bangkok time plus the viewer's local time.
- **UI text:**
  - No hardcoded strings. Everything lives in `messages/*.json`.
  - Thai is the source of truth for copy.
  - Never machine-translate safety messages at runtime. Alert text comes only from reviewed templates.
- **Brand:** use only the tokens in `docs/brand.md`, via CSS variables and the Tailwind theme. Brand slate and teal never show a status; only the alert palette does. Never recolor the logo.
- **Accessibility:**
  - Alert levels are never shown by color alone: always icon + text + color.
  - No eye icons anywhere in the UI, and no umbrella icons except the logo (a j under a canopy). Watch uses a backpack icon (get your go-bag ready).
  - Tap targets are at least 48 px. Thai body text is at least 18 px.
- **Mobile-first:**
  - Design and test at 360×640 on low-end Android.
  - Budget for slow 3G: the home screen must be usable without loading the map.
- **Security:**
  - Secrets live only in `.env.local` and Supabase secrets. Keep `.env.example` current.
  - Rate-limit OTP and report endpoints per device and per phone. SOS is never rejected: over the limit it merges or is flagged `suspected_spam` (safety rule 1).
  - Never put a CAPTCHA in front of SOS.
- **Definition of done:** lint, typecheck and tests pass. Briefly report what changed, how it was tested, and anything left open.
- **Commits:** keep them small and reviewable, one logical change each. Commit with the owner's GitHub noreply address, never a personal email. The code repo is public (the data repo is private): no secrets, personal data or employer details in any commit.
- **Contact:** the project email comes from `CONTACT_EMAIL` (`.env.example` / `.env.local`); never hardcode it.
- **GitHub Actions:** default `permissions: contents: read`; jobs using secrets run only in `nafiscode/flood-warning-app`; never use `pull_request_target`; pin third-party actions to a commit SHA.

## Sessions without a database (cloud, phone, a fresh clone)
A session started from the Claude mobile app or claude.ai/code has the repository and nothing else: no `.env.local`, no `CLAUDE.local.md`, no `.claude/local/`, no `pipeline/data/`. Read `docs/state.md` first. In such a session:
- Work only on what is in the repo. Never claim a migration is applied, a pipeline stage is run, or an RLS or e2e suite has passed - say plainly in the pull request that it is unapplied and untested.
- A migration may be written, with its policy tests in `tests/rls/`. Check `ls supabase/migrations | cut -c1-14 | sort | uniq -d` prints nothing before adding one, and do not rebuild a database function "whole" from a body copied out of an older migration: the live definition cannot be checked from here, and a stale body silently reverts later work.
- **Stop at a pull request. Never push to `main`**: `main` deploys to the live site, and CI on a throwaway database is the only real check available. The owner merges.
- Unit tests: `npx vitest run --no-isolate`. Don't attempt e2e.

## Working with the owner
- For each phase, read the phase prompt and the docs it names, then propose a short plan and wait for approval before large changes.
- Keep explanations short and plain. The owner is an expert in GIS and hydrology, so explain app-architecture choices briefly when they matter.
- When something in the spec is ambiguous or conflicts with a safety rule, stop and ask. Don't guess.
- Record each decision in `docs/decisions.md` with the date, the decision, and a one-line reason.

## Commands (keep updated)
- `npm run dev`: web app
- `npm run db:new <name>`: create a new migration in `supabase/migrations/`
- `npm run db:push` (add `-- --dry-run` to preview): apply new migrations to `jaga-dev`
- `npm run db:migrations`: which migrations are applied on `jaga-dev`
- `npm run db:push:live` / `npm run db:migrations:live`: the same against the live project, from `LIVE_DB_URL`. `scripts/db.mjs --live` refuses `db reset`, refuses to run at all if the two addresses are the same, and names the project it is about to touch. There is no live reset, by design.
- `npm run db:reset`: wipe `jaga-dev` and rebuild it from migrations and seed. **Refused unless `JAGA_ALLOW_RESET=1` is set for that command**, because from the 25 Oct launch on the free plan `jaga-dev` is the database the live site reads.
- `npm run db:dump`: dump `jaga-dev` (schemas public, auth, storage) to `../jaga-backups/`, outside the repo; the free plan has no backups of its own. Needs a Postgres 17 `pg_dump` (`PG_DUMP` in `.env.local`). The file holds personal data: never commit or share it.
- These use `SUPABASE_DB_URL` from `.env.local` via `scripts/db.mjs` (never printed), so no `supabase login` or `link` is needed.
- `npm run lint` / `npm run typecheck` / `npm test` / `npm run test:e2e`
- `npm run admin:super -- <email>`: make the one super admin (the project account). Run once per Supabase project.
- `npm run admin:invite -- <email>`: invite an admin from this laptop (what `/admin/invitations` does; that page needs the secret key, which is not on the live site).
- `npm run push:gate -- https://<site address>`: set up web push for requests for help on a Supabase project (the token the server proves itself with, and the address the database knocks on each minute). Run once per project, and again if the site's address or the VAPID keys change.
- `npm run line:menu -- publish https://<site address>`: draw the menu under the LINE chat (`public/line/richmenu-3.png`: six buttons in two rows of three, words from `messages/*.json` `line.menu*`) and make it the Official Account's menu; `npm run line:menu -- draw` only draws it.
- `npm run icons`: re-render the PNG icons in `public/icons/` from the SVGs in `public/brand/` (after a logo change)
- `node scripts/gen-intro-region.mjs [YYYY-MM-DD]`: make the map opening flight's two approach pictures in `pipeline/out/intro/<date>/` and print the `r2sync push` commands that put them on the tile bucket (`assets/intro/`). The date must match `INTRO_REGION_VERSION` in `lib/map.ts`.
- `npm run test:rls`: RLS policy tests. On the laptop they run against `jaga-dev` (`SUPABASE_DB_URL`); in CI against a throwaway Supabase on the GitHub runner. Each test runs in a transaction that is rolled back.
- `cd pipeline && uv run <script>`: science pipeline; `uv run pytest` for its tests
- `cd pipeline && uv run python -m ingest_thaiwater refresh`: refresh the ThaiWater archive in `pipeline/data/` (also `waterlevel`, `rain-daily`, `rain-hourly`, `backfill`, `coverage`, `snapshot`)
- `cd pipeline && uv run python -m gistda fetch`: GISTDA's repeated-flood polygons for the four provinces (needs `GISTDA_API_KEY`); then `burn` and `compare` set them against the radar seasons and the hazard classes (see `pipeline/gistda/METHODS.md`)
- `cd pipeline && uv run python -m thresholds hindcast`: rebuild the provisional alert thresholds and their report (`pipeline/thresholds/report.md`, `thresholds.yaml`); first `basins`, `rain` (Earth Engine, needs `EE_PROJECT`) and `glofas` (see `pipeline/thresholds/METHODS.md`)
- `cd pipeline && uv run python -m thresholds gauges`: Watch, Warning and Evacuate for every river gauge (`pipeline/thresholds/gauge_levels.md` and `lead_time.md`; needs `hindcast` first). **Writes the reports only.** Since 24 Nov 2026 a level must also buy the lead time it promises, so the proposal changes levels: the seed `47_gauge_levels.sql` is rewritten only with `--write-seed`, after the owner has read the before-and-after table in `lead_time.md`. Load the seed with `node .claude/local/run-sql.mjs supabase/seed/47_gauge_levels.sql` or a `db:reset`; it never overwrites a level an admin set.
- `cd pipeline && uv run python -m stage_extent run`: the stage-to-extent library (S6) for the three key gauges: the level at which each piece of land first floods, from HAND tuned to the radar passes; tiles and lookup in `out/stage_extent/` (see `pipeline/stage_extent/METHODS.md`; agreement with the radar is low, not in the app)
- `cd pipeline && uv run python -m rivers fetch` then `build`: the river-body polygon layer for the public map (where water normally sits: OSM rivers, canals, reservoirs and lakes; narrow channels are the `waterway` centrelines buffered). One PMTiles file in `out/rivers/`; `build` prints the `r2sync push` + `manifest river-body` commands that publish it. Drawn as the map's "Rivers" chip (`lib/river-layer.ts`). Context only, never a flood extent (safety rule 10). See `pipeline/rivers/METHODS.md`
- `cd pipeline && uv run python -m gauge_section run`: the channel at each river gauge, for the cross-section on a gauge's card: the bed and both bank heights from ThaiWater's own station record, and the river's width measured across OpenStreetMap's digitised water (needs the `rivers` OSM cache). Seed `62_gauge_channel.sql` (table from migration `..a10_gauge_channel`), report `pipeline/gauge_section/report.md`. Measured or quoted, never modelled; a missing figure stays missing and the card then says the shape is a drawing. `run --no-width` for the heights alone, `one <CODE>` to print one station. See `pipeline/gauge_section/METHODS.md`
- `cd pipeline && uv run python -m safe_return run`: how long each river gauge took to fall back after its past floods (science plan Module 5): `pipeline/safe_return/report.md`, seed `48_gauge_recession.sql` (table from migration `..m5_gauge_recession`), shown on the admins' signal dashboard
- `cd pipeline && uv run python -m coastal_gate run`: the coastal gate (science plan Module 10): how much low-water window the sea leaves each river mouth to drain through, per flood season. `pipeline/coastal_gate/report.md`, seed `49_coastal_gate.sql` (table from migration `..s10_coastal_gate`), read on the admins' signal dashboard beside the tide. `coastal_gate now` prints what the live forecast says. Advisory only: it can never raise a level (safety rule 2)
- `cd pipeline && uv run python -m hazard villages`: buildings per flood-hazard class around every village point (2012 village layer, else OpenStreetMap; each tambon cell goes to its nearest village) -> `out/hazard/villages/` and the seed `pipeline/data/villages/villages_seed.sql` in the **private** data repo (the 2012 layer's terms are unknown, so it never goes in this public repo; its rows are for teams and admins only). Table from migration `..s3_villages`; load with `node .claude/local/run-sql.mjs pipeline/data/villages/villages_seed.sql villages` (a `db:reset` does not load it)
- `cd pipeline && uv run python -m highway_paths fetch` then `run`: where a main highway may be holding flood water back (science plan Module 8, part 2): both sides of every 500 m section across the radar seasons and passes, stream crossings and mapped bridges and culverts; ranked lists per province in `out/highway_paths/` and `pipeline/highway_paths/report.md`. Advice for the highway and irrigation offices, never a public alert
- `node scripts/export-gauge-zones.mjs` then `cd pipeline && uv run python -m basins areas`: propose each river gauge's warning area, its own tambon plus the tambons its water passes through downstream (seed `66_gauge_tambons.sql`, report `pipeline/basins/areas.md`; needs the hazard module's flow grids). The alarm uses a list only after an admin marks it reviewed. See `pipeline/basins/METHODS.md`
- `cd pipeline && uv run python -m dam_release zone`: the land a rise in the Pattani River can reach below Bang Lang dam; also `geometry`, `travel`, `thresholds` (see `pipeline/dam_release/METHODS.md`)
- `cd pipeline && uv run python -m seasonal_outlook fetch`: 45 seasons of five-day rain (CHIRPS, via Earth Engine) and NOAA's ENSO index; then `history` for what they say about wet seasons (see `pipeline/seasonal_outlook/METHODS.md`)
- `cd pipeline && uv run python -m season_state run`: how wet each catchment already is (science plan Module 11): each kept gauge's daily-minimum floor and its 7-day change, and each basin's rain over 15 days, 30 days and since 1 October, as terciles of their own record per flood-season month. `pipeline/season_state/report.md`, seed `61_season_state.sql` (tables from migration `..s11_season_state`), read on the admins' signal dashboard. Offline; `gauge <CODE>` prints one gauge, `bias` is the only networked command (GSMaP against Open-Meteo at the same points). Advisory: it can never raise a level or publish (safety rule 2)
- `cd pipeline && uv run python -m r2sync check`: test the R2 connection; also `push`, `ls`, `manifest` (see `pipeline/README.md`)
- `cd pipeline && uv run python -m replay plan`: for the launch dry run, read the observed Nov 2025 gauges and dam from the tidy archive and print what a run would feed in (writes nothing). `run --yes` feeds them into `SUPABASE_DB_URL` with the clock shifted to now (default 48x), pausing the ingestion crons and restoring them on exit; `restore` turns those crons back on if a run was killed. Refuses a target equal to `LIVE_DB_URL`; advisory and rehearsal only, never publishes an alert (safety rule 2). See `pipeline/replay/METHODS.md`
