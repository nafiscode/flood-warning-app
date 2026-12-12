-- A dry river holds the alarm's Watch or Warning back for a while (the owner, 12 Dec 2026).
--
-- The owner asked for the alarm to look past the gauge before it speaks: "if the water level has
-- risen at a gauge and passed the watch or warning, it should look on the rain model or other
-- factors that could make more water rising later, but if it seems dry ... hold the alert". They
-- chose, from the options put to them:
--
--   * Watch and Warning may be held; **Evacuate always publishes at once**.
--   * A held alarm is **delayed, never stopped**: it waits at most `dry.hold_minutes` and then
--     publishes if the gauge still reads at the level, exactly as a sensor-suspect draft does at
--     the end of its grace time. Safety rule 2 ("a fault can delay an alert, never stop one")
--     stands unchanged; this is one more reason to delay.
--
-- "Dry" needs every one of these, read fresh. Anything that cannot be read counts as *not* dry,
-- so a feed that has stopped can never hold an alarm (safety rule 8):
--
--   1. little rain on the zone over the last hours (the default model) and little forecast over
--      the next hours (the wettest of the five models) - `zone_rain_now`, the same reading the
--      all-clear's rain guard uses (5 Dec 2026), with its own, lower limits;
--   2. the gauge itself has stopped rising: its newest reading against the one about
--      `rise_window_h` earlier, no more than `max_rise_m` up;
--   3. no reservoir whose release path reaches the zone is spilling or releasing above its
--      normal range, and every such reservoir has a current reading.
--
-- While held, the draft is re-asked every five minutes (`auto_alarm_dry_recheck`). The moment the
-- zone is no longer dry - rain falls, the forecast turns wet, the gauge rises again, a dam opens -
-- the hold ends and the tick publishes it, if the gauge still reads at that level. A rise to a
-- higher level is a new event and is asked afresh; Evacuate never waits.
--
-- How the pieces fit without rebuilding the tick: `auto_alarm_check` is not touched. It already
-- hands every new event to `auto_alarm_decide`, holds a draft until its `deadline`, re-reads the
-- gauge at the deadline (publishing, or letting it lapse if the water has gone back down), and
-- rings every admin for a pending draft through `auto_alarm_push_due`. This migration replaces
-- only `auto_alarm_decide`, which no migration has changed since it was created on 9 Nov 2026
-- (20261109010000), and adds the dry test and its re-check beside it.

-------------------------------------------------------------------------------
-- 1. The settings. Every figure the owner may want to move, in one place.
-------------------------------------------------------------------------------
update public.system_settings
   set value = value || jsonb_build_object('dry', jsonb_build_object(
         'enabled', true,
         'levels', jsonb_build_array('watch', 'warning'),
         'rain_recent_mm', 5,
         'rain_next_mm', 10,
         'rise_window_h', 3,
         'max_rise_m', 0.05,
         'hold_minutes', jsonb_build_object('watch', 120, 'warning', 120))),
       note = note || ' `dry`: a Watch or Warning on a dry, steady river (little rain fallen or '
                   || 'forecast, the gauge no longer rising, no dam upstream releasing) waits up '
                   || 'to hold_minutes, re-asked every 5 min, then publishes if still at the level.'
 where key = 'auto_alarm';

-------------------------------------------------------------------------------
-- 2. Which kind of hold a draft is under. Null on everything published at once and on
--    everything from before today.
-------------------------------------------------------------------------------
alter table public.auto_alarm_events
  add column hold_kind text check (hold_kind in ('suspect', 'dry'));
comment on column public.auto_alarm_events.hold_kind is
  'suspect: the reading jumped as no river does (9 Nov 2026). dry: the zone looked dry and the '
  'gauge steady (12 Dec 2026). Both only delay: the draft publishes at its deadline.';

-------------------------------------------------------------------------------
-- 3. Is the zone dry? The reason in words, or null when it is not, or when anything needed to
--    say so cannot be read.
-------------------------------------------------------------------------------
create function public.auto_alarm_dry(p_station uuid, p_zone uuid, p_level public.alert_level)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  dry jsonb := coalesce(cfg -> 'dry', '{}'::jsonb);
  max_age double precision := coalesce((cfg ->> 'max_age_h')::double precision, 3);
  lim_recent double precision := coalesce((dry ->> 'rain_recent_mm')::double precision, 5);
  lim_next double precision := coalesce((dry ->> 'rain_next_mm')::double precision, 10);
  win double precision := greatest(coalesce((dry ->> 'rise_window_h')::double precision, 3), 1);
  max_rise double precision := coalesce((dry ->> 'max_rise_m')::double precision, 0.05);
  rain record;
  newest record;
  earlier record;
  d record;
  s record;
begin
  if p_station is null or p_zone is null then return null; end if;
  if coalesce((dry ->> 'enabled')::boolean, false) is not true then return null; end if;
  -- Evacuate is never held, whatever the settings say.
  if p_level = 'evacuate' then return null; end if;
  if not (coalesce(dry -> 'levels', '[]'::jsonb) ? p_level::text) then return null; end if;

  -- 1. Rain. No fresh rain feed is unknown, not dry.
  select * into rain from public.zone_rain_now(p_zone);
  if rain.has_data is not true then return null; end if;
  if coalesce(rain.recent_mm, 0) >= lim_recent or coalesce(rain.next_mm, 0) >= lim_next then
    return null;
  end if;

  -- 2. The gauge has stopped rising. Its newest fresh reading against the newest one at least
  --    `win` hours older (and no more than twice that): with nothing to compare, it is unknown.
  select o.ts, o.value into newest
    from public.observations o
   where o.station_id = p_station and o.variable = 'water_level_msl' and o.value is not null
     and o.ts >= now() - make_interval(secs => (max_age * 3600)::integer)
   order by o.ts desc limit 1;
  if newest.ts is null then return null; end if;
  select o.ts, o.value into earlier
    from public.observations o
   where o.station_id = p_station and o.variable = 'water_level_msl' and o.value is not null
     and o.ts <= newest.ts - make_interval(secs => (win * 3600)::integer)
     and o.ts >= newest.ts - make_interval(secs => (win * 2 * 3600)::integer)
   order by o.ts desc limit 1;
  if earlier.ts is null then return null; end if;
  if newest.value - earlier.value > max_rise then return null; end if;

  -- 3. Every reservoir whose release path reaches the zone: current, and not opening up. A
  --    reservoir with no current reading cannot be said to be quiet, so the zone is not dry.
  for d in select distinct dm.code
             from public.dams dm
             join public.dam_tambons dt on dt.dam_code = dm.code and dt.source = dm.geometry_source
             join public.warning_zone_tambons zt on zt.tambon_code = dt.tambon_code
            where zt.zone_id = p_zone loop
    select * into s from public.dam_signal(d.code) limit 1;
    if s.observed_at is null or s.stale is not false then return null; end if;
    if coalesce(s.spilled_cms, 0) > 0 or s.grade = 'releasing' then return null; end if;
  end loop;

  return format('dry: %s mm in the last %s h, %s mm forecast in the next %s h (wettest model), '
                'gauge %s m over %s h',
                round(coalesce(rain.recent_mm, 0)::numeric, 1), rain.recent_h,
                round(coalesce(rain.next_mm, 0)::numeric, 1), rain.next_h,
                to_char(newest.value - earlier.value, 'SG0.00'),
                round((extract(epoch from newest.ts - earlier.ts) / 3600)::numeric, 1));
end $$;
revoke all on function public.auto_alarm_dry(uuid, uuid, public.alert_level)
  from public, anon, authenticated;
comment on function public.auto_alarm_dry(uuid, uuid, public.alert_level) is
  'Why this zone looks dry enough to hold a Watch or Warning back, or null when it is not, or when '
  'any of rain, the gauge''s trend or a reservoir upstream cannot be read. Never for Evacuate.';

-------------------------------------------------------------------------------
-- 4. The decision. As created on 9 Nov 2026, with the dry test asked first for an event that
--    would otherwise publish at once, and the kind of hold recorded.
-------------------------------------------------------------------------------
create or replace function public.auto_alarm_decide(p_event uuid, p_code text, p_hold text, p_station uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e public.auto_alarm_events;
  cfg jsonb := (select s.value -> 'dry' from public.system_settings s where s.key = 'auto_alarm');
  v_dry text;
  v_mins integer;
begin
  select * into e from public.auto_alarm_events where id = p_event;
  if p_hold is null and e.level <> 'return' and e.dam_code is null then
    v_dry := public.auto_alarm_dry(p_station, e.zone_id, e.level);
    if v_dry is not null then
      v_mins := greatest(coalesce((cfg -> 'hold_minutes' ->> e.level::text)::integer, 120), 5);
      update public.auto_alarm_events
         set deadline = now() + make_interval(mins => v_mins), held_reason = v_dry,
             hold_kind = 'dry'
       where id = p_event
       returning * into e;
      -- Not a suspect gauge: the reading is believed, the river is simply not getting worse.
      insert into public.audit_log (actor, action, entity, entity_id, details)
        values (null, 'auto_alarm_held_dry', 'warning_zones', e.zone_id,
                jsonb_build_object('event', p_event, 'subject', p_code, 'level', e.level,
                                   'value', e.value, 'why', v_dry, 'deadline', e.deadline));
      return;
    end if;
  end if;
  if p_hold is null then
    update public.auto_alarm_events set published_at_once = true where id = p_event;
    perform public.auto_alarm_publish(p_event);
    insert into public.audit_log (actor, action, entity, entity_id, details)
      values (null, 'auto_alarm_published_at_once',
              case when e.dam_code is not null then 'dams' else 'warning_zones' end, e.zone_id,
              jsonb_build_object('event', p_event, 'subject', p_code, 'level', e.level,
                                 'value', e.value, 'threshold', e.threshold));
  else
    update public.auto_alarm_events set hold_kind = 'suspect' where id = p_event;
    if p_station is not null then
      update public.auto_alarm_gauges
         set suspect_since = coalesce(suspect_since, now()), suspect_note = p_hold
       where station_id = p_station;
    end if;
    insert into public.audit_log (actor, action, entity, entity_id, details)
      values (null, 'auto_alarm_held',
              case when e.dam_code is not null then 'dams' else 'warning_zones' end, e.zone_id,
              jsonb_build_object('event', p_event, 'subject', p_code, 'level', e.level,
                                 'value', e.value, 'why', p_hold, 'deadline', e.deadline));
  end if;
end $$;
revoke all on function public.auto_alarm_decide(uuid, text, text, uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 5. The re-check. Every draft held for dryness is asked again; one that is no longer dry has
--    its deadline brought to now, and the tick then publishes it - after re-reading the gauge,
--    so a river that has gone back down lets it lapse instead.
-------------------------------------------------------------------------------
create function public.auto_alarm_dry_recheck() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  e record;
  n integer := 0;
begin
  for e in select x.id, x.station_id, x.zone_id, x.level
             from public.auto_alarm_events x
            where x.status = 'pending' and x.hold_kind = 'dry' and x.deadline > now() loop
    continue when public.auto_alarm_dry(e.station_id, e.zone_id, e.level) is not null;
    update public.auto_alarm_events
       set deadline = now(), note = 'no longer dry: released at ' || to_char(now(), 'YYYY-MM-DD HH24:MI TZ')
     where id = e.id and status = 'pending';
    insert into public.audit_log (actor, action, entity, entity_id, details)
      values (null, 'auto_alarm_dry_released', 'warning_zones', e.zone_id,
              jsonb_build_object('event', e.id, 'level', e.level));
    n := n + 1;
  end loop;
  -- Published now rather than at the next tick: a hold that has ended should not wait more.
  if n > 0 then
    perform public.auto_alarm_check();
  end if;
  return n;
end $$;
revoke all on function public.auto_alarm_dry_recheck() from public, anon, authenticated;

-- Two minutes after each tick, so the two never run at the same moment.
select cron.schedule('jaga-auto-alarm-dry', '2-59/5 * * * *', 'select public.auto_alarm_dry_recheck()');
