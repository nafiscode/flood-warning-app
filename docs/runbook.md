# Jaga runbook

For admins on shift and for the owner. What to do when something Jaga depends on stops working, and
how to hand a shift over. Written for the 2026 season (A10); update it whenever a step here turns out
wrong.

**The first rule of every section:** people in danger must still reach help. Hotlines 1784 (DDPM),
1669 (medical), 191 (police) and 199 (fire) are on every screen and work offline. Nothing in this
runbook ever asks anyone to wait for Jaga.

Times below are Thailand time (UTC+7). The owner works in UTC+3.

## Who does what

| Role | Can do |
| --- | --- |
| Admin on shift | Watch `/admin/signals`, `/admin/war-room` and `/admin/alerts`; issue, extend and cancel alerts; answer the automated alarm; post announcements; write the handover note. |
| Owner (super admin) | Everything above, plus Vercel, Supabase, Cloudflare, LINE Official Account Manager and GitHub. The only person who can change settings outside the app. |

Keep the owner's phone number and a second contact in the admins' own group chat, not in this file
(the repo is public).

## Where to look first

- **`/admin/signals`**: every feed's last reading and its age. A grey "no recent data" means the feed
  is late, not that the river is low.
- **`/admin/alerts`**: alerts in force, the automated alarm log (`#auto-alarms`) and the LINE quota
  bar (warns at 70% and 90%).
- **`/admin/log`**: the audit log, for "who did that?".
- Scheduled jobs (owner only): Supabase dashboard → the live project → Integrations → Cron → Jobs.
  Six jobs: `jaga-gauge-readings` (every 15 min), `jaga-dam-readings` (hourly at :07),
  `jaga-signal-forecasts` (hourly at :11), `jaga-auto-alarm` (every 5 min), `jaga-push-tick`
  (every minute: sends pushes and LINE messages for requests for help), `jaga-usage-rollup` (nightly).

## A data source is down

Jaga keeps showing the last good reading with its time. Nothing on screen turns "normal" because a
feed stopped, and the automated alarm never fires on old readings (it needs two recent ones).

| Source | What breaks | What the admin does |
| --- | --- | --- |
| ThaiWater gauges (`jaga-gauge-readings`) | Gauge figures go grey ("no recent data"); the automated alarm stays quiet for those gauges. RID's gauges are often 6–9 h behind on a normal day; that alone is not an outage. | Check thaiwater.net in a browser. If gauges in your zone are stale during rain, watch the river by other means (RID and DDPM provincial pages, the local network) and issue alerts by hand. Post an announcement only if people are asking. Tell the owner if it lasts over 2 h. |
| Bang Lang dam feed (`jaga-dam-readings`) | The dam card shows its last reading and its age; past 12 h it is marked stale. | Ask EGAT / the dam directly if a release is suspected. A release notice can still be sent from `/admin/dam-release` with figures typed in, and the dam's own operator can send it from `/authority/dam` without the feed at all. |
| Open-Meteo (rain forecast, GloFAS, tide) | The signal dashboard's forecast boxes go stale; weather pages and the sea card say the data is old. | Use TMD (tmd.go.th, 1182) for rain and sea. Forecasts are advice only; nothing is auto-published from them. |
| TMD's feeds (`data.tmd.go.th`: the warnings quoted on the home and weather screens, and the station rain on the weather page) | TMD's warning card and the measured-rain card simply do not appear. It looks exactly like a quiet day, which is the one thing to know: **its absence is not an all-clear**. Nothing else on the screen is affected. | Check tmd.go.th in a browser, or call 1182, and read TMD's notice there. If a TMD warning is running that residents should know about, say so in a Jaga announcement in your own words - never copy it in as an alert. Tell the owner if it lasts a day. |
| TMD's forecast model (`data.tmd.go.th/nwpapi`, needs `TMD_NWP_TOKEN`) | The two-model comparison card on the weather page is not drawn at all; Open-Meteo's forecast is shown alone, as it was before 19 Nov 2026. No error and no gap. | Most likely the token expired - this one runs out **19 Nov 2027** - or the monthly limit was hit (60 requests a minute, 100,000 data points an hour; the cached route is far under both). Register again at data.tmd.go.th/nwpapi/register, make a new token and set it in Vercel and `.env.local`. Nothing is urgent: no alert, level or decision depends on this card. |
| GISTDA satellite flood layer | The satellite switch on the map says the layer is not available. | Nothing urgent. Tell the owner if it lasts a day. |
| Map tiles (OpenFreeMap, Esri, Jaga's own tiles) | The map's background or flood-risk colours do not draw. The home screen, alerts, safe places and SOS do not need the map. | Nothing for the admin. The owner checks tiles.jagaapp.org and Cloudflare. Esri falls back to the free satellite by itself. |

## Supabase is down (the database, sign-in and storage)

What still works without it: the app shell, each phone's last saved alert status, its top-3 safe
places, the hotlines and the SOS queue (requests wait on the phone and are sent when the database
answers). What stops: new alerts, the console, the war room, sign-in, sending queued requests,
web push and LINE messages for requests.

1. **Confirm it:** status.supabase.com, and whether `/admin/alerts` loads. If only one feature fails,
   it is probably not Supabase.
2. **Tell people through LINE directly** (owner, or an admin with access to LINE Official Account
   Manager): manager.line.biz → Jaga → Broadcast. Write in Thai first, Malay second. Say what is down,
   that requests for help on the phone are being kept and will be sent, and to call 1784 or 1669 in an
   emergency. **Never** put an alert level in this broadcast; levels come only from the reviewed
   templates once Jaga is back. A broadcast counts against the monthly LINE quota (one message per
   friend).
3. **Status page:** the owner edits the status note on GitHub (see "Static status page" below); the
   site redeploys in about 2 minutes, and the note shows on the status page without the database.
4. **Rescue teams** keep working from the case they already have open on their phone and by
   telephone. Admins call the teams they know are on duty.
5. **When it is back:** queued requests arrive by themselves within a minute or two. In the war room,
   check for requests that arrived late and give them priority. Send one LINE broadcast saying Jaga is
   back. Write the times into the handover note and tell the owner, who adds an entry to
   `docs/decisions.md` if anything should change.

### Static status page

`/status` (to be built in A10) reads a small file in the repo, not the database, so it works while
Supabase is down. The owner updates it from github.com: `public/status/notice.json` → edit → commit to
`main`. Leave the file empty (`{}`) when there is nothing to say.

## Vercel is down (the website)

Installed apps keep showing their saved status, safe places and hotlines, and keep requests in the
queue. Nobody new can open the site. Use the LINE broadcast as above. Check vercel-status.com; there
is nothing to fix on Jaga's side.

## Vercel's free plan limit is reached

Jaga is on Vercel Hobby for the 2026 launch (decision of 24 Oct 2026). Hobby cannot bill past its
limits, so it stops instead: 100 GB transfer, 1,000,000 CDN requests, 1,000,000 function calls and
4 CPU-hours a month. New visitors then see `503 DEPLOYMENT_PAUSED`. Installed apps keep their saved
status, safe places and hotlines, and an SOS sent meanwhile waits in the phone's queue with the SMS and
call buttons offered, because it goes through the site (`/api/sos`).

**Upgrade to Pro before that happens.** The owner does it: vercel.com → team → Settings → Billing →
Upgrade to Pro (about 2 minutes, $20 a month, can be undone later). Upgrade when any of these is true:

- Active CPU on Vercel → Usage is past 3 hours (75% of 4), or any other meter is at 50%. On 24 Oct, before launch, the
  meters read: transfer 3.6 GB (3.6%), CDN requests 192k (19%), function calls 94k (9%), active CPU 1h 52m
  (47%). CPU is the tight one: look at it twice a day around launch and on any day with an alert.
- Before the season's first Warning or Evacuate for a wide area, or when heavy rain is forecast.
- Before the donation feature is switched on or any admin stipend is paid: Vercel counts payment for
  producing or hosting the site as commercial use (asking for donations alone is not).
- At once, if visitors see `503 DEPLOYMENT_PAUSED`. Vercel's guide says upgrading resolves the pause; it
  does not say whether it is instant, so also post a notice in `public/status/notice.json` and send the
  LINE broadcast while it clears.

The admin page `/admin/plans` shows how close Vercel is, with an estimate of the date; the super admin is pushed when it reaches "Upgrade now". Mark it upgraded there afterwards so the warnings stop.

Afterwards, record it in `docs/decisions.md` and set the Vercel spend notification to notify only,
with no automatic action (a budget action can pause the deployment).

## Supabase's free plan: a paused project, size, and no backups

Jaga launches on the free Supabase project `jaga-dev` (decision of 24 Oct 2026). From Supabase's own
pages: free projects "may" be paused after a week of low activity; daily backups exist only on Pro and
free projects are told to export their own data; the limits are 500 MB of database and 5 GB of
egress a month, counted per billing cycle (the owner's runs 28th to 28th; it resets, it is not a deadline). On 24 Oct
Supabase showed the database at 71 MB (14%), egress 1.24 GB (25%) and log ingestion 0.4 of 1 GB (40%, a limit it
marks as upcoming).

- **If the project is paused:** the alerts, requests for help and the consoles stop. Restore it from
  Dashboard → `jaga-dev` → Restore project (a few minutes), post a notice in
  `public/status/notice.json` and send the LINE broadcast meanwhile. Installed phones keep their saved
  status and hotlines and queue an SOS.
- **Backups:** `npm run db:dump` writes a dump to `../jaga-backups/`, outside the repo (it holds phone numbers
  and request locations, so it stays off GitHub, shared drives and chat). Take one before every migration
  and each week; the first was taken on 24 Oct (4.4 MB, 116 tables). A restore into a scratch project
  has not been tested yet.
- **Upgrade to Pro** ($25 a month, Dashboard → organisation → Billing): when the database passes 300 MB
  or egress passes half the month's 5 GB; before the season's first wide Warning or Evacuate; the day a
  sponsor's credit arrives; and at once after any pause. Pro also lets the refresh-token revocation be
  turned off (admins on the iPhone home-screen app stop being signed out) and gives daily backups.
  A separate paid `jaga-live` project is optional then (tracker walkthrough 7 keeps the steps).
- `/admin/plans` shows the same for Supabase (size, egress, the provider's Disk IO warning) with the heaviest tables and the cron list, and pushes the super admin at "Upgrade now". The nightly snapshot also keeps `cron.job_run_details` to seven days: it was never cleared, and the every-minute jobs write to it all day.
- The full RLS suite (about 4 hours, tens of thousands of small transactions) and the full e2e run are **left to CI**: on the free instance they are the likeliest cause of a burst that drains the Disk IO budget (decision 2026-11-28). On the laptop run one RLS file, with the owner's yes; before a heavy run, look at Supabase → Reports → Database → Disk IO, and stop if the budget is already low.
- **Never run `npm run db:reset`, the full e2e suite or the RLS suite against `jaga-dev` after launch**
  without asking: it is the live database now.

## The SMS provider fails

Jaga does not send SMS in 2026: phone sign-in stays off until a provider is chosen after launch, and
no request for help depends on SMS. If phone sign-in is later live and fails: people sign in with LINE,
admins with the email link, and teams waiting for verification are verified by a phone call. When
`NEXT_PUBLIC_PROJECT_LINE` is set, the SOS screen's "SMS instead" button goes to that number on the
person's own phone and does not depend on any provider.

## The LINE quota runs out

LINE's free plan allows 500 messages a month, and a message to 300 people counts as 300. The bar on
`/admin/alerts` warns at 70% and 90%.

- **At 70%:** tell the owner. Only the owner can change the LINE plan (it costs money).
- **At 90% or full:** alerts still go out by web push, and the app and its bell show them; only the
  LINE copy fails. Requests for help do not use LINE to reach teams' consoles, but the LINE offer and
  the "were you rescued?" question stop. Teams keep the console open.
- Do not send LINE broadcasts for anything but an outage while the quota is low.
- After a top-up or a plan change, nothing needs restarting; the next send uses it.

## The automated alarm has sent an alert

**Since 9 Nov 2026 the alarm does not wait for you.** When a ticked gauge's two latest readings
reach its threshold, Jaga publishes the alert in that tick and *then* tells every admin: the bell,
and a notification that shakes the way that level shakes. The alert is already in force when your
phone buzzes. The threshold is the gauge's own **Warning** level, the same one the public map
grades it on (`/admin/signals` shows all three); a zone's key gauge can also reach Evacuate, any
other gauge never says more than Warning on its own.

What to do when one arrives:

1. Open it from the notification or `/admin/alerts#auto-alarms`.
2. Check the gauge on `/admin/signals`: do the gauges upstream agree, and is the rise real?
3. If it is right, leave it and set the next-update time as you would for your own alert. If it is
   wrong, **cancel** it with a reason, or **replace** it with the right level - never delete it.
4. That **gauge** then stays quiet for 12 hours (`quiet_hours`) at that level or lower; a higher
   level publishes again at once. Until the per-gauge area migrations are applied, the whole zone
   stays quiet instead.
   Once `20261221090400` is applied, that quiet time also ends, for a gauge or a reservoir, and it
   can warn again:
   - after the alarm's own all-clear;
   - after **your** all-clear, so if the water is still high the alarm warns again within about five
     minutes (a reservoir only while it is still filling). The one exception: your all-clear put
     straight over the automatic all-clear, for the whole area (possible for about an hour, until
     that closes);
   - after you lower it (a Watch over a Warning), once the water rises 10 cm (river) or 1% of
     capacity (reservoir) above where it stood then. A higher level is never held back.
   **To stop a faulty gauge or reservoir reading: untick it first**, then cancel or all-clear its
   alert. An all-clear alone no longer stops it. The two margins are `lowered.river_m` and
   `lowered.reservoir_pct` in `system_settings.auto_alarm`; to change one, for example the river's
   to 15 cm:
   `update system_settings set value = jsonb_set(value, '{lowered,river_m}', '0.15') where key = 'auto_alarm';`
   A river hovering at its
   line can then send about four alerts and four all-clears a day; with `watch_line` on, each uses
   LINE messages. The levers are `clear.min_hours`, `clear.gauge_margin_m` and `watch_line`.

### To stop a whole zone (once the per-gauge area migrations are applied)

Cancelling one gauge's alert, or dismissing its draft, silences that gauge only. Another ticked
gauge of the zone that is above its line publishes at the next check, within five minutes, whether
or not any list has been reviewed. If the whole zone must stop:

1. On `/admin/signals`, **untick every gauge of the zone** first. A gauge of a neighbouring zone
   whose list reaches these tambons, and a reservoir above them, are ticked separately.
2. Dismiss any draft still waiting: unticking does not stop a draft already made.
3. Cancel the alerts that are wrong.
4. Watch the rivers yourself and publish by hand: no new automatic alarm will go out for this
   zone (an automatic all-clear for an alert still in force can). Tick the gauges again as
   soon as they can be trusted, and write it in the handover note.

### An all-clear that is waiting

The bell says "All-clear waiting" and `/admin/signals` says what holds it. A river's all-clear and,
once `20261221090350` is applied, a reservoir's wait for the same things. **Look at the river
first**: the hold is there because nobody knows it is down.

- **A gauge or reservoir that is high or silent over the same places:** unticking it releases the
  hold, but not if it is the alert's own, if its alert was replaced by this one, or if its
  automatic alert is still in force there.
- **Another alert in force there** (a person's, a release notice, or an automatic one that cannot
  clear yet): it holds until it clears, or somebody cancels or replaces it.
- **A dam release notice this alert replaced:** only a person lifts that.

Then a person publishes the all-clear, or replaces or cancels the alert.

### A draft that is waiting for you

One case still waits, and only this one: the reading moved faster than a river can
(`system_settings.auto_alarm.sanity`, 2 m an hour by default). Then nothing is published, every
admin's phone rings with a deadline, and the gauge is marked **"Reading looks wrong"** on
`/admin/signals`. Within the grace time (20 minutes):

1. Open the draft from the notification or `/admin/signals`.
2. Decide whether the gauge is broken or the river really did that.
3. **Send** it or **dismiss** it with a reason. If nobody does either, Jaga publishes it anyway at
   the end of the grace time - a broken sensor delays an alert, it never cancels one. If the river
   has gone back below by then, nothing is published.
4. Clear the suspect mark on `/admin/signals` once you trust the gauge again ("Believe this gauge
   again"). Until you do, every crossing on that gauge waits the grace time instead of going out
   at once.

### Applying the per-gauge area migrations

**First** run `npm run db:migrations`. `20261221090000` and `20261221090100` must show as not
applied. An earlier cut of both (21 December, same numbers, different contents) was on this branch;
if either was ever applied, `db:push` would silently skip the new file. Then stop and rewrite them
under new numbers.

Safest is to switch the `jaga-auto-alarm` cron job off just before the push and on again just after
it (no automatic alarm goes out meanwhile). After any push that stopped part way, also check
`/admin/alerts` for a lower alert published over a higher one. In the check below, 5a lists only
cancellations and dismissals: also look at every 5b gauge whose area has no alert at that level in
force.

Seven migrations, `20261221090000` to `20261221090400`, applied with the owner's yes. Each stops by
itself if a function it replaces is not the one it was written from. From the moment they are in,
quiet time belongs to each gauge, not the zone.

**Before**, run this against the database. It only reads.

```sql
begin read only;
-- 1. Each function is the one the migrations were written from. Any row that is not `true`: stop.
select v.name,
       coalesce(md5(replace(p.prosrc, E'\r', '')) = v.want, false) as as_expected
  from (values
    ('public.auto_alarm_check()', '6dcf0d387b19157ee6b123996545bf58'),
    ('public.auto_alarm_publish(uuid)', '025dcf3bc42ac6824353b385fc10bd8e'),
    ('public.auto_alarm_chain(uuid, text, public.alert_level, boolean)', '81df0f0c9af4200dd3e1cfbc6786d322'),
    ('public.auto_alarm_chain_head(uuid, text, public.alert_level, boolean)', 'bdbf5e4247b4724431e2b5e7cd0d763a'),
    ('public.tambon_level(text, public.hazard_type)', '6fd3d3ec9f60f50c8240a52ce5a0d48a'),
    ('public.admin_attention()', '4354bf067ff96eb992b8b793de5c8c2e'),
    ('public.gauge_at_watch()', '77df611cc2c001ec946b02dbfdac708d'),
    ('public.zone_water_falling()', '3defbdee2990b7d915b07f2f37940ce6')) as v (name, want)
  left join pg_proc p on p.oid = to_regprocedure(v.name);
-- 2. Answered drafts that hold back an all-clear now. 20261221090100 lets these alerts go, so
--    their all-clears may follow soon after it.
select x.id, coalesce(s.code, x.dam_code) as gauge_or_dam, x.level, x.created_at,
       x.supersedes as alert, a.level as alert_level,
       a.cancelled_at is null and a.superseded_by is null as alert_in_force
  from public.auto_alarm_events x
  left join public.stations s on s.id = x.station_id
  left join public.alerts a on a.id = x.supersedes
 where x.status = 'sent' and x.supersedes is not null
 order by x.created_at;
-- 3. Ticked gauges with no water level for 3 hours: each will hold the all-clears over its ground.
select s.code, o.ts as last_reading
  from public.auto_alarm_gauges g
  join public.stations s on s.id = g.station_id
  left join lateral (
    select ob.ts from public.observations ob
     where ob.station_id = s.id and ob.variable = 'water_level_msl' and ob.value is not null
     order by ob.ts desc limit 1) o on true
 where g.enabled and (o.ts is null or o.ts < now() - interval '3 hours')
 order by s.code;
-- 4. Alerts in force over the same tambons at different levels: people there will see the most
--    severe, no longer the newest.
select a.id as higher, a.level as higher_level, a.issued_at as higher_issued,
       b.id as lower, b.level as lower_level, b.issued_at as lower_issued,
       count(*) as shared_tambons
  from public.alerts a
  join public.alert_tambons ta on ta.alert_id = a.id
  join public.alert_tambons tb on tb.tambon = ta.tambon
  join public.alerts b on b.id = tb.alert_id
 where a.cancelled_at is null and a.superseded_by is null and not a.is_drill
   and b.cancelled_at is null and b.superseded_by is null and not b.is_drill
   and public.alert_rank(a.level) > public.alert_rank(b.level)
 group by a.id, b.id
 order by a.issued_at desc;
-- 5a. Alerts cancelled and drafts dismissed in the last 12 hours.
select 'alert cancelled' as what, a.id, a.level, a.is_drill,
       a.signals_snapshot ->> 'subject' as gauge_or_dam, a.cancelled_at as at
  from public.alerts a
 where a.cancelled_at > now() - interval '12 hours' and a.level <> 'return'
union all
select 'draft dismissed', x.id, x.level, null, coalesce(s.code, x.dam_code), x.decided_at
  from public.auto_alarm_events x
  left join public.stations s on s.id = x.station_id
 where x.status = 'dismissed' and x.decided_at > now() - interval '12 hours'
 order by at desc;
-- 5b. Ticked gauges at or above one of their lines now. With a row in 5a for the same zone, each
--     may publish within five minutes of the push.
select z.basin, s.code, r.level, r.value, r.threshold, r.observed_at
  from public.auto_alarm_gauges g
  join public.stations s on s.id = g.station_id
  join public.warning_zones z on z.id = s.zone_id
 cross join lateral public.auto_alarm_reading(s.id) r
 where g.enabled and r.level is not null
 order by z.basin, s.code;
rollback;
```

- **1** has any `false`: do not apply. Somebody changed that function since; the migration has to be
  written again from the live one.
- **2** has rows: those alerts can clear once the migrations are in. Check the rivers.
- **3** has rows: untick those gauges, or accept that they hold every all-clear over their zone.
- **4** has rows: people in the shared tambons will see the higher level. Cancel or replace the
  higher alert first if it is no longer true.
- **5a and 5b** both have rows: a gauge in 5b that was quiet only because of something in 5a will
  publish within five minutes. Decide about each before applying.

**If the push stops after `20261221090100` and before `20261221090200` is in**, the alarm warns by
area but its all-clears do not yet wait for the other rivers. Switch the alarm's job off until it
is resolved:

```sql
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'jaga-auto-alarm'), active := false);
```

**There are no automatic alarms, for rivers or reservoirs, while it is off**: tell every admin, and
have somebody watch the gauges and publish by hand. The same statement with `active := true` turns
it back on; check with `select jobname, active from cron.job where jobname = 'jaga-auto-alarm';`.
If only `20261221090300` and later are missing, the alarm can stay on; the rising-gauge bell and the
falling marker still go by zone, and a reservoir's all-clear does not yet wait as a river's does.

**Do not run the zone drills of the plan (Task 7, step 7) in flood season without the owner's say.**
While the mode is `drill`, no real automatic alert goes out anywhere.

## A dam operator has sent a release notice

The dam's own people can send the release notice themselves since 9 Nov 2026 (A12 part 2,
spec 15). It is **already published** when you hear about it - there is nothing to approve.

What you get: a line in the bell (`A dam operator has sent a release notice`) and one
notification per notice. Both take you to `/admin/alerts`.

What to do:

1. Read it. The notice names the dam, the release in m3/s, the time the gates opened and the
   expected arrival window, and its last line names the dam as the issuer, not you.
2. Decide whether it is enough. You can **extend** it (a new next-update time), **replace** it
   with a different level, or **cancel** it, all from `/admin/alerts` as with any alert. The level
   the dam chose is theirs; raising it is yours.
3. If the notice is marked **Drill**, nobody outside the admins saw or heard it. That is the dam
   rehearsing, and nothing is required of you.
4. If the dam says the gates have shut, a second alert supersedes the first **at the same level**
   and says the water is still on its way. That is correct and deliberate: closing the gates is
   not an all-clear. **Standing the level down is yours alone** - the operator cannot do it.

Giving a dam this power, or taking it away: `/admin/authorities`, on a verified unit that
registered as a dam operator, under "Dams it operates". Confirm with the dam by telephone that
these are its people before you tie it. Untying it takes effect at once. A unit that only operates
a dam deliberately gets none of a rescue team's reads - no request for help, no phone number, no
household data, no case board.

## A river has been rising for a week

Since 10 Nov 2026 (science plan Module 11) Jaga watches something slower than the alert thresholds:
how wet each catchment already is. When a zone's key gauge has risen on **five of the last seven
days** and the **fifteen-day** basin rain is in the **top third** of that basin's own record for the
month, one row is raised for you.

**Nothing has been published and nothing is waiting on a clock.** This is not the automated alarm.
There is no deadline, no draft that sends itself, and the level of every alert in force is
unchanged.

What you get: a silent line in the bell (`A river has been rising for a week`) and one notification
per episode, with the ordinary notice buzz - no alarm pattern, no repeated knock. Both take you to
`/admin/signals`.

What to do:

1. Read the figures in the zone's **"How wet this catchment already is"** block: the floor and how
   many of the last seven days it rose, the rain over 15 and 30 days and since 1 October, and where
   each of those sits in this gauge's or this basin's own record for the month. Open **Month by
   month** for the longer record.
2. **Read it beside the 72-hour rain, not instead of it.** This signal is not early: in November
   2025 at X.40A it would have spoken on the 23rd to the 27th and the river went over its bank on
   the 24th. What it tells you is that the ground has no storage left, so the next burst will do
   more than the same burst would in October.
3. If you agree, press **Start a Watch draft**. That opens the alert console with the zone's tambons
   ticked, the Watch template chosen and these figures as the note. You review the words and press
   send, as with any alert. Nothing is sent until you do.
4. Either way, write down what you decided: **I have acted on it** or **Dismiss**, with a note. That
   closes the line in the bell and is logged under your account. It does not publish anything.
5. The row closes itself when the zone goes quiet, so one spell of weather is one line, not one a
   day.

**When it says it cannot judge.** The block says so in words: a gap in the last eight days of
readings, fewer than fifteen whole days of rain, a gauge whose newest reading is over a day and a
half old, or a month with too little record. That is not "all clear" - it means this particular
signal is blind, and the gauges, the thresholds and the alarm are unaffected.

**What it deliberately does not do.** Whether the floor is above or below normal for the date is
shown as context and is **not** part of the rule: in November 2025 the floor at Yala sat in the
bottom third of its own record until two days before the river left its bank. Do not read a
below-normal floor as reassurance.

**The public map says it too** (10 Nov 2026). The laptop console's rivers card counts the rivers
that rose on five of the last seven days - the same rule, read per gauge from `station_status()` -
and a press on it opens those rivers first. It is the same measurement you are reading, so if you
dismiss a notice the card still shows the rise: the card reports, it does not judge. Only the
stations Module 11 keeps are counted there, and the card says how many of them it could judge.

The figures behind it are rebuilt after the season with `cd pipeline; uv run python -m season_state
run`, which writes `supabase/seed/61_season_state.sql`. The thresholds of the rule itself live in
`system_settings.season_state` and an admin can change them without a migration.

## An alert went out wrong

Never delete. Open it on `/admin/alerts` and either **replace** it (the new alert supersedes the old,
and people see the change) or **cancel** it with a reason. Then post an announcement if the wrong
alert reached many people. Write it into the handover note.

## Spam requests for help

Requests are never refused (safety rule 1). Repeats from one phone merge into its open case; above the
threshold new cases are flagged `suspected_spam`, but teams still see them with the flag. Admins
review them in the war room and can dismiss them in bulk. Never turn anything off to stop spam.

## Shift handover

At the end of every shift, the admin going off writes a note on `/admin/handover`:

1. Alerts in force, and when each one's next update is due.
2. Open requests for help nobody has taken, and any case that needs a call.
3. Feeds that are stale or down, and since when.
4. The automated alarm: rung and answered, dismissed, or published by itself.
5. LINE quota used this month.
6. Anything promised to someone (a call back, a team, a correction).

The admin coming on reads the last note, opens `/admin/alerts` and `/admin/war-room`, and writes a
one-line note of their own ("taken over, read the note of 06:00"). During Warning or Evacuate somewhere, there must always be one admin awake; arrange
the order in the admins' group chat before the season.

## Reloading the highway paths after a radar rerun (A19)

`/authority/highway-paths` reads two tables that the science pipeline fills. They hold nine flood
seasons of radar, so they change once a season at most — after `sar_floods` has a new season and
`highway_paths run` has been rerun on it. Nothing about this is urgent and nothing about it is
automatic: there is no cron, because a list of culverts to look at does not go stale in a week.

From `pipeline/`, in this order:

```
uv run python -m highway_paths fetch      # only if the OpenStreetMap cache is old
uv run python -m highway_paths run        # about 3 minutes
uv run python -m highway_paths load       # prints what it would write; writes nothing
uv run python -m highway_paths load --yes # replaces the previous run in one transaction
```

What to check before `--yes`:

- the project it names is the one you meant (it prints the Supabase ref and host);
- the section and class counts look like the run you just made (`out/highway_paths/summary.json`);
- the stretch count is in the usual range — 197 in the October 2026 run, of which 143 listed.

What `--yes` does and does not do:

- it replaces **every** row of `highway_sections` and `highway_stretches` in one transaction, so
  nobody can open the page onto half a load. If it fails anywhere, the old rows are still there;
- it **never touches `highway_stretch_notes`**. The offices' own notes are keyed on the stretch id
  with no foreign key precisely so that they outlive the pipeline's rows, and the loader prints how
  many it left alone. Check that number: it should not change;
- it writes nothing else. No alert, no notification, no suggestion (safety rule 2).

A stretch id can disappear in a rerun (its sections may no longer be flagged). The note written
against it stays readable and is simply no longer shown beside a stretch. If an office asks where
their note went, that is the answer — nothing was deleted.

If an office reports seeing nothing at all: check that their unit is `verified`, that it holds the
`planning` capability, and that its coverage includes at least one tambon of the province they are
asking about. The page shows the provinces their coverage reaches and no others; an admin sees all
four. If they see an empty list but the counts in the header, the run has no flagged stretch in
that province, which is a real answer.

## After any incident

Within a day: what happened, when, who noticed, what was done, what to change. A short entry in
`docs/decisions.md` if something changes; this runbook updated if a step was wrong.

## Season review: what people told us, and what changed (A15)

Once a season, after the flood peak and **before the next season starts**. It is the one meeting
that decides what gets built next, so it is driven by the record rather than by memory. Everything
below is on `/admin/feedback`.

1. **Clear the queue first.** Approve or refuse every comment still waiting for the public page.
   The rules are printed on that screen: a comment about the app may be shown; one that asserts
   anything about flooding, water levels or whether an area is safe stays admins-only even when it
   is true, and so does one carrying a phone number, an address, a plate, a named person or one
   SOS case. Nobody's words are ever edited - a comment is shown as it was written or not at all.
2. **The lowest-rated screens.** Read "By screen, worst first" with the answer counts beside it.
   A screen with four answers is a hint, not a finding; write down anything with twenty or more.
3. **The most frequent problems.** Read "What should be better", in order. For each of the top
   five, say which it is: built, planned, or not Jaga's to fix. Remember that **warned too late**
   and **warned too often** are both offered on purpose - a warning system fails in both
   directions, and the people living there are the only ones who can say which way it failed.
4. **Did the rating move?** Compare the average by month against last season's, and against the
   months the alerts went out. A rating that fell in a flood week is about the flood; one that
   fell in a quiet month is about the app.
5. **By language.** The Malay answers separately. A gap between the Thai and Malay averages is a
   translation problem, not a feature problem.
6. **Write what was done, in all three languages**, in "What was done about it" at the foot of the
   page, with the decision entry or commit beside it. That text is what the public page shows next
   to the count, and it is the half of that page that makes it a work list rather than a star
   rating. A weak point with nothing written against it shows "nothing done about this yet" in
   public, which is honest and uncomfortable, which is the point.
7. **Triage everything that is left**: new → read → planned / done / won't do, each with a note
   and, for planned and done, the decision entry or commit it led to.
8. **Answer the people who asked to be answered.** Every `done` item whose sender left a contact
   gets one short message saying what changed. The contact is revealed on a tap, and the tap is
   logged; closing the item clears it.
9. **Write the summary into `docs/decisions.md`**: the lowest-rated screens, the most frequent
   problems, what changed, and whether the rating moved. Then put the same findings on the public
   page beside the figures (step 6) - the public half and the decision log say the same thing or
   one of them is wrong.
10. **Export the CSV** (without contacts) and keep it with the season's other records.

Two things to check rather than assume, every season: that a figure is still being withheld below
twenty answers in a period, and that no feedback link or ask has crept onto an SOS, food-and-water,
report or alert screen, or onto the home screen while somewhere is at Warning or Evacuate. The
tests hold both (`tests/unit/feedback-gates.test.tsx`, `tests/rls/feedback.test.ts`), but a new
screen is a new chance to get it wrong.
