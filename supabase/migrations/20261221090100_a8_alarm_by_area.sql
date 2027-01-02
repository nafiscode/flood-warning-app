/*
 * The automated alarm warns a gauge's area and judges by it (the owner, 24 Dec 2026).
 * docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md, amended by
 * 2026-12-24-strict-gauge-area-design.md.
 *
 * Until now every gauge spoke for its whole basin zone: its alert went to every tambon of the
 * zone, and one gauge's alert, draft or quiet time silenced every other gauge there. From here a
 * gauge speaks for gauge_area(): its reviewed list, or the whole zone until a list is reviewed.
 *
 *   - An alert goes to the area. It is skipped only when EVERY tambon of the area is already
 *     under an alert of that level or worse issued in the last 48 hours, whoever issued it.
 *   - Quiet time and the replacing of a held draft belong to the gauge, not the zone.
 *   - A new alert replaces the lower alerts wholly inside its area, as before, and now also the
 *     alarm's own gauge alerts at the SAME level. A person's alert, or a reservoir's, at the same
 *     level always stands.
 *   - While the alarm is in real mode, a drill it published is not quiet time, for a gauge or a
 *     reservoir.
 *
 * What does not move: the thresholds, the readings an alarm needs, the sanity check, the rain
 * hold, and otherwise a reservoir's own tests, area and all-clear. The alarm is still the only
 * thing that publishes (safety rule 2) and no level is hidden or lowered (safety rule 3): only an
 * alert whose whole area is warned again at its level or a higher one is ever replaced.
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
      ('public.auto_alarm_check()', '6dcf0d387b19157ee6b123996545bf58'),
      ('public.auto_alarm_publish(uuid)', '025dcf3bc42ac6824353b385fc10bd8e'),
      ('public.auto_alarm_chain(uuid, text, public.alert_level, boolean)',
       '81df0f0c9af4200dd3e1cfbc6786d322'),
      ('public.auto_alarm_chain_head(uuid, text, public.alert_level, boolean)',
       'bdbf5e4247b4724431e2b5e7cd0d763a')) as v(signature, body) loop
    select md5(replace(p.prosrc, E'\r', '')) into installed
      from pg_proc p where p.oid = to_regprocedure(f.signature);
    if installed is distinct from f.body then
      raise exception '% is not the definition this migration was written from (found %)',
        f.signature, coalesce(installed, 'no such function');
    end if;
  end loop;
end $$;

-------------------------------------------------------------------------------
-- 1. Is every tambon of an area already warned at this level or worse? An empty area is not:
--    "covered" makes the alarm say nothing, so it is never the answer to a missing list.
-------------------------------------------------------------------------------
create function public.auto_alarm_covered(p_area text[], p_level public.alert_level,
                                          p_since timestamptz, p_drill boolean)
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(cardinality(p_area), 0) > 0
     and not exists (
       select 1 from unnest(p_area) as c(code)
        where not exists (
          select 1 from public.alerts al
            join public.alert_tambons t on t.alert_id = al.id and t.tambon = c.code
           where al.cancelled_at is null and al.superseded_by is null
             and (not al.is_drill or p_drill)
             and public.alert_rank(al.level) >= public.alert_rank(p_level)
             and al.issued_at >= p_since));
$$;
revoke all on function public.auto_alarm_covered(text[], public.alert_level, timestamptz, boolean)
  from public, anon, authenticated;
comment on function public.auto_alarm_covered(text[], public.alert_level, timestamptz, boolean) is
  'Whether every tambon of the area is under an alert in force at this level or worse, issued '
  'since p_since. Drills count only when p_drill. False for an empty area.';

-------------------------------------------------------------------------------
-- 2. What a new alert over an area replaces. `alert_rank()` gives a return 0, so an all-clear is
--    never in this list, and an alert with no tambons has no row to be inside anything with.
-------------------------------------------------------------------------------
create function public.auto_alarm_chain_area(p_area text[], p_level public.alert_level,
                                             p_drill boolean, p_same boolean)
returns table (alert uuid, level public.alert_level, by_person boolean, tambons integer)
language sql stable security definer set search_path = '' as $$
  with live as (
    select a.id, a.level, a.issued_at,
           exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id) as automatic,
           exists (select 1 from public.auto_alarm_events x
                    where x.alert_id = a.id and x.dam_code is null) as by_gauge
      from public.alerts a
     where a.cancelled_at is null and a.superseded_by is null
       and a.is_drill = p_drill
       and public.alert_rank(a.level) > 0
  )
  select l.id, l.level, not l.automatic, count(*)::integer
    from live l
    join public.alert_tambons t on t.alert_id = l.id
   where (public.alert_rank(l.level) < public.alert_rank(p_level)
          and (l.automatic
               or coalesce((select (s.value ->> 'chain_human')::boolean
                              from public.system_settings s where s.key = 'auto_alarm'), true)))
      -- Never a reservoir's: the gauge's all-clear would then lift the dam's warning too.
      or (p_same and l.by_gauge
          and public.alert_rank(l.level) = public.alert_rank(p_level))
   group by l.id, l.level, l.issued_at, l.automatic
  having count(*) = count(*) filter (where t.tambon = any (p_area))
   order by public.alert_rank(l.level) desc, l.issued_at desc
$$;
revoke all on function public.auto_alarm_chain_area(text[], public.alert_level, boolean, boolean)
  from public, anon, authenticated;
comment on function public.auto_alarm_chain_area(text[], public.alert_level, boolean, boolean) is
  'The alerts in force that a new automatic alert at this level over this area replaces: their '
  'whole area inside it, same drill flag, and lower in level or, with p_same, the alarm''s own '
  'for a gauge at the same level. Worst first, then newest.';

-------------------------------------------------------------------------------
-- 3. Was this alert folded into a later automatic one that somebody then cancelled? Without it,
--    cancelling one gauge's false alarm would also silence, for the whole quiet time, a second
--    gauge whose true alert the false one had replaced. An all-clear at the end of the chain is
--    not a cancelled alarm: it closes by itself an hour later, and the quiet time stands.
-------------------------------------------------------------------------------
create function public.auto_alarm_folded_into_cancelled(p_alert uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive later as (
    select a.superseded_by as id from public.alerts a where a.id = p_alert
    union
    select a.superseded_by from later l join public.alerts a on a.id = l.id
  )
  select exists (
    select 1 from later l join public.alerts a on a.id = l.id
     where a.superseded_by is null and a.cancelled_at is not null and a.level <> 'return'
       and exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id));
$$;
revoke all on function public.auto_alarm_folded_into_cancelled(uuid)
  from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 4. The tick. The gauge loop, the all-clear's "is a draft pending" and the held drafts' "was it
--    warned meanwhile" move to the gauge's area; the reservoir loop keeps its own tests.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_alarm_check()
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
end $function$;
revoke all on function public.auto_alarm_check() from public, anon, authenticated;
comment on function public.auto_alarm_check() is
  'The automated alarm (safety rule 2). A gauge is skipped while every tambon of its area '
  '(gauge_area) is under an alert of the level it would raise, or worse; a dam while any of its '
  'tambons is. A real alert counts in either mode, a drill only while the alarm is in drill mode '
  '(14 Dec 2026).';

-------------------------------------------------------------------------------
-- 5. Publishing: to the gauge's area as it stands now, or the dam's tambons. An all-clear still
--    goes to the tambons of the alert it answers.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_alarm_publish(p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    codes := public.gauge_area(e.station_id);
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
    -- whatever the gauge's area is now: the all-clear reaches exactly the people who were warned.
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
     * area reads as one alert at one level and the older one does not linger.
     *
     * Decided HERE and not only when the draft was made, because a held draft can sit out its
     * grace period while the ground changes under it. Nothing is ever lost by it: only an alert
     * whose own area is inside this one's is replaced, so everybody who was warned is warned
     * again, at that level or a higher one. A gauge's alert also replaces the alarm's own alerts
     * for gauges at the SAME level inside its area (24 Dec 2026), never a person's or a
     * reservoir's. And an upgrade is never refused for want of its predecessor - if that alert
     * has gone, the link is simply dropped and this alert goes out alone.
     */
    select coalesce(array_agg(c.alert), '{}'::uuid[]) into v_covered
      from public.auto_alarm_chain_area(codes, e.level, drill, e.dam_code is null) c;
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
  -- gauge_area() answers an empty list, not null, for a gauge that is gone.
  if tpl is null or coalesce(cardinality(codes), 0) = 0 or issuer is null then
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
    -- Every alert this one replaces, not only the chief of them: an alert left behind here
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
end $function$;
revoke all on function public.auto_alarm_publish(uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 6. The zone-wide chain has no caller left.
-------------------------------------------------------------------------------
drop function public.auto_alarm_chain_head(uuid, text, public.alert_level, boolean);
drop function public.auto_alarm_chain(uuid, text, public.alert_level, boolean);

-------------------------------------------------------------------------------
-- 7. A draft answered by somebody else's alert is marked 'sent' and replaces nothing. The alarm
--    now drops the link when it marks one; the alarm before this did not, and a link left behind
--    holds back the all-clear of the alert it names, and of every alert over the same ground, for
--    ever. After the functions above, so that no check of the old alarm can leave another.
-------------------------------------------------------------------------------
update public.auto_alarm_events set supersedes = null
 where status = 'sent' and supersedes is not null;
