-- The all-clear waits while it is still raining (the owner, 5 Dec 2026).
--
-- The automatic all-clear (20261027034500) asks one question: has the river gone clearly back
-- down and stayed down. The owner asked for rain to be asked as well - "check with rainfall as
-- well" - and chose, of the options put to them, that heavy rain **delays** the all-clear rather
-- than annotating it.
--
-- Measured first, so the gap was real and not assumed: on jaga-dev, with 30 mm/h falling on the
-- zone and twelve more hours of it forecast, the all-clear published anyway. Nothing in that path
-- read rain, observed or forecast.
--
-- ## Why a delay and not a veto
--
-- "Safe to return" is the strongest sentence this app says. Rain still falling on the basin is
-- the plainest reason not to say it yet: the river is down at the gauge, but the water on its way
-- to the gauge has not arrived. A delay costs an alert standing a few hours longer - the safe
-- direction, and the alert keeps its own level and its honest "not updated since" marker
-- (safety rule 3). A veto would be worse than either: an alert that can never close is noise, and
-- noise is what people stop reading.
--
-- So nothing here can stop an all-clear for good. The guard is re-asked every tick; the moment
-- the rain eases below the limits the all-clear goes, by itself, with no admin waited for, exactly
-- as before.
--
-- ## What counts as "still raining"
--
--   * `clear.rain_recent_mm` over `clear.rain_recent_h`: what has already fallen on the zone.
--   * `clear.rain_next_mm` over `clear.rain_next_h`: what is forecast to fall, read from the
--     **wettest** of the five models, which is the same cautious reading the rain Watch signal
--     uses (the owner's choice, 14 Oct 2026). A forecast may delay an all-clear; it still cannot
--     publish or raise anything (safety rules 2 and 8).
--
-- Starting figures: 15 mm in 3 hours, or 25 mm in the next 6. Against the week of hourly rain
-- stored for the three fed zones (192 hours each) that bites for 2 hours in u_taphao and never in
-- the other two - which is the intent: it catches a downpour, not ordinary wet weather. Both are
-- in `system_settings` for an admin to change without a migration.
--
-- ## No rain data means no guard
--
-- `signals_fetch()` skips a zone that has no `rain_points` in the feed config, so the Bang Nara
-- and the Sai Buri - both created after that list was last written - had no rain at all: 0 rows,
-- 0 rain thresholds. A guard that held an all-clear for want of data would have trapped exactly
-- those two zones in an alert nothing could close. So the owner's choice: the guard does not
-- apply where there is no rain to read, and this migration closes the gap by giving both zones
-- their own rain points, a 0.1 degree lattice inside the basin nearest its centre, the same shape
-- and spacing the three October zones carry (6 points for the Bang Nara's 613 km2, 13 for the
-- Sai Buri's 2,841).
--
-- Rain that is merely stale counts as no rain as well: a reading or forecast hour older than
-- `clear.rain_max_age_h` is not evidence about now.

-------------------------------------------------------------------------------
-- 1. The settings.
-------------------------------------------------------------------------------
update public.system_settings
   set value = jsonb_set(value, '{clear}', (value -> 'clear') || jsonb_build_object(
         'rain_recent_h', 3, 'rain_recent_mm', 15,
         'rain_next_h', 6, 'rain_next_mm', 25,
         'rain_max_age_h', 3)),
       note = note || ' `clear.rain_*`: how much rain, fallen or forecast over the zone, delays '
                   || 'an all-clear; a zone with no rain data is not held.'
 where key = 'auto_alarm';

-- The two zones the rain feed never knew about. Only `rain_points` is added: a tide point and a
-- GloFAS point are separate judgements about a river mouth and a gauge, not this migration's.
update public.system_settings
   set value = jsonb_set(value, '{zones,bang_nara,rain_points}',
         '[[101.6,6.3],[101.7,6.1],[101.7,6.2],[101.7,6.3],[101.7,6.4],[101.8,6.1]]'::jsonb, true)
 where key = 'signal_feed' and value -> 'zones' -> 'bang_nara' is not null;

update public.system_settings
   set value = jsonb_set(value, '{zones,sai_buri,rain_points}',
         '[[101.4,6.2],[101.4,6.3],[101.4,6.4],[101.4,6.5],[101.5,6.1],[101.5,6.2],[101.5,6.3],'
         '[101.5,6.4],[101.5,6.5],[101.6,6.1],[101.6,6.2],[101.6,6.4],[101.6,6.5]]'::jsonb, true)
 where key = 'signal_feed' and value -> 'zones' -> 'sai_buri' is not null;

-------------------------------------------------------------------------------
-- 2. How much rain is on this zone: what has fallen, and what is coming.
--    Null for both when the zone has no rain to read - the caller must treat that as "unknown",
--    never as "none".
-------------------------------------------------------------------------------
create function public.zone_rain_now(p_zone uuid)
returns table (recent_mm double precision, next_mm double precision,
               recent_h integer, next_h integer, newest_at timestamptz, has_data boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value -> 'clear' from public.system_settings s where s.key = 'auto_alarm');
  back integer := greatest(coalesce((cfg ->> 'rain_recent_h')::integer, 3), 1);
  fwd integer := greatest(coalesce((cfg ->> 'rain_next_h')::integer, 6), 1);
  age integer := greatest(coalesce((cfg ->> 'rain_max_age_h')::integer, 3), 1);
  v_newest timestamptz;
  v_recent double precision;
  v_next double precision;
begin
  -- The newest hour the feed holds for this zone at all. A feed that has stopped is not evidence.
  select max(f.issued_at) into v_newest
    from public.forecasts f
   where f.zone_id = p_zone and f.source = 'open_meteo'
     and f.variable in ('rain_1h_mm', 'rain_1h_mm_wettest');
  if v_newest is null or v_newest < now() - make_interval(hours => age) then
    return query select null::double precision, null::double precision, back, fwd, v_newest, false;
    return;
  end if;

  -- What has fallen: the default model's hourly series over the hours just gone.
  select sum(f.value) into v_recent
    from public.forecasts f
   where f.zone_id = p_zone and f.source = 'open_meteo' and f.variable = 'rain_1h_mm'
     and f.valid_at > now() - make_interval(hours => back) and f.valid_at <= now();

  -- What is coming: the wettest model of the five, the cautious reading.
  select sum(f.value) into v_next
    from public.forecasts f
   where f.zone_id = p_zone and f.source = 'open_meteo' and f.variable = 'rain_1h_mm_wettest'
     and f.valid_at > now() and f.valid_at <= now() + make_interval(hours => fwd);

  return query select coalesce(v_recent, 0), coalesce(v_next, 0), back, fwd, v_newest, true;
end $$;
revoke all on function public.zone_rain_now(uuid) from public, anon, authenticated;
comment on function public.zone_rain_now(uuid) is
  'Rain on a warning zone: millimetres already fallen over clear.rain_recent_h and forecast over '
  'clear.rain_next_h (wettest model). has_data false when the zone has no fresh rain feed, which '
  'the all-clear treats as unknown, not as dry.';

-------------------------------------------------------------------------------
-- 3. Is the rain heavy enough to hold an all-clear back? The reason in words, or null.
-------------------------------------------------------------------------------
create function public.auto_alarm_rain_holds(p_zone uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value -> 'clear' from public.system_settings s where s.key = 'auto_alarm');
  lim_recent double precision := coalesce((cfg ->> 'rain_recent_mm')::double precision, 15);
  lim_next double precision := coalesce((cfg ->> 'rain_next_mm')::double precision, 25);
  r record;
begin
  if p_zone is null then
    return null;
  end if;
  select * into r from public.zone_rain_now(p_zone);
  -- No rain to read: the river's own fall decides, as it did before this migration.
  if not r.has_data then
    return null;
  end if;
  if r.recent_mm >= lim_recent then
    return format('%s mm of rain in the last %s h (limit %s)',
                  round(r.recent_mm::numeric, 1), r.recent_h, round(lim_recent::numeric, 1));
  end if;
  if r.next_mm >= lim_next then
    return format('%s mm more forecast in the next %s h (limit %s)',
                  round(r.next_mm::numeric, 1), r.next_h, round(lim_next::numeric, 1));
  end if;
  return null;
end $$;
revoke all on function public.auto_alarm_rain_holds(uuid) from public, anon, authenticated;
comment on function public.auto_alarm_rain_holds(uuid) is
  'Why heavy rain is delaying this zone''s all-clear, or null when it is not. A delay only: the '
  'question is asked again every tick.';

-------------------------------------------------------------------------------
-- 4. The tick asks it. Everything else about the all-clear is untouched: clearly down, for
--    clear.readings fresh readings, after the alert has stood clear.min_hours, and only over an
--    alert this path published itself.
--
--    This is the LIVE definition of 5 Dec 2026 (pg_get_functiondef, so it carries 20261109010000's
--    publish-at-once and auto_alarm_decide, and the LINE queue behind it) with the rain guard
--    added in two places and nothing else changed. Rebuilding it from the migration files would
--    have reverted auto_alarm_decide to a bare auto_alarm_publish - the silent-revert trap.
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
    insert into public.auto_alarm_events (zone_id, station_id, level, value, threshold,
                                          observed_at, deadline, held_reason)
      values (g.zone_id, g.station_id, r.level, r.value, r.threshold, r.observed_at,
              case when v_hold is null then now() else now() + make_interval(mins => grace) end,
              v_hold)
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
    insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                          deadline, held_reason)
      values (g.dam_code, r.level, r.value, r.threshold, r.observed_at,
              case when v_hold is null then now() else now() + make_interval(mins => grace) end,
              v_hold)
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
            where x.status = 'auto_published' and x.level in ('warning', 'evacuate')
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
end $$;

revoke all on function public.auto_alarm_check() from public, anon, authenticated;
