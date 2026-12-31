/*
 * A reservoir's all-clear waits for what a river's all-clear waits for (30 Dec 2026).
 *
 * It asked only about dam release notices, so it could say "safe to return" over a river still
 * high, in the rain, beside a person's Warning, or on a river sensor that had just dropped. It now
 * asks the same things as a gauge's:
 *  - auto_alarm_clear_hold(): rivers and reservoirs over the same ground high or silent, release
 *    notices, and every other alert in force joined to it by shared tambons, unless that one could
 *    clear now itself;
 *  - no rain over the tambons it covers;
 *  - a river reading there that moved faster than a river can holds the draft for the grace time,
 *    as the reservoir's own reading already did.
 * A reservoir's alert can now "clear now itself" too, so that two alerts that are both down never
 * wait for each other.
 */

-- Rain holding an event's all-clear: a gauge's on its zone, a reservoir's on any zone that the
-- alert it answers reaches.
create function public.auto_alarm_event_rain_holds(p_event uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when x.dam_code is null then public.auto_alarm_rain_holds(x.zone_id) else (
    select public.auto_alarm_rain_holds(z.zone_id)
      from (select distinct w.zone_id
              from public.alert_tambons t
              join public.warning_zone_tambons w on w.tambon_code = t.tambon
             where t.alert_id = x.alert_id) z
     where public.auto_alarm_rain_holds(z.zone_id) is not null
     order by z.zone_id limit 1) end
    from public.auto_alarm_events x where x.id = p_event;
$$;
revoke all on function public.auto_alarm_event_rain_holds(uuid) from public, anon, authenticated;

-- A river gauge over this event's tambons whose readings jump: armed, or behind a replaced alert.
create function public.auto_alarm_area_suspect(p_event uuid) returns text
language sql stable security definer set search_path = '' as $$
  with recursive me as (
    select x.alert_id from public.auto_alarm_events x where x.id = p_event
  ),
  older (id) as (
    select a.id from public.alerts a join me on a.superseded_by = me.alert_id
    union
    select a.id from older o join public.alerts a on a.superseded_by = o.id
  ),
  codes as (
    select array(select t.tambon from public.alert_tambons t join me on t.alert_id = me.alert_id) as c
  ),
  gauges as (
    select g.station_id as id from public.auto_alarm_gauges g, codes
     where g.enabled and public.gauge_area(g.station_id) && codes.c
    union
    select x.station_id from public.auto_alarm_events x
     where x.station_id is not null and x.alert_id in (select id from older)
  )
  select 'gauge ' || s.code || ': ' || public.auto_alarm_suspect(s.id)
    from gauges g join public.stations s on s.id = g.id
   where public.auto_alarm_suspect(s.id) is not null
   order by s.code limit 1;
$$;
revoke all on function public.auto_alarm_area_suspect(uuid) from public, anon, authenticated;

-- "Could clear now, other alerts aside" now answers for a reservoir's alert as well as a gauge's.
do $$
begin
  if (select md5(replace(p.prosrc, E'\r', '')) from pg_proc p
       where p.oid = 'public.auto_alarm_clearable(uuid)'::regprocedure)
     <> 'cd0677aeb622445c531a7db45b1edc34' then
    raise exception 'auto_alarm_clearable() is not the one this migration was written from';
  end if;
end $$;

create or replace function public.auto_alarm_clearable(p_event uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  stood integer := coalesce((select (s.value -> 'clear' ->> 'min_hours')::integer
                               from public.system_settings s where s.key = 'auto_alarm'), 6);
  e public.auto_alarm_events;
begin
  select x.* into e
    from public.auto_alarm_events x
    join public.alerts a on a.id = x.alert_id
   where x.id = p_event
     and x.status = 'auto_published' and x.level in ('watch', 'warning', 'evacuate')
     and a.superseded_by is null and a.cancelled_at is null
     and a.issued_at <= now() - make_interval(hours => stood)
     and not exists (select 1 from public.auto_alarm_events y
                      where y.status = 'pending'
                        and case when x.dam_code is not null then y.dam_code = x.dam_code
                                 else y.dam_code is null and y.station_id = x.station_id end)
     and not exists (select 1 from public.auto_alarm_events y
                      where y.supersedes = a.id
                        and y.status in ('pending', 'sent', 'auto_published'));
  if e.id is null then
    return false;
  end if;
  if e.dam_code is not null then
    return exists (select 1 from public.auto_alarm_reservoir_cleared(e.dam_code))
       and public.auto_alarm_reservoir_suspect(e.dam_code) is null
       and public.auto_alarm_area_suspect(e.id) is null
       and public.auto_alarm_event_rain_holds(e.id) is null
       and public.auto_alarm_gauges_hold(e.id) is null;
  end if;
  return exists (select 1 from public.auto_alarm_gauge_cleared(e.station_id, e.threshold))
     and public.auto_alarm_suspect(e.station_id) is null
     and public.auto_alarm_rain_holds(e.zone_id) is null
     and public.auto_alarm_gauges_hold(e.id) is null;
end $$;
comment on function public.auto_alarm_clearable(uuid) is
  'Whether this event''s alert, an automatic alert in force, could be given its all-clear now if '
  'no other alert were in force: stood long enough, water down, no rain hold, sensors trusted, no '
  'water over the same ground holding it, no draft waiting.';

-- auto_alarm_check(): only what a reservoir's all-clear asks changes. The patch stops if the
-- installed function is not the one it was written from.
do $$
declare
  def text := replace(pg_get_functiondef('public.auto_alarm_check()'::regprocedure), E'\r', '');
  -- what to find, what to put there, how many times it must be found
  old_new text[] := array[
    ['v_wait := case when e.dam_code is null then public.auto_alarm_clear_hold(v_new)
                     else public.auto_alarm_release_hold(e.supersedes) end;',
     'v_wait := public.auto_alarm_clear_hold(v_new);', '1'],
    ['v_wait := case when e.dam_code is null then public.auto_alarm_clear_hold(e.event)
                   else public.auto_alarm_release_hold(e.alert) end;',
     'v_wait := public.auto_alarm_clear_hold(e.event);', '1'],
    -- The same line twice, told apart by the indent of the one below it: a held draft coming due,
    -- then the all-clear loop.
    ['v_rain := public.auto_alarm_rain_holds(e.zone_id);
      if v_rain',
     'v_rain := public.auto_alarm_event_rain_holds(v_new);
      if v_rain', '1'],
    ['v_rain := public.auto_alarm_rain_holds(e.zone_id);
    if v_rain',
     'v_rain := public.auto_alarm_event_rain_holds(e.event);
    if v_rain', '1'],
    ['v_hold := public.auto_alarm_reservoir_suspect(e.dam_code);',
     'v_hold := coalesce(public.auto_alarm_reservoir_suspect(e.dam_code),
                         public.auto_alarm_area_suspect(e.event));', '1'],
    ['-- A reservoir''s own all-clear waits only for a release notice its alert replaced.',
     '-- A reservoir''s all-clear asks the same (30 Dec 2026).', '1'],
    ['A reservoir notice covers the tambons below
    -- a dam rather than a basin, so it has no zone rain to read.',
     'For a reservoir: on any zone its
    -- tambons reach.', '1']];
begin
  if (select md5(replace(p.prosrc, E'\r', '')) from pg_proc p
       where p.oid = 'public.auto_alarm_check()'::regprocedure)
     <> '2e18dd7082aa85d194a2fcb5140ff192' then
    raise exception 'auto_alarm_check() is not the one this migration was written from';
  end if;
  for i in 1 .. array_length(old_new, 1) loop
    if (length(def) - length(replace(def, replace(old_new[i][1], E'\r', ''), '')))
         / length(replace(old_new[i][1], E'\r', '')) <> old_new[i][3]::integer then
      raise exception 'auto_alarm_check(): expected % time(s): %', old_new[i][3], old_new[i][1];
    end if;
    def := replace(def, replace(old_new[i][1], E'\r', ''), replace(old_new[i][2], E'\r', ''));
  end loop;
  execute def;
end $$;
