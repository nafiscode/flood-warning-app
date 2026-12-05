/*
 * The alarm publishes a Watch itself (the owner, 5 Dec 2026).
 *
 * Until now the automated alarm graded at the Warning line and above, and the events table
 * refused any other level: a Watch could only ever come from a person. So this morning X.174
 * (5.94 m against a 5.90 m Watch) and X.240 (21.40 m against 21.20 m) stood above their Watch
 * lines and nothing was published, correctly. The owner has decided that the alarm should speak
 * at a Watch too, and that gauges already standing above their Watch should fire now.
 *
 * This widens the one exception to safety rule 2 - the only path by which code publishes - so the
 * reasoning is written out here in full.
 *
 * WHAT IS UNCHANGED, and it is nearly everything:
 *   - Two fresh readings are still needed, both at or above the line, inside `max_age_h` (3 h).
 *   - The sanity guard still holds a reading that moved faster than a river can (2 m/h): a Watch
 *     from a broken sensor waits out its grace time like any other draft.
 *   - A gauge must still be ticked by an admin, and the alert still carries that admin as its
 *     issuer, marked not reviewed, and is written to `audit_log`.
 *   - The quiet window (12 h) and the "something of this level or worse is already in force"
 *     guard still hold, so a river hovering around its Watch line cannot pump out alerts: one
 *     Watch per zone, and no Watch at all while a Watch or worse stands.
 *   - A Watch in a zone does NOT stop the Warning that may follow: the guards compare rank, and
 *     since this morning a step up supersedes what it covers (20261205143000), so the zone reads
 *     as one alert at one level.
 *
 * WHAT IS NEW:
 *   - `auto_alarm_reading()` gains a Watch rung, below the Warning one: the zone's own Watch
 *     level for a key gauge (`key_level_m`, which already carries one for all five zones), else
 *     the gauge's own `gauge_levels.watch_m`. Every armed gauge has one.
 *   - The automatic all-clear now answers a Watch as well, by the same test as any other level:
 *     clearly below the line that fired it (0.30 m), two fresh readings, after six hours, and
 *     with the rain asked. Without this a Watch the alarm published could never close itself.
 *   - A Watch goes out by PUSH ONLY unless `auto_alarm.watch_line` is turned on. This is the one
 *     judgement in this migration and it is about delivery, not about the alert: LINE allows 500
 *     messages a month on the free plan, 13 are spent so far in December, and one send reaches up
 *     to 134 followers. A Watch is the most frequent level by far, and a quota spent on Watches
 *     is a quota missing when an Evacuate needs it. Push is the primary channel and is unmetered.
 *     `update public.system_settings set value = value || '{"watch_line": true}'::jsonb where key
 *     = 'auto_alarm';` turns LINE on for Watches too.
 *   - An all-clear now travels exactly the roads of the alert it answers (`old.channels`), so the
 *     all-clear of a push-only Watch does not spend a LINE message of its own.
 *
 * HOW OFTEN THIS WILL SPEAK, measured on the 60 days to 5 Dec 2026 across the 28 armed gauges:
 * 21 of them did not cross their Watch line once. The others: X.73 67 readings of 1,103,
 * SKN003 63 of 4,799, X.174 27 of 1,119, X.240 5 of 1,120, SKN001 5 of 4,776, SKN002 3 of 1,193.
 * With the quiet window that is a handful of episodes a season, not a stream.
 *
 * ONE THING FOR THE OWNER TO LOOK AT, not changed here: X.77 is armed but is not in
 * `season_baseflow`, the test for "this reading is the river, not the sea or a turbine". It sits
 * at 35.1 m against a 37.4 m Watch, so nothing is imminent, and its position is already disputed
 * by 24 km on the tracker. It is worth deciding before a tide publishes something.
 */

-------------------------------------------------------------------------------
-- 1. The table must allow the level at all.
-------------------------------------------------------------------------------
alter table public.auto_alarm_events
  drop constraint if exists auto_alarm_events_level_check;
alter table public.auto_alarm_events
  add constraint auto_alarm_events_level_check
  check (level = any (array['watch'::public.alert_level, 'warning'::public.alert_level,
                            'evacuate'::public.alert_level, 'return'::public.alert_level]));

-------------------------------------------------------------------------------
-- 2. The switch for the Watch's LINE leg, off to begin with.
-------------------------------------------------------------------------------
update public.system_settings
   set value = value || jsonb_build_object('watch_line', false),
       note = note || ' `watch_line`: whether an automatic Watch also goes out by LINE. Off, so '
                   || 'the month''s 500 LINE messages are kept for Warning and Evacuate; a Watch '
                   || 'still reaches everyone by push.'
 where key = 'auto_alarm';

-------------------------------------------------------------------------------
-- 3. The reading, with a Watch rung under the Warning one.
--    The LIVE definition of 5 Dec 2026 with that rung added and nothing else changed.
-------------------------------------------------------------------------------
create or replace function public.auto_alarm_reading(p_station uuid) returns TABLE(level alert_level, value double precision, threshold double precision, observed_at timestamp with time zone)
language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  n integer := coalesce((cfg ->> 'confirm_readings')::integer, 2);
  age double precision := coalesce((cfg ->> 'max_age_h')::double precision, 3);
  st public.stations;
  roles jsonb;
  key_levels jsonb;
  own_warn double precision;
  own_watch double precision;
  lo double precision;
  checked record;
begin
  select * into st from public.stations where id = p_station;
  if st.id is null or st.zone_id is null then return; end if;
  roles := (select s.value -> 'zones' -> (select z.basin from public.warning_zones z where z.id = st.zone_id) -> 'gauges'
              from public.system_settings s where s.key = 'signal_feed');
  select t.levels into key_levels from public.thresholds t where t.zone_id = st.zone_id and t.signal = 'key_level_m';
  -- The gauge's own Warning; its Evacuate, then its bank, only for a gauge that has no Warning set.
  select coalesce(g.warning_m, g.evacuate_m, st.warning_m) into own_warn
    from public.gauge_levels g where g.station_id = p_station;
  own_warn := coalesce(own_warn, st.warning_m);
  -- Its own Watch line. Every armed gauge has one (gauge_levels, loaded 24 Nov); a gauge without
  -- one simply has no Watch rung, exactly as a gauge without a Warning has no Warning rung.
  select g.watch_m into own_watch from public.gauge_levels g where g.station_id = p_station;

  select count(*) as k, min(o.value) as least, max(o.ts) as at,
         (array_agg(o.value order by o.ts desc))[1] as last
    into checked
    from (select ob.value, ob.ts from public.observations ob
           where ob.station_id = p_station and ob.variable = 'water_level_msl' and ob.value is not null
             and ob.ts >= now() - make_interval(secs => (age * 3600)::integer)
           order by ob.ts desc limit n) o;
  if checked.k < n then return; end if;

  if st.thaiwater_id is not null and (roles ->> 'key')::bigint = st.thaiwater_id and key_levels is not null then
    lo := (key_levels ->> 'evacuate')::double precision;
    if lo is not null and checked.least >= lo then
      return query select 'evacuate'::public.alert_level, checked.last, lo, checked.at; return;
    end if;
    lo := (key_levels ->> 'warning')::double precision;
    if lo is not null and checked.least >= lo then
      return query select 'warning'::public.alert_level, checked.last, lo, checked.at; return;
    end if;
    -- The zone's own Watch line, else the gauge's (the owner, 5 Dec 2026).
    lo := coalesce((key_levels ->> 'watch')::double precision, own_watch);
    if lo is not null and checked.least >= lo then
      return query select 'watch'::public.alert_level, checked.last, lo, checked.at; return;
    end if;
  else
    if own_warn is not null and checked.least >= own_warn then
      return query select 'warning'::public.alert_level, checked.last, own_warn, checked.at;
      return;
    end if;
    if own_watch is not null and checked.least >= own_watch then
      return query select 'watch'::public.alert_level, checked.last, own_watch, checked.at;
      return;
    end if;
  end if;
end $$
;

-------------------------------------------------------------------------------
-- 4. The tick: the all-clear now answers a Watch as well. The LIVE definition (so it carries
--    the rain guard of ..a8_all_clear_rain and the chain of ..a8_alert_chain) with that one
--    list widened.
-------------------------------------------------------------------------------
create or replace function public.auto_alarm_check() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  grace integer := coalesce((cfg ->> 'grace_minutes')::integer, 20);
  quiet integer := coalesce((cfg ->> 'quiet_hours')::integer, 12);
  stood integer := coalesce((cfg -> 'clear' ->> 'min_hours')::integer, 6);
  g record;
  r record;
  e record;
  n integer := 0;
  v_new uuid;
  v_hold text;
  v_rain text;
  v_chain uuid;
  v_drill boolean := coalesce(cfg ->> 'mode', 'drill') <> 'real';
begin
  for g in select a.station_id, s.zone_id, s.code from public.auto_alarm_gauges a
             join public.stations s on s.id = a.station_id
            where a.enabled and s.zone_id is not null
              and exists (select 1 from public.warning_zone_tambons t
                           where t.zone_id = s.zone_id) loop
    select * into r from public.auto_alarm_reading(g.station_id);
    continue when r.level is null;
    continue when exists (
      select 1 from public.auto_alarm_events x
       where x.zone_id = g.zone_id and x.level <> 'return'
         and public.alert_rank(x.level) >= public.alert_rank(r.level)
         and (x.status = 'pending' or x.created_at > now() - make_interval(hours => quiet))
         and x.status in ('pending', 'sent', 'auto_published', 'dismissed'));
    continue when exists (
      select 1 from public.alerts al join public.alert_tambons at on at.alert_id = al.id
        join public.warning_zone_tambons zt on zt.tambon_code = at.tambon
         and zt.zone_id = g.zone_id
       where al.cancelled_at is null and al.superseded_by is null and not al.is_drill
         and public.alert_rank(al.level) >= public.alert_rank(r.level)
         and al.issued_at > now() - interval '48 hours');
    update public.auto_alarm_events set status = 'replaced', decided_at = now()
     where zone_id = g.zone_id and status = 'pending';
    v_hold := public.auto_alarm_suspect(g.station_id);
    -- The alert this one carries on from, if the zone is already under a lower one (5 Dec 2026).
    -- Decided again at publishing time, because a held draft can wait out its grace period.
    v_chain := public.auto_alarm_chain_head(g.zone_id, null, r.level, v_drill);
    insert into public.auto_alarm_events (zone_id, station_id, level, value, threshold,
                                          observed_at, deadline, held_reason, supersedes)
      values (g.zone_id, g.station_id, r.level, r.value, r.threshold, r.observed_at,
              case when v_hold is null then now() else now() + make_interval(mins => grace) end,
              v_hold, v_chain)
      returning id into v_new;
    perform public.auto_alarm_decide(v_new, g.code, v_hold, g.station_id);
    n := n + 1;
  end loop;

  for g in select a.dam_code, d.name ->> 'th' as name from public.auto_alarm_dams a
             join public.dams d on d.code = a.dam_code
            where a.enabled
              and exists (select 1 from public.dam_tambons t
                           where t.dam_code = d.code and t.source = d.geometry_source) loop
    select * into r from public.auto_alarm_reservoir_reading(g.dam_code);
    continue when r.level is null;
    continue when exists (
      select 1 from public.auto_alarm_events x
       where x.dam_code = g.dam_code and x.level <> 'return'
         and public.alert_rank(x.level) >= public.alert_rank(r.level)
         and (x.status = 'pending' or x.created_at > now() - make_interval(hours => quiet))
         and x.status in ('pending', 'sent', 'auto_published', 'dismissed'));
    continue when exists (
      select 1 from public.alerts al join public.alert_tambons at on at.alert_id = al.id
        join public.dam_tambons dt on dt.tambon_code = at.tambon and dt.dam_code = g.dam_code
        join public.dams d on d.code = dt.dam_code and d.geometry_source = dt.source
       where al.cancelled_at is null and al.superseded_by is null and not al.is_drill
         and public.alert_rank(al.level) >= public.alert_rank(r.level)
         and al.issued_at > now() - interval '48 hours');
    update public.auto_alarm_events set status = 'replaced', decided_at = now()
     where dam_code = g.dam_code and status = 'pending';
    v_hold := public.auto_alarm_reservoir_suspect(g.dam_code);
    v_chain := public.auto_alarm_chain_head(null, g.dam_code, r.level, v_drill);
    insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                          deadline, held_reason, supersedes)
      values (g.dam_code, r.level, r.value, r.threshold, r.observed_at,
              case when v_hold is null then now() else now() + make_interval(mins => grace) end,
              v_hold, v_chain)
      returning id into v_new;
    perform public.auto_alarm_decide(v_new, g.dam_code, v_hold, null);
    n := n + 1;
  end loop;

  -- The all-clear. Every alert this path published that is still in force, has stood long
  -- enough, and whose water is clearly back down.
  for e in select x.id as event, x.dam_code, x.station_id, x.zone_id, x.threshold, x.level,
                  a.id as alert, coalesce(s.code, x.dam_code) as code
             from public.auto_alarm_events x
             join public.alerts a on a.id = x.alert_id
             left join public.stations s on s.id = x.station_id
            where x.status = 'auto_published' and x.level in ('watch', 'warning', 'evacuate')
              and a.superseded_by is null and a.cancelled_at is null
              and a.issued_at <= now() - make_interval(hours => stood)
              and not exists (select 1 from public.auto_alarm_events y
                               where y.status = 'pending'
                                 and (y.dam_code is not distinct from x.dam_code)
                                 and (y.zone_id is not distinct from x.zone_id))
              and not exists (select 1 from public.auto_alarm_events y
                               where y.supersedes = a.id
                                 and y.status in ('pending', 'sent', 'auto_published')) loop
    if e.dam_code is not null then
      select * into r from public.auto_alarm_reservoir_cleared(e.dam_code);
      v_hold := public.auto_alarm_reservoir_suspect(e.dam_code);
    else
      select * into r from public.auto_alarm_gauge_cleared(e.station_id, e.threshold);
      v_hold := public.auto_alarm_suspect(e.station_id);
    end if;
    continue when r.observed_at is null;

    -- The water is down. Is it still raining on the zone? (5 Dec 2026.) A reservoir notice
    -- covers the tambons below a dam rather than a basin, so it has no zone rain to read.
    v_rain := public.auto_alarm_rain_holds(e.zone_id);
    if v_rain is not null then
      -- Said once an hour at most, so a long wet spell leaves one legible trail in the log
      -- rather than a row every five minutes.
      if not exists (select 1 from public.audit_log l
                      -- audit_log.entity_id is text, so the uuid is cast; an implicit cast
                      -- works on insert but not in a comparison.
                      where l.action = 'auto_all_clear_held' and l.entity_id = e.alert::text
                        and l.ts > now() - interval '1 hour') then
        insert into public.audit_log (actor, action, entity, entity_id, details)
          values (null, 'auto_all_clear_held', 'alerts', e.alert,
                  jsonb_build_object('event', e.event, 'zone', e.zone_id, 'reason', v_rain,
                                     'value', r.value, 'threshold', r.threshold));
      end if;
      continue;
    end if;

    insert into public.auto_alarm_events (zone_id, dam_code, station_id, level, value, threshold,
                                          observed_at, deadline, supersedes, held_reason)
      select x.zone_id, x.dam_code, x.station_id, 'return', r.value, r.threshold, r.observed_at,
             case when v_hold is null then now() else now() + make_interval(mins => grace) end,
             e.alert, v_hold
        from public.auto_alarm_events x where x.id = e.event
      returning id into v_new;
    perform public.auto_alarm_decide(v_new, e.code, v_hold, e.station_id);
    n := n + 1;
  end loop;

  -- Held drafts whose grace time has run out: the old path, unchanged but for the audit word.
  for e in select * from public.auto_alarm_events where status = 'pending' and deadline <= now() loop
    -- A person acted on the same ground meanwhile: theirs stands.
    if e.level <> 'return' and e.zone_id is not null and exists (
         select 1 from public.alerts al join public.alert_tambons at on at.alert_id = al.id
           join public.warning_zone_tambons zt on zt.tambon_code = at.tambon
            and zt.zone_id = e.zone_id
          where al.issued_at >= e.created_at and al.cancelled_at is null and not al.is_drill
            and public.alert_rank(al.level) >= public.alert_rank(e.level)) then
      update public.auto_alarm_events set status = 'sent', decided_at = now() where id = e.id;
      continue;
    end if;
    if e.level <> 'return' and e.dam_code is not null and exists (
         select 1 from public.alerts al join public.alert_tambons at on at.alert_id = al.id
           join public.dam_tambons dt on dt.tambon_code = at.tambon and dt.dam_code = e.dam_code
           join public.dams d on d.code = dt.dam_code and d.geometry_source = dt.source
          where al.issued_at >= e.created_at and al.cancelled_at is null and not al.is_drill
            and public.alert_rank(al.level) >= public.alert_rank(e.level)) then
      update public.auto_alarm_events set status = 'sent', decided_at = now() where id = e.id;
      continue;
    end if;
    -- Read again at the end of the grace time. An alarm that is no longer reached, or an
    -- all-clear whose water has come back up, publishes nothing.
    if e.level = 'return' then
      if e.dam_code is not null then
        select * into r from public.auto_alarm_reservoir_cleared(e.dam_code);
      else
        select * into r from public.auto_alarm_gauge_cleared(
          e.station_id,
          e.threshold + coalesce((cfg -> 'clear' ->> 'gauge_margin_m')::double precision, 0.3));
      end if;
      if r.observed_at is null then
        update public.auto_alarm_events set status = 'lapsed', decided_at = now(),
               note = 'the water was not still down at the end of the grace time' where id = e.id;
        continue;
      end if;
      -- Asked again here for the same reason it is asked above: a draft held for the admins may
      -- have been overtaken by new rain. It lapses rather than publishes, and the all-clear loop
      -- is free to draft another the moment the rain eases - a lapsed event blocks nothing.
      v_rain := public.auto_alarm_rain_holds(e.zone_id);
      if v_rain is not null then
        update public.auto_alarm_events set status = 'lapsed', decided_at = now(),
               note = 'rain still falling on the zone: ' || v_rain where id = e.id;
        continue;
      end if;
    else
      if e.dam_code is not null then
        select * into r from public.auto_alarm_reservoir_reading(e.dam_code);
      else
        select * into r from public.auto_alarm_reading(e.station_id);
      end if;
      if r.level is null or public.alert_rank(r.level) < public.alert_rank(e.level) then
        update public.auto_alarm_events set status = 'lapsed', decided_at = now(),
               note = case when e.dam_code is not null
                           then 'the reservoir no longer reached the share at the end of the grace time'
                           else 'the reading no longer reached the threshold at the end of the grace time'
                      end
         where id = e.id;
        continue;
      end if;
    end if;
    perform public.auto_alarm_publish(e.id);
    n := n + 1;
  end loop;
  return n;
end $$
;

-------------------------------------------------------------------------------
-- 5. Publishing: the Watch's roads, and an all-clear travelling its alert's. Again the LIVE
--    definition with those two changes only.
-------------------------------------------------------------------------------
create or replace function public.auto_alarm_publish(p_event uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  e public.auto_alarm_events;
  tpl uuid;
  codes text[];
  issuer uuid;
  subject text;
  detail text;
  hours integer;
  drill boolean;
  audience text[];
  old public.alerts;
  f record;
  v_alert uuid;
  v_covered uuid[];
  v_channels text[];
begin
  select * into e from public.auto_alarm_events where id = p_event for update;
  drill := coalesce(cfg ->> 'mode', 'drill') <> 'real';
  -- A drill published by the alarm is sent, so it proves the road a real alert travels
  -- (migration 20261020220000). A real alert never carries an audience.
  audience := case when drill then coalesce(
      (select array_agg(value) from jsonb_array_elements_text(cfg -> 'drill_audience') as value),
      '{}'::text[]) else '{}'::text[] end;

  if e.dam_code is not null then
    select array_agg(t.tambon_code order by t.tambon_code) into codes
      from public.dam_tambons t
      join public.dams d on d.code = t.dam_code and d.geometry_source = t.source
     where t.dam_code = e.dam_code;
    select g.set_by into issuer from public.auto_alarm_dams g where g.dam_code = e.dam_code;
    select coalesce(d.name ->> 'th', d.code) into subject from public.dams d
     where d.code = e.dam_code;
    hours := coalesce((cfg -> 'reservoir' ->> 'next_update_h')::integer, 12);
    detail := format('%s %s Mm3 (%s Mm3) %s', subject, round(e.value::numeric, 2),
                     round(e.threshold::numeric, 2),
                     to_char(e.observed_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'));
  else
    select array_agg(t.tambon_code order by t.tambon_code) into codes
      from public.warning_zone_tambons t where t.zone_id = e.zone_id;
    select g.set_by into issuer from public.auto_alarm_gauges g where g.station_id = e.station_id;
    select s.code into subject from public.stations s where s.id = e.station_id;
    hours := coalesce((cfg ->> 'next_update_h')::integer, 3);
    detail := format('%s %s m (%s m) %s', subject, round(e.value::numeric, 2),
                     round(e.threshold::numeric, 2),
                     to_char(e.observed_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'));
  end if;

  if e.level = 'return' then
    select x.id into tpl from public.alert_templates x where x.code = 'flood_return' and x.active;
    hours := coalesce((cfg -> 'clear' ->> 'next_update_h')::integer, 24);
    -- The alert being answered must still be in force, and the area is the one it covered, not
    -- whatever the zone looks like now: the all-clear reaches exactly the people who were warned.
    select a.* into old from public.alerts a where a.id = e.supersedes for update;
    if old.id is null or old.superseded_by is not null or old.cancelled_at is not null then
      update public.auto_alarm_events set status = 'lapsed', decided_at = now(),
             note = 'the alert it would have replaced is no longer in force' where id = p_event;
      return null;
    end if;
    select array_agg(t.tambon order by t.tambon) into codes
      from public.alert_tambons t where t.alert_id = old.id;
    -- A drill clears a drill and a real alert clears a real one; never across.
    drill := old.is_drill;
    audience := old.drill_audience;
    issuer := coalesce(old.issued_by, issuer);
    -- An all-clear travels exactly the roads the alert it answers travelled: there is no sense in
    -- spending a LINE message to lift an alert LINE never carried.
    v_channels := old.channels;
  else
    if e.dam_code is not null then
      select x.id into tpl from public.alert_templates x
        where x.code = 'reservoir_full_warning' and x.active;
    else
      select x.id into tpl from public.alert_templates x
        where x.code = 'flood_' || e.level::text and x.active;
    end if;
    /*
     * A step up carries on from the alert already in force over the same ground (the owner,
     * 5 Dec 2026): what is published here replaces it instead of standing beside it, so the
     * zone reads as one alert at one level and the older, lower one does not linger.
     *
     * Decided HERE and not only when the draft was made, because a held draft can sit out its
     * grace period while the ground changes under it. Nothing is ever lost by it: only an alert
     * whose own area is inside this one's is replaced, so everybody who was warned is warned
     * again, at the higher level. And an upgrade is never refused for want of its predecessor -
     * if that alert has gone, the link is simply dropped and this alert goes out alone.
     */
    select coalesce(array_agg(c.alert), '{}'::uuid[]) into v_covered
      from public.auto_alarm_chain(e.zone_id, e.dam_code, e.level, drill) c;
    if e.supersedes is not null and not (e.supersedes = any (v_covered)) then
      update public.auto_alarm_events set supersedes = null,
             note = concat_ws(' ', note,
                    'the alert it would have carried on from is no longer in force')
       where id = p_event;
      e.supersedes := null;
    end if;
    if e.supersedes is null and cardinality(v_covered) > 0 then
      e.supersedes := v_covered[1];
      update public.auto_alarm_events set supersedes = e.supersedes where id = p_event;
    end if;
  end if;

  if issuer is null then
    select p.user_id into issuer from public.profiles p where p.role = 'super_admin' limit 1;
  end if;
  if tpl is null or codes is null or issuer is null then
    update public.auto_alarm_events set status = 'lapsed',
           note = 'no template, tambons or issuer' where id = p_event;
    return null;
  end if;

  select * into f from public.alert_fill(tpl, codes, detail);
  insert into public.alerts (hazard_type, level, reason, messages, issued_by, next_update_at,
                             is_drill, drill_audience, template_id, signals_snapshot, channels)
    values (f.hazard_type, f.level, f.reason,
            case when drill and cardinality(audience) > 0
                 then public.alert_drill_messages(f.level, codes) else f.messages end,
            issuer, now() + make_interval(hours => hours), drill, audience, tpl,
            jsonb_build_object('kind', case when e.level = 'return' then 'auto_all_clear'
                                            else 'auto_alarm' end,
                               'event', e.id, 'subject', subject, 'dam', e.dam_code,
                               'gauge', case when e.dam_code is null then subject end,
                               'value', e.value, 'threshold', e.threshold,
                               'observed_at', e.observed_at, 'reviewed', false,
                               'supersedes', e.supersedes),
            -- The roads this alert travels. An admin publishing by hand ticks them; nothing ticked
            -- them here, so until now an automatic alert took the column default and LINE was
            -- silently left out of the one path nobody is watching. The owner's switch of
            -- 22 Nov 2026 decides it, and it starts on.
            coalesce(v_channels,
              case when coalesce((cfg ->> 'line')::boolean, true)
                        -- A Watch goes by push alone unless `watch_line` says otherwise: LINE's
                        -- 500 messages a month are the scarce road, and they are kept for the
                        -- levels that ask people to move. One statement turns this on.
                        and (e.level <> 'watch'
                             or coalesce((cfg ->> 'watch_line')::boolean, false))
                   then array['push', 'line']::text[] else array['push']::text[] end))
    returning id into v_alert;
  insert into public.alert_tambons (alert_id, tambon) select v_alert, c from unnest(codes) c;
  if e.level = 'return' then
    if e.supersedes is not null then
      update public.alerts set superseded_by = v_alert where id = e.supersedes;
    end if;
  else
    -- Every lower alert this one covers, not only the chief of them: an alert left behind here
    -- would stand for ever, since the all-clear answers one alert and a reader would see two
    -- levels at once for the same place.
    update public.alerts set superseded_by = v_alert
     where id = any (v_covered) and superseded_by is null and cancelled_at is null;
  end if;
  update public.auto_alarm_events set status = 'auto_published', alert_id = v_alert,
         decided_at = now() where id = p_event;
  insert into public.audit_log (actor, action, entity, entity_id, details)
    values (null,
            case when e.level = 'return' then 'alert_auto_all_clear'
                 else 'alert_auto_published' end, 'alerts', v_alert,
            jsonb_build_object('event', e.id, 'subject', subject, 'dam', e.dam_code,
                               'level', e.level, 'drill', drill, 'audience', audience,
                               'supersedes', e.supersedes,
                               'tambons', array_length(codes, 1)));
  return v_alert;
end $$
;
