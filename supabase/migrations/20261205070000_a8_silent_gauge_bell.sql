-- An armed gauge that goes silent while its alert stands: tell the admins (the owner, 5 Dec 2026).
--
-- The automatic all-clear can only speak from fresh readings: `auto_alarm_gauge_cleared()` wants
-- the water clearly below the line that fired the alert, for several readings, none of them older
-- than `auto_alarm.max_age_h`. A gauge that stops reporting therefore leaves its own alert
-- standing for as long as nobody acts - with its level and its honest "not updated since" marker
-- (safety rule 3), but with no way back down. Proved on jaga-dev before this was written: with the
-- readings removed, the Warning stood and no all-clear was drafted, tick after tick.
--
-- Of the three ways out put to the owner they chose the one that keeps a person in it: the bell
-- rings for every admin, and the alert is left exactly as it is. Clearing on age alone was the
-- alternative and it is the one thing this must not do - it would say "safe to return" on no
-- evidence at all, which is the opposite of what the all-clear's hard test is for.
--
-- `silent_hours` is how long a watched gauge may say nothing before the admins are told. It
-- starts at 6: long enough that a missed quarter-hour or a feed hiccup is not a notification, short
-- enough that a dead sensor is found the same day. ThaiWater's own gauges report every 15 to 30
-- minutes, and `station_status()` has called a gauge silent after 6 hours since A8.
--
-- Only the bell: no push and no sound, like every other queue here (the owner, 22 Oct). A count
-- has no moment at which it happens.

update public.system_settings
   set value = value || jsonb_build_object('silent_hours', 6),
       note = note || ' `silent_hours`: how long an armed gauge may report nothing, while an '
                   || 'alert it raised is in force, before the admins'' bell says so.'
 where key = 'auto_alarm';

-------------------------------------------------------------------------------
-- Has this gauge gone quiet underneath an alert of its own making?
--
-- Three things must hold, and the first is what keeps the bell quiet in ordinary weather: there
-- has to be an automatic alert in force that this very gauge raised. An armed gauge that is
-- silent in a calm week is a thing for the gauge list, not for the bell.
-------------------------------------------------------------------------------
create function public.gauge_alert_went_silent(p_station uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.auto_alarm_events e
      join public.alerts a on a.id = e.alert_id
     where e.station_id = p_station
       and e.level in ('warning', 'evacuate')
       and a.cancelled_at is null and a.superseded_by is null
       -- and nothing has been read from it for silent_hours (or ever)
       and coalesce((select max(o.ts) from public.observations o
                      where o.station_id = p_station and o.variable = 'water_level_msl'),
                    '-infinity'::timestamptz)
           < now() - make_interval(hours => greatest(coalesce(
               (select (s.value ->> 'silent_hours')::integer from public.system_settings s
                 where s.key = 'auto_alarm'), 6), 1)))
$$;
revoke all on function public.gauge_alert_went_silent(uuid) from public, anon, authenticated;
comment on function public.gauge_alert_went_silent(uuid) is
  'True when an automatic alert this gauge raised is still in force and the gauge has reported '
  'nothing for auto_alarm.silent_hours - so the automatic all-clear cannot close it and a person '
  'must. Read by the admins'' bell.';

-------------------------------------------------------------------------------
-- The bell gains one line. This is the LIVE definition (pg_get_functiondef, 5 Dec 2026, which
-- carries the S11 season queue restored on 19 Nov and A12's dam lines) with that line appended
-- and nothing else touched - rebuilding it from the migration files is what reverted
-- admin_attention() once already (19 Nov, migration ..s11_season_notice_restore).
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
end $$;

revoke all on function public.admin_attention() from public, anon;
grant execute on function public.admin_attention() to authenticated;
