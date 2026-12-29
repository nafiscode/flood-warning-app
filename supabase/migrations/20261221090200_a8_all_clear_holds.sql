/*
 * The automatic all-clear waits while anything over the same ground is high or in force, and the
 * admins are told (29 Dec 2026). docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md,
 * "All-clear".
 *
 * An alert now warns a gauge's own area (20261221090100), so several can lie over the same
 * tambons. Its own river going down is no longer enough to tell those people it is safe to
 * return. A gauge's all-clear now also waits while
 *   - its own gauge, another ARMED gauge whose area touches the alert's, or the gauge of an alert
 *     this one replaced is not clearly down: the alarm's own two-reading all-clear test, on the
 *     gauge's Watch line. A silent gauge is not down;
 *   - a reservoir whose alert this one replaced has not gone down, a ticked reservoir above the
 *     same tambons is at its alarm share, or its alarm is drafted and waiting;
 *   - this one replaced a dam release notice: only a person lifts that. This is the one test a
 *     reservoir's all-clear asks as well; nothing else in it moves;
 *   - another alert will stay in force on any of its tambons.
 *
 * Why this cannot become two alerts waiting for each other for ever: an automatic gauge alert that
 * could clear now by its own test does not hold another. That test (auto_alarm_clearable) looks
 * at water, rain, time and drafts, never at whether another alert is in force, so it has no
 * circle in it. But "could clear" is not "will": the alert next door may itself wait for a
 * person's alert further along. So the whole group of alerts joined by shared tambons is looked
 * at, and it clears together or not at all.
 *
 * What does not move: the thresholds, the margin, the rain hold, and
 * everything that raises an alert. This only ever delays an all-clear (safety rule 2).
 */

-------------------------------------------------------------------------------
-- 0. The functions below were written from these exact bodies. If the installed ones differ,
--    somebody changed them since, and replacing them would silently undo that: stop instead.
-------------------------------------------------------------------------------
do $$
declare
  f record;
  installed text;
begin
  for f in select * from (values
      ('public.auto_alarm_check()', 'af80bb90d8d5ffd4f0deb40d05871484'),
      ('public.admin_attention()', '4354bf067ff96eb992b8b793de5c8c2e')) as v(signature, body) loop
    select md5(replace(p.prosrc, E'\r', '')) into installed
      from pg_proc p where p.oid = to_regprocedure(f.signature);
    if installed is distinct from f.body then
      raise exception '% is not the definition this migration was written from (found %)',
        f.signature, coalesce(installed, 'no such function');
    end if;
  end loop;
end $$;

-------------------------------------------------------------------------------
-- 1. The Watch line the alarm grades a gauge on: the same choice auto_alarm_reading() makes. With
--    no Watch, the lowest of the lines it could still be graded on.
-------------------------------------------------------------------------------
create function public.gauge_watch_line(p_station uuid) returns double precision
language sql stable security definer set search_path = '' as $$
  select coalesce(
           (k.levels ->> 'watch')::double precision,
           g.watch_m,
           least((k.levels ->> 'warning')::double precision,
                 (k.levels ->> 'evacuate')::double precision,
                 g.warning_m, g.evacuate_m, s.warning_m))
    from public.stations s
    left join public.gauge_levels g on g.station_id = s.id
    left join public.warning_zones z on z.id = s.zone_id
    -- The zone's own lines, for its key gauge only.
    left join public.thresholds k
           on k.zone_id = s.zone_id and k.signal = 'key_level_m'
          and s.thaiwater_id = (select (f.value -> 'zones' -> z.basin -> 'gauges' ->> 'key')::bigint
                                  from public.system_settings f where f.key = 'signal_feed')
   where s.id = p_station;
$$;
revoke all on function public.gauge_watch_line(uuid) from public, anon, authenticated;
comment on function public.gauge_watch_line(uuid) is
  'The Watch level auto_alarm_reading() grades this gauge on: the zone''s own for its key gauge, '
  'else gauge_levels. Without a Watch, the lowest of its Warning, Evacuate and bank lines. Null '
  'when it has no line at all.';

-------------------------------------------------------------------------------
-- 2. Did this alert replace a dam release notice, directly or down the chain?
-------------------------------------------------------------------------------
create function public.auto_alarm_release_hold(p_alert uuid) returns text
language sql stable security definer set search_path = '' as $$
  -- Stops at an all-clear: what lies beyond one has been answered already. A notice somebody
  -- cancelled is passed over, but not what it had itself replaced.
  with recursive older as (
    select a.id, a.cancelled_at, a.signals_snapshot from public.alerts a
     where a.superseded_by = p_alert and public.alert_rank(a.level) > 0
    union
    select a.id, a.cancelled_at, a.signals_snapshot
      from older o join public.alerts a on a.superseded_by = o.id
     where public.alert_rank(a.level) > 0)
  select 'dam:' || coalesce(o.signals_snapshot ->> 'dam_code', 'unknown')
    from older o
   where o.cancelled_at is null
     and o.signals_snapshot ->> 'kind' in ('dam_release', 'dam_release_end')
   order by 1 limit 1;
$$;
revoke all on function public.auto_alarm_release_hold(uuid) from public, anon, authenticated;
comment on function public.auto_alarm_release_hold(uuid) is
  'dam:<dam> when this alert replaced a dam release notice, or its "gates closed" notice, that '
  'nobody cancelled; else null. No automatic all-clear lifts one, a gauge''s or a reservoir''s: '
  'the end it gives is when the gates should shut, not when the water has passed.';

-------------------------------------------------------------------------------
-- 3. Does a river or a dam over the same ground hold this alert's all-clear?
-------------------------------------------------------------------------------
create function public.auto_alarm_gauges_hold(p_event uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  n integer := greatest(coalesce((cfg -> 'clear' ->> 'readings')::integer, 2), 1);
  age double precision := coalesce((cfg ->> 'max_age_h')::double precision, 3);
  margin double precision := coalesce((cfg -> 'clear' ->> 'gauge_margin_m')::double precision, 0.3);
  share double precision := coalesce((cfg -> 'reservoir' ->> 'pct')::double precision, 95);
  me public.auto_alarm_events;
  v_codes text[];
  v_older uuid[];
  v_found text;
begin
  select * into me from public.auto_alarm_events where id = p_event;
  v_codes := array(select t.tambon from public.alert_tambons t where t.alert_id = me.alert_id);
  -- Every alert this one replaced, down the chain. It stops at an all-clear: what lies beyond
  -- one has been answered already.
  v_older := array(
    with recursive older as (
      select a.id from public.alerts a
       where a.superseded_by = me.alert_id and public.alert_rank(a.level) > 0
      union
      select a.id from older o join public.alerts a on a.superseded_by = o.id
       where public.alert_rank(a.level) > 0)
    select o.id from older o);

  with gauges as (
    select g.station_id as id
      from public.auto_alarm_gauges g
     where g.enabled and public.gauge_area(g.station_id) && v_codes
    union
    -- The gauges of the alerts it replaced, and always this alert's own, armed or not: falling
    -- clear of the Warning line alone can leave the river above the Watch line.
    select x.station_id from public.auto_alarm_events x
     where (x.id = me.id or x.alert_id = any (v_older)) and x.station_id is not null)
  -- "silent" also when there are too few readings to say it is down; "high" when one of them is.
  select case when l.top >= l.line - margin then 'high:' else 'silent:' end || l.code into v_found
    from (select s.code, s.id, w.line,
                 (select max(o.value) from (
                    select ob.value from public.observations ob
                     where ob.station_id = s.id and ob.variable = 'water_level_msl'
                       and ob.value is not null
                       and ob.ts >= now() - make_interval(secs => (age * 3600)::integer)
                     order by ob.ts desc limit n) o) as top
            from gauges i
            join public.stations s on s.id = i.id
            cross join lateral (select public.gauge_watch_line(s.id) as line) w) l
   -- A gauge with no line of any kind cannot be judged and holds nothing. Every other one is down
   -- only by the all-clear's own test: not on one low reading, and not by saying nothing.
   where l.line is not null
     and not exists (select 1 from public.auto_alarm_gauge_cleared(l.id, l.line))
   order by (l.top >= l.line - margin) desc nulls last, l.code limit 1;
  if v_found is null then
    v_found := public.auto_alarm_release_hold(me.alert_id);
  end if;
  if v_found is not null then
    return v_found;
  end if;

  select 'dam:' || d.code into v_found
    from (
      -- An alert the alarm raised for a reservoir, replaced by this one: it has to have gone down
      -- by its own all-clear's test.
      select x.dam_code as code
        from public.auto_alarm_events x
       where x.alert_id = any (v_older) and x.dam_code is not null
         and not exists (select 1 from public.auto_alarm_reservoir_cleared(x.dam_code))
      union all
      -- A reservoir above these tambons whose alarm is drafted and waiting, or which is ticked and
      -- at its alarm share. Not only while it is still filling, as the alarm asks, and not down on
      -- one low reading. Its last figures count however old: a full dam gone quiet is still full.
      select m.code
        from public.dams m
       where exists (select 1 from public.dam_tambons t
                      where t.dam_code = m.code and t.source = m.geometry_source
                        and t.tambon_code = any (v_codes))
         and (exists (select 1 from public.auto_alarm_events y
                       where y.dam_code = m.code and y.status = 'pending' and y.level <> 'return')
              or (exists (select 1 from public.auto_alarm_dams g
                           where g.dam_code = m.code and g.enabled)
                  and m.storage_max_mcm > 0
                  and (select max(r.storage_mcm) from (
                         select q.storage_mcm from public.dam_readings q
                          where q.dam_code = m.code and q.storage_mcm is not null
                          order by q.observed_at desc limit n) r)
                      >= m.storage_max_mcm * share / 100))) d
   order by d.code limit 1;
  return v_found;
end $$;
revoke all on function public.auto_alarm_gauges_hold(uuid) from public, anon, authenticated;
comment on function public.auto_alarm_gauges_hold(uuid) is
  'What water over the same ground holds the all-clear of this event''s alert: high:<gauge>, '
  'silent:<gauge>, dam:<dam>, or null.';

-------------------------------------------------------------------------------
-- 4. Could this automatic gauge alert clear now, other alerts aside? It must say yes only where
--    the all-clear loop of auto_alarm_check() would go on to publish, so the first test repeats
--    that loop's own conditions: change one, change both.
-------------------------------------------------------------------------------
create function public.auto_alarm_clearable(p_event uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  stood integer := coalesce((select (s.value -> 'clear' ->> 'min_hours')::integer
                               from public.system_settings s where s.key = 'auto_alarm'), 6);
  e public.auto_alarm_events;
begin
  select x.* into e
    from public.auto_alarm_events x
    join public.alerts a on a.id = x.alert_id
   where x.id = p_event and x.dam_code is null
     and x.status = 'auto_published' and x.level in ('watch', 'warning', 'evacuate')
     and a.superseded_by is null and a.cancelled_at is null
     and a.issued_at <= now() - make_interval(hours => stood)
     and not exists (select 1 from public.auto_alarm_events y
                      where y.status = 'pending' and y.dam_code is null
                        and y.station_id = x.station_id)
     and not exists (select 1 from public.auto_alarm_events y
                      where y.supersedes = a.id
                        and y.status in ('pending', 'sent', 'auto_published'));
  if e.id is null
     or not exists (select 1 from public.auto_alarm_gauge_cleared(e.station_id, e.threshold)) then
    return false;
  end if;
  return public.auto_alarm_suspect(e.station_id) is null
     and public.auto_alarm_rain_holds(e.zone_id) is null
     and public.auto_alarm_gauges_hold(e.id) is null;
end $$;
revoke all on function public.auto_alarm_clearable(uuid) from public, anon, authenticated;
comment on function public.auto_alarm_clearable(uuid) is
  'Whether this event''s alert, an automatic gauge alert in force, could be given its all-clear '
  'now if no other alert were in force: stood long enough, water down, no rain hold, sensor '
  'trusted, no water over the same ground holding it, no draft waiting.';

-------------------------------------------------------------------------------
-- 5. Everything over the same ground that holds a gauge's all-clear, or null.
-------------------------------------------------------------------------------
create function public.auto_alarm_clear_hold(p_event uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  me record;
  v_found text;
begin
  select a.id, a.is_drill into me
    from public.auto_alarm_events x join public.alerts a on a.id = x.alert_id
   where x.id = p_event;
  if me.id is null then
    -- Never "nothing holds it" for an alert that cannot be found.
    return 'alert:unknown';
  end if;
  v_found := public.auto_alarm_gauges_hold(p_event);
  if v_found is not null then
    return v_found;
  end if;
  -- The alerts in force joined to this one by shared tambons, directly or through others. A drill
  -- counts only against a drill.
  with recursive joined (id) as (
    select me.id
    union
    select a.id
      from joined j
      join public.alert_tambons mine on mine.alert_id = j.id
      join public.alert_tambons theirs on theirs.tambon = mine.tambon
      join public.alerts a on a.id = theirs.alert_id
     where a.cancelled_at is null and a.superseded_by is null
       and public.alert_rank(a.level) > 0
       and (not a.is_drill or me.is_drill))
  select 'alert:' || a.id into v_found
    from joined j join public.alerts a on a.id = j.id
   where a.id <> me.id
     and not exists (select 1 from public.auto_alarm_events x
                      where x.alert_id = a.id and public.auto_alarm_clearable(x.id))
   order by public.alert_rank(a.level) desc, a.issued_at desc, a.id limit 1;
  return v_found;
end $$;
revoke all on function public.auto_alarm_clear_hold(uuid) from public, anon, authenticated;
comment on function public.auto_alarm_clear_hold(uuid) is
  'Why the automatic all-clear of this event''s alert must wait: what auto_alarm_gauges_hold() '
  'says, else alert:<id> of an alert, in the group joined to it by shared tambons, that would '
  'stay in force. Null when nothing holds it.';

-------------------------------------------------------------------------------
-- 6. The line in the log. The same reason at most once an hour, so a long wait leaves one legible
--    trail, and the alert's last line is always the reason now: one that comes back after another
--    is written again. A rain hold's words carry its figures, so all rain counts as one reason.
-------------------------------------------------------------------------------
create function public.auto_alarm_log_clear_hold(p_event uuid, p_reason text,
                                                 p_value double precision,
                                                 p_threshold double precision) returns void
language plpgsql security definer set search_path = '' as $$
declare
  area constant text := '^(silent|high|dam|alert):';
  e public.auto_alarm_events;
  v_last text;
begin
  select * into e from public.auto_alarm_events where id = p_event;
  select l.details ->> 'reason' into v_last
    from public.audit_log l
   where l.action = 'auto_all_clear_held' and l.entity = 'alerts'
     and l.entity_id = e.alert_id::text and l.ts > now() - interval '1 hour'
   order by l.ts desc, l.id desc limit 1;
  if e.alert_id is null
     or v_last = p_reason
     or (v_last !~ area and p_reason !~ area) then
    return;
  end if;
  insert into public.audit_log (actor, action, entity, entity_id, details)
    values (null, 'auto_all_clear_held', 'alerts', e.alert_id,
            jsonb_build_object('event', p_event, 'zone', e.zone_id, 'reason', p_reason,
                               'value', p_value, 'threshold', p_threshold));
end $$;
revoke all on function public.auto_alarm_log_clear_hold(uuid, text, double precision, double precision)
  from public, anon, authenticated;
comment on function public.auto_alarm_log_clear_hold(uuid, text, double precision, double precision) is
  'Writes auto_all_clear_held to the audit log, the same reason for an alert at most once an hour.';

-------------------------------------------------------------------------------
-- 7. The check itself. Two changes: a gauge's all-clear asks auto_alarm_clear_hold(), when it is
--    drafted and again when a held draft comes due, and the all-clear loop now runs last.
--    A reservoir's asks only auto_alarm_release_hold(), at the same two moments.
--    "create or replace" keeps the grants.
-------------------------------------------------------------------------------
create or replace function public.auto_alarm_check()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_wait text;
  v_chain uuid;
  v_area text[];
  v_drill boolean := coalesce(cfg ->> 'mode', 'drill') <> 'real';
begin
  -- The larger area first, so that when two gauges over the same ground rise in one check the
  -- wide alert goes out and the narrow one finds itself covered, rather than both being sent.
  for g in select a.station_id, s.zone_id, s.code, ar.codes as area
             from public.auto_alarm_gauges a
             join public.stations s on s.id = a.station_id
             cross join lateral (select public.gauge_area(s.id) as codes) ar
            where a.enabled and s.zone_id is not null and cardinality(ar.codes) > 0
            order by cardinality(ar.codes) desc, s.code, s.id loop
    v_area := g.area;
    select * into r from public.auto_alarm_reading(g.station_id);
    continue when r.level is null;
    -- Quiet time is the gauge's own: another gauge having spoken says nothing about this one.
    -- Nor does it count an alert of this gauge's that was folded into another automatic alert
    -- which somebody then cancelled: that decision was about the other alert.
    continue when exists (
      select 1 from public.auto_alarm_events x
       where x.station_id = g.station_id and x.level <> 'return'
         and public.alert_rank(x.level) >= public.alert_rank(r.level)
         and (x.status = 'pending' or x.created_at > now() - make_interval(hours => quiet))
         -- Not 'sent': there the area was warned by somebody else's alert, which the next test sees
         -- while it stands. Once it is cancelled, nothing has been said for this gauge.
         and x.status in ('pending', 'auto_published', 'dismissed')
         and not (x.status = 'auto_published'
                  and public.auto_alarm_folded_into_cancelled(x.alert_id))
         -- A drill warned nobody, so it never silences a real alarm (29 Dec 2026).
         and (v_drill or not exists (select 1 from public.alerts d
                                      where d.id = x.alert_id and d.is_drill)));
    -- Skipped only when every tambon of the area is already warned at this level or worse.
    continue when public.auto_alarm_covered(v_area, r.level, now() - interval '48 hours', v_drill);
    update public.auto_alarm_events set status = 'replaced', decided_at = now()
     where station_id = g.station_id and status = 'pending';
    v_hold := public.auto_alarm_suspect(g.station_id);
    -- The alert this one carries on from, if its area is already under one (5 Dec 2026).
    -- Decided again at publishing time, because a held draft can wait out its grace period.
    v_chain := (select c.alert
                  from public.auto_alarm_chain_area(v_area, r.level, v_drill, true) c limit 1);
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
         and x.status in ('pending', 'sent', 'auto_published', 'dismissed')
         -- A drill warned nobody, so it never silences a real alarm (29 Dec 2026).
         and (v_drill or not exists (select 1 from public.alerts d
                                      where d.id = x.alert_id and d.is_drill)));
    continue when exists (
      select 1 from public.alerts al join public.alert_tambons at on at.alert_id = al.id
        join public.dam_tambons dt on dt.tambon_code = at.tambon and dt.dam_code = g.dam_code
        join public.dams d on d.code = dt.dam_code and d.geometry_source = dt.source
       where al.cancelled_at is null and al.superseded_by is null and (not al.is_drill or v_drill)
         and public.alert_rank(al.level) >= public.alert_rank(r.level)
         and al.issued_at > now() - interval '48 hours');
    update public.auto_alarm_events set status = 'replaced', decided_at = now()
     where dam_code = g.dam_code and status = 'pending';
    v_hold := public.auto_alarm_reservoir_suspect(g.dam_code);
    v_area := array(select t.tambon_code from public.dam_tambons t
                      join public.dams d on d.code = t.dam_code and d.geometry_source = t.source
                     where t.dam_code = g.dam_code);
    v_chain := (select c.alert
                  from public.auto_alarm_chain_area(v_area, r.level, v_drill, false) c limit 1);
    insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                          deadline, held_reason, supersedes)
      values (g.dam_code, r.level, r.value, r.threshold, r.observed_at,
              case when v_hold is null then now() else now() + make_interval(mins => grace) end,
              v_hold, v_chain)
      returning id into v_new;
    perform public.auto_alarm_decide(v_new, g.dam_code, v_hold, null);
    n := n + 1;
  end loop;

  -- Held drafts whose grace time has run out: the old path, unchanged but for the audit word.
  -- Alarms before all-clears (29 Dec 2026): when both come due in one check, no all-clear may be
  -- judged, let alone sent, before the alarms over the same ground have been.
  for e in select * from public.auto_alarm_events where status = 'pending' and deadline <= now()
            order by (level = 'return'), deadline, id loop
    -- The whole area was warned meanwhile, by a person or another gauge: that stands. A gauge's
    -- draft with only part of its area warned still goes out.
    if e.level <> 'return' and e.dam_code is null
       and public.auto_alarm_covered(public.gauge_area(e.station_id), e.level, e.created_at,
                                     false) then
      -- It replaces nothing now, so it must not hold back the all-clear of the alert it named.
      update public.auto_alarm_events set status = 'sent', decided_at = now(), supersedes = null
       where id = e.id;
      continue;
    end if;
    if e.level <> 'return' and e.dam_code is not null and exists (
         select 1 from public.alerts al join public.alert_tambons at on at.alert_id = al.id
           join public.dam_tambons dt on dt.tambon_code = at.tambon and dt.dam_code = e.dam_code
           join public.dams d on d.code = dt.dam_code and d.geometry_source = dt.source
          where al.issued_at >= e.created_at and al.cancelled_at is null and not al.is_drill
            and public.alert_rank(al.level) >= public.alert_rank(e.level)) then
      -- It replaces nothing now, so it must not hold back the all-clear of the alert it named.
      update public.auto_alarm_events set status = 'sent', decided_at = now(), supersedes = null
       where id = e.id;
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
      -- Asked again here for the same reason it is asked below, before the draft is made: while
      -- the draft was held for the admins, another alert, a river or new rain may have overtaken
      -- it. It lapses rather than publishes, and the all-clear loop is free to draft another the
      -- moment that is over - a lapsed event blocks nothing.
      select x.id into v_new from public.auto_alarm_events x
       where x.alert_id = e.supersedes and x.status = 'auto_published' limit 1;
      v_wait := case when e.dam_code is null then public.auto_alarm_clear_hold(v_new)
                     else public.auto_alarm_release_hold(e.supersedes) end;
      if v_wait is not null then
        update public.auto_alarm_events set status = 'lapsed', decided_at = now(),
               note = 'held by something over the same ground: ' || v_wait where id = e.id;
        perform public.auto_alarm_log_clear_hold(v_new, v_wait, r.value, r.threshold);
        continue;
      end if;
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
  -- The all-clear. Every alert this path published that is still in force, has stood long
  -- enough, and whose water is clearly back down.
  -- Last, after the due drafts (29 Dec 2026): when one all-clear of an overlapping group has just
  -- been published from a held draft, the others follow in this same check, not five minutes on.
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
                                 and case when x.dam_code is not null
                                          then y.dam_code = x.dam_code
                                          else y.dam_code is null
                                               and y.station_id = x.station_id end)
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

    -- The water is down here. Is anything over the same ground still high, silent or in force?
    -- (29 Dec 2026.) Asked before the rain, so that a wet spell never hides it from the bell.
    -- A reservoir's own all-clear waits only for a release notice its alert replaced.
    v_wait := case when e.dam_code is null then public.auto_alarm_clear_hold(e.event)
                   else public.auto_alarm_release_hold(e.alert) end;
    if v_wait is not null then
      perform public.auto_alarm_log_clear_hold(e.event, v_wait, r.value, r.threshold);
      continue;
    end if;

    -- Is it still raining on the zone? (5 Dec 2026.) A reservoir notice covers the tambons below
    -- a dam rather than a basin, so it has no zone rain to read.
    v_rain := public.auto_alarm_rain_holds(e.zone_id);
    if v_rain is not null then
      perform public.auto_alarm_log_clear_hold(e.event, v_rain, r.value, r.threshold);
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

  return n;
end $function$;

-------------------------------------------------------------------------------
-- 8. The admins' bell: one more queue, heldClear. Nothing else in it moves.
-------------------------------------------------------------------------------
create or replace function public.admin_attention()
 RETURNS TABLE(queue text, waiting integer, newest_id text, newest_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  /*
   * An alert whose own river is down, but whose all-clear waits for something over the same ground
   * (29 Dec 2026): a gauge still near its Watch line or silent, a dam it replaced still full, or
   * another alert in force. It may wait for ever on a silent gauge or on a person's alert, so the
   * admins are told: they can look, and extend, replace or cancel by hand. Rain is left out: it
   * ends by itself.
   *
   * The hold is logged once an hour at a five-minute check, so the window is a little over the
   * hour: at exactly one hour the line would blink out until the next check. The time given is
   * when the wait began, so the hourly line in the log does not make it look new.
   */
  return query
  with held as (
    select a.id, min(l.ts) as since
      from public.alerts a
      join public.audit_log l on l.entity = 'alerts' and l.entity_id = a.id::text
     where a.cancelled_at is null and a.superseded_by is null
       and l.action = 'auto_all_clear_held'
       and l.details ->> 'reason' ~ '^(silent|high|dam|alert):'
     group by a.id
    -- 70 minutes, not 60: the log is written once an hour by a check that runs every five, so the
    -- next line can come up to one check late. 60 would drop the queue in between.
    having max(l.ts) > now() - interval '70 minutes')
  select 'heldClear', count(*)::integer,
         (select h.id::text from held h order by h.since desc, h.id limit 1),
         max(h.since)
    from held h;
end $function$;
