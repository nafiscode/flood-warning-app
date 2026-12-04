-- A river has crossed its Watch line and nobody is told (5 Dec 2026).
--
-- The gap, in the owner's own words on 4 Dec: "Still nothing tells you when a gauge crosses Watch.
-- Five rivers stood above their Watch lines this morning and the bell carried none of them." It
-- bit again overnight: X.174 at บ้านคลองหวะ passed its Watch of 5.90 m at about 01:00 Bangkok and
-- sat at 6.00 m for three hours with nothing said anywhere. The owner asked this morning to "fire
-- the alarm" for it - and the alarm was right to be silent, because it acts at Warning and above
-- and the river was 0.88 m below that. What was missing was not an alarm. It was a word to a
-- person.
--
-- So: one more line in the admins' bell, and nothing else. Watch is the level that says "get your
-- go-bag ready", and the owner's rule is that only a person issues one (safety rule 2). This
-- cannot publish, suggest a level, push, ring or send a LINE message. It counts rivers standing
-- above a line and names the highest, so an admin opening the console knows what the water is
-- doing before deciding whether to issue a Watch of their own.
--
-- Which gauges it counts:
--
--   * in a warning zone that has tambons - a gauge with nobody to warn is not news;
--   * in `season_baseflow`, which is the same test `admin_set_auto_alarm()` uses for its sweep: a
--     gauge whose reading is the river rather than the sea or a turbine. Without it the nine
--     tidal gauges would sit in the bell for half of every day and the line would be ignored
--     within a week;
--   * whose two newest readings are both inside `auto_alarm.watch_window_h` and both at or above
--     the gauge's own Watch - two, as everywhere else here, so one bad reading says nothing;
--   * and below Warning, because at Warning the automatic alarm speaks for itself on an armed
--     gauge and the admins are told by the bell's own alarm line.
--
-- It also stands down once an alert of Watch or worse is in force over that zone: the thing it
-- exists to prompt has then happened, by whatever hand.
--
-- Armed or not makes no difference. An unarmed river crossing its Watch is exactly the case a
-- person most needs to see, because nothing else will speak for it at all.
--
-- ## Why this has a window of its own, and what that says about the alarm
--
-- It does NOT use the alarm's `max_age_h` of 3 hours, and finding out why is the useful part of
-- writing it. X.174 reports hourly, and this morning its newest reading was 2.2 hours old. Two
-- readings inside a 3-hour window therefore did not exist: the newest was fresh, the one before it
-- was 3.2 hours old and out. The first draft of this line found nothing at all for the very gauge
-- the owner was asking about.
--
-- So this line looks back `watch_window_h` (6 hours), which holds a pair for an hourly gauge even
-- when the feed is running a couple of hours behind. It can afford to: it speaks to admins about a
-- river standing above a line, where a two-hour-old pair is still the truth.
--
-- **The alarm is deliberately left alone, and the owner should know what the same arithmetic means
-- there.** `auto_alarm_reading()` wants `confirm_readings` (2) inside `max_age_h` (3 h), so on an
-- hourly gauge whose feed is two hours behind the alarm cannot fire at all - not because the river
-- is low but because the pair is not there. Those are the owner's own figures for the one thing in
-- Jaga that publishes without a person, so they are not changed here on my own judgement.

-------------------------------------------------------------------------------
-- 1. Every gauge standing above its own Watch, with the figures to show an admin.
-------------------------------------------------------------------------------
-- The window is its own setting: see the note above on hourly gauges.
update public.system_settings
   set value = value || jsonb_build_object('watch_window_h', 6),
       note = note || ' `watch_window_h`: how far back the admins'' "a river has crossed its '
                   || 'Watch" line looks for two readings. Advisory only; the alarm itself still '
                   || 'uses max_age_h.'
 where key = 'auto_alarm';

create function public.gauge_at_watch()
returns table (station_id uuid, code text, basin text, value double precision,
               watch_m double precision, warning_m double precision, observed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with cfg as (
    select coalesce((s.value ->> 'watch_window_h')::double precision, 6) as age
      from public.system_settings s where s.key = 'auto_alarm'
  ),
  last2 as (
    select s.id,
           (array_agg(o.value order by o.ts desc))[1] as newest,
           (array_agg(o.value order by o.ts desc))[2] as before,
           (array_agg(o.ts order by o.ts desc))[1] as at,
           count(*) as k
      from public.stations s
      cross join cfg
      join lateral (
        select ob.value, ob.ts from public.observations ob
         where ob.station_id = s.id and ob.variable = 'water_level_msl' and ob.value is not null
           and ob.ts >= now() - make_interval(secs => (cfg.age * 3600)::integer)
         order by ob.ts desc limit 2) o on true
     group by s.id
  )
  select s.id, s.code, z.basin, l2.newest, gl.watch_m, gl.warning_m, l2.at
    from public.stations s
    join public.warning_zones z on z.id = s.zone_id
    join public.gauge_levels gl on gl.station_id = s.id
    join last2 l2 on l2.id = s.id
   where l2.k = 2
     and gl.watch_m is not null
     and l2.newest >= gl.watch_m
     and l2.before >= gl.watch_m
     -- Below Warning: above it the alarm and its own bell line have the floor.
     and (gl.warning_m is null or l2.newest < gl.warning_m)
     -- The reading is the river, not the sea or a turbine (same test as the arm-all sweep).
     and exists (select 1 from public.season_baseflow b where b.station_id = s.id)
     and exists (select 1 from public.warning_zone_tambons t where t.zone_id = z.id)
     -- Nothing of Watch or worse already in force over this zone, by any hand.
     and not exists (
       select 1 from public.alerts a
         join public.alert_tambons t on t.alert_id = a.id
         join public.warning_zone_tambons zt on zt.tambon_code = t.tambon and zt.zone_id = z.id
        where a.cancelled_at is null and a.superseded_by is null and not a.is_drill
          and public.alert_rank(a.level) >= public.alert_rank('watch'))
   order by (l2.newest - gl.watch_m) desc, s.code
$$;
revoke all on function public.gauge_at_watch() from public, anon, authenticated;
comment on function public.gauge_at_watch() is
  'River gauges standing above their own Watch level on their last two fresh readings, below '
  'Warning, in a zone with nobody warned yet. Advisory, for the admins'' bell only: it can never '
  'publish or suggest an alert (safety rule 2).';

-------------------------------------------------------------------------------
-- 2. The bell gains the line. This is the LIVE definition (pg_get_functiondef, 5 Dec 2026, with
--    the silent-gauge line of 20261205070000 already on it) plus one more, and nothing else
--    changed - rebuilding this function from the migration files reverted it once already
--    (19 Nov, ..s11_season_notice_restore).
-------------------------------------------------------------------------------
create or replace function public.admin_attention()
returns table (queue text, waiting integer, newest_id text, newest_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_only();

  -- Teams that have registered and are waiting to be verified.
  return query
  select 'units', count(*)::integer,
         (select u.id::text from public.authority_units u where u.status = 'pending'
           order by u.created_at desc limit 1),
         max(u.created_at)
    from public.authority_units u where u.status = 'pending';

  -- Residents' flood reports waiting to be moderated before they are shown to anyone.
  return query
  select 'reports', count(*)::integer,
         (select r.id::text from public.reports r where r.moderation_status = 'pending'
           order by r.created_at desc limit 1),
         max(r.created_at)
    from public.reports r where r.moderation_status = 'pending';

  -- A dam has graded "releasing" and raised a notice. Nothing has gone to anybody: a person
  -- reviews it and sends the release notice themselves (spec 15, safety rule 2).
  return query
  select 'damNotice', count(*)::integer,
         (select n.id::text from public.dam_notices n where n.status = 'open'
           order by n.raised_at desc limit 1),
         max(n.raised_at)
    from public.dam_notices n where n.status = 'open';

  -- Cases flagged as possible spam. They were delivered like any other (safety rule 1): this is
  -- the admin's chance to dismiss the flag, not to decide whether somebody gets help.
  return query
  select 'spam', count(*)::integer,
         (select v.sos_id::text from public.sos_review v
            join public.sos_requests s on s.id = v.sos_id
           where v.suspected_spam and v.spam_dismissed_at is null
           order by s.created_at desc limit 1),
         max(s.created_at)
    from public.sos_review v
    join public.sos_requests s on s.id = v.sos_id
   where v.suspected_spam and v.spam_dismissed_at is null;

  -- Cases that look like the same emergency reported twice, not yet merged or told apart.
  return query
  select 'duplicates', count(*)::integer,
         (select s.id::text from public.sos_requests s
           where s.possible_duplicate_of is not null and s.duplicate_of is null
           order by s.created_at desc limit 1),
         max(s.created_at)
    from public.sos_requests s
   where s.possible_duplicate_of is not null and s.duplicate_of is null;

  -- A team says it finished a rescue and nobody has confirmed it. The existing function owns the
  -- rule for how long is too long, so it is asked rather than second-guessed here.
  return query
  select 'unconfirmed', count(*)::integer, null::text, max(x.completed_at)
    from public.admin_unconfirmed_rescues() x where x.due;

  /*
   * An alert still in force whose next-update time has passed. The public already sees the grey
   * "not updated since" marker on it (safety rule 3) - this is the only line here that is not an
   * approval queue, and it is in the bell because the one thing worse than a stale alert is a
   * stale alert nobody has been told about. The admin extends, replaces or cancels it.
   */
  return query
  select 'staleAlerts', count(*)::integer,
         (select a.id::text from public.alerts a
           where a.cancelled_at is null and a.superseded_by is null
             and a.next_update_at < now()
           order by a.next_update_at desc limit 1),
         max(a.next_update_at)
    from public.alerts a
   where a.cancelled_at is null and a.superseded_by is null
     and a.next_update_at < now();

  /*
   * A12 part 2 (9 Nov 2026): a dam release notice the dam's own operator sent. This is not an
   * approval queue either - it has already gone out, by the owner's design - it is the admins
   * finding out, which spec 15 requires them to do at the same moment. Six hours, which is the
   * window in which an admin would extend, supersede or cancel it.
   */
  return query
  select 'operatorRelease', count(*)::integer,
         (select a.id::text from public.alerts a
           where a.signals_snapshot ->> 'sent_by' = 'operator'
             and a.issued_at > now() - interval '6 hours'
           order by a.issued_at desc limit 1),
         max(a.issued_at)
    from public.alerts a
   where a.signals_snapshot ->> 'sent_by' = 'operator'
     and a.issued_at > now() - interval '6 hours';

  -- A zone whose river has been rising for a week with the rain behind it (science plan Module 11).
  -- Nothing has gone to anybody but the admins: a person reads the figures and decides whether to
  -- send a Watch from the reviewed template (safety rule 2).
  return query
  select 'seasonNotice', count(*)::integer,
         (select n.id::text from public.season_notices n where n.status = 'open'
           order by n.raised_at desc limit 1),
         max(n.raised_at)
    from public.season_notices n where n.status = 'open';
  /*
   * An armed gauge that has stopped reporting while an alert it raised is still in force (5 Dec
   * 2026). Such an alert cannot close itself: the automatic all-clear needs fresh readings
   * showing the water clearly down, and a silent gauge has none, so the alert would stand with
   * its level and its grey "not updated since" marker until a person acted. Measured on jaga-dev
   * the day this was written: two armed gauges were stale, SKN002 by 36 hours.
   *
   * Not an approval queue, like staleAlerts and operatorRelease above it: nothing is waiting for
   * a yes. It is the admins finding out that the machine has gone deaf on a river it is watching,
   * so that a person can extend, supersede or cancel by hand. The owner chose this over clearing
   * such an alert on age alone, which would declare an area safe on no evidence.
   */
  return query
  select 'silentGauge', count(*)::integer,
         (select s.code from public.auto_alarm_gauges g
            join public.stations s on s.id = g.station_id
           where g.enabled and public.gauge_alert_went_silent(s.id)
           order by s.code limit 1),
         max((select max(o.ts) from public.observations o
               where o.station_id = s.id and o.variable = 'water_level_msl'))
    from public.auto_alarm_gauges g
    join public.stations s on s.id = g.station_id
   where g.enabled and public.gauge_alert_went_silent(s.id);
  /*
   * A river standing above its own Watch line with nobody warned yet (5 Dec 2026). Advisory, and
   * the quietest line here: no push, no ring, no suggestion of a level. A person decides whether
   * to issue a Watch (safety rule 2).
   */
  return query
  select 'gaugeWatch', count(*)::integer,
         (select w.code from public.gauge_at_watch() w limit 1),
         max(w.observed_at)
    from public.gauge_at_watch() w;
end $$;

revoke all on function public.admin_attention() from public, anon;
grant execute on function public.admin_attention() to authenticated;
