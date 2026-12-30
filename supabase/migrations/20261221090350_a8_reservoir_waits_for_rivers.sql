/*
 * A reservoir's all-clear waits for the rivers it covers (30 Dec 2026).
 *
 * A river gauge's alert inside a reservoir's Warning is folded into it, and a river that rises
 * under one raises no alert of its own, the area being warned already. The reservoir's automatic
 * all-clear asked only about dam release notices, so it could say "safe to return" over a river
 * still high. It now waits, as a gauge's all-clear does, for every armed gauge over its tambons
 * and every gauge whose alert it replaced: high (near its Watch line) or silent.
 */
create function public.auto_alarm_rivers_hold(p_event uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    -- auto_alarm_gauges_hold() answers for the gauges first; only that part is wanted here.
    (select h from public.auto_alarm_gauges_hold(p_event) h where h ~ '^(high|silent):'),
    -- And the gauge of any automatic river alert still in force over these tambons, ticked or
    -- not: the alarm has said that river is up and has not taken it back. A drill's counts only
    -- against a drill.
    (select case when (select max(o.value) from (
                         select ob.value from public.observations ob
                          where ob.station_id = s.id and ob.variable = 'water_level_msl'
                            and ob.value is not null
                            and ob.ts >= now() - make_interval(secs => (coalesce(
                                  (select (c.value ->> 'max_age_h')::double precision
                                     from public.system_settings c where c.key = 'auto_alarm'),
                                  3) * 3600)::integer)
                          order by ob.ts desc limit 2) o)
                      >= w.line - coalesce(
                           (select (c.value -> 'clear' ->> 'gauge_margin_m')::double precision
                              from public.system_settings c where c.key = 'auto_alarm'), 0.3)
                 then 'high:' else 'silent:' end || s.code
       from public.auto_alarm_events me
       join public.alerts mine on mine.id = me.alert_id
       join public.auto_alarm_events x on x.station_id is not null and x.level <> 'return'
       join public.alerts a on a.id = x.alert_id
       join public.stations s on s.id = x.station_id
       cross join lateral (select public.gauge_watch_line(s.id) as line) w
      where me.id = p_event
        and a.cancelled_at is null and a.superseded_by is null
        and (not a.is_drill or mine.is_drill)
        and exists (select 1 from public.alert_tambons p
                      join public.alert_tambons q on q.tambon = p.tambon
                     where p.alert_id = a.id and q.alert_id = mine.id)
        and w.line is not null
        and not exists (select 1 from public.auto_alarm_gauge_cleared(s.id, w.line))
      order by s.code limit 1));
$$;
revoke all on function public.auto_alarm_rivers_hold(uuid) from public, anon, authenticated;
comment on function public.auto_alarm_rivers_hold(uuid) is
  'The river gauge that holds this event''s all-clear: high:<gauge>, silent:<gauge>, or null.';

-- Only the two places where auto_alarm_check() asks what holds a reservoir's all-clear change.
-- The patch stops if the installed function is not the one it was written from.
do $$
declare
  def text := replace(pg_get_functiondef('public.auto_alarm_check()'::regprocedure), E'\r', '');
  due constant text := 'else public.auto_alarm_release_hold(e.supersedes) end;';
  fresh constant text := 'else public.auto_alarm_release_hold(e.alert) end;';
  anchor text;
begin
  if (select md5(replace(p.prosrc, E'\r', '')) from pg_proc p
       where p.oid = 'public.auto_alarm_check()'::regprocedure)
     <> '2e18dd7082aa85d194a2fcb5140ff192' then
    raise exception 'auto_alarm_check() is not the one this migration was written from';
  end if;
  foreach anchor in array array[due, fresh] loop
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'auto_alarm_check(): expected once: %', anchor;
    end if;
  end loop;
  def := replace(def, due, 'else coalesce(public.auto_alarm_rivers_hold(v_new), '
                           || 'public.auto_alarm_release_hold(e.supersedes)) end;');
  def := replace(def, fresh, 'else coalesce(public.auto_alarm_rivers_hold(e.event), '
                             || 'public.auto_alarm_release_hold(e.alert)) end;');
  execute def;
end $$;
