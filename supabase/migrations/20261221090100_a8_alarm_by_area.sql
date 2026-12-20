/*
 * The alarm warns the gauge's area and judges by it (design 2026-12-20, per-gauge warning areas).
 *
 * Until now a gauge's alert went to its whole basin zone, and everything the alarm decided was
 * keyed by that zone: one alert per zone stood in the way of every other gauge in it, one draft
 * replaced another gauge's draft, and the 12-hour quiet time was shared by the whole basin. Two
 * PAT002 Watches (19 and 20 Dec) each reached all 76 Pattani tambons, Betong included.
 *
 * Now each gauge has an AREA, `gauge_area()` (20261221090000): the list an admin has reviewed,
 * else - and this is the default for every gauge today - the whole zone, exactly as before.
 *
 * WHAT CHANGES, gauges only (the reservoir path keeps `dam_tambons` and its own rules):
 *   - Publish: the alert reaches `gauge_area(station)`.
 *   - Covered: a gauge is skipped only if EVERY tambon of its area already has a real alert in
 *     force at this level or worse from the last 48 hours (a drill too, while the alarm is in
 *     drill mode, as since 14 Dec). One tambon left uncovered, and the whole area is warned.
 *   - Quiet (12 h) and replacing a held draft are keyed by the gauge, not the zone. So an admin
 *     who cancels or dismisses one gauge's false alarm no longer silences a second gauge over the
 *     same ground that is still above its line.
 *   - A held draft that comes due is marked `sent` only if real alerts issued since it was drafted
 *     cover its whole area.
 *   - The supersede chain is keyed by area: lower alerts wholly inside it, as before (a person's
 *     only while `chain_human`); and at the SAME level, alerts the alarm published for a GAUGE wholly
 *     inside it - so a downstream gauge rising after an upstream one leaves one alert, not two.
 *     A person's alert at the same level is never superseded.
 *   - Gauges are visited larger area first, then by code, so in one tick a downstream gauge
 *     speaks first and an upstream gauge inside its area has nothing to add.
 *
 * WHAT DOES NOT: the readings and their two-reading rule, the sanity hold and grace time, the
 * suspect mark, the drill guard, the rain guard, the Watch rung, the channels (LINE and push,
 * `watch_line`), the audit rows, and the all-clear, which still answers its own alert's tambons
 * (the "no pending draft" test is now per gauge, the rest of the all-clear is Task 3's).
 *
 * Nothing new publishes (safety rule 2): this changes who the existing alarm reaches. No level is
 * hidden or lowered (safety rule 3): a chain only ever runs to an equal or higher level, and only
 * ever over an alert whose whole area the new alert also reaches.
 *
 * The functions below are rebuilt from the definitions of 20261205160000_a8_alarm_watch with the
 * 20261214220000_a8_drill_blocks_drill patch. To refuse a silent revert, the migration first checks
 * that the live definitions still carry the marks of that work, and stops if they do not.
 */

-------------------------------------------------------------------------------
-- 0. Refuse to run over definitions that have moved on since the ones this was written from.
-------------------------------------------------------------------------------
do $$
declare
  chk text := replace(pg_get_functiondef('public.auto_alarm_check()'::regprocedure), E'\r', '');
  pub text := replace(pg_get_functiondef('public.auto_alarm_publish(uuid)'::regprocedure), E'\r', '');
  mark text;
  times integer;
begin
  foreach mark in array array[
      'and (not al.is_drill or v_drill)',
      'public.auto_alarm_rain_holds(e.zone_id)'] loop
    times := (length(chk) - length(replace(chk, mark, ''))) / length(mark);
    if times <> 2 then
      raise exception 'auto_alarm_check() has changed: expected % twice, found %', mark, times;
    end if;
  end loop;
  foreach mark in array array[
      'public.auto_alarm_chain_head(g.zone_id, null, r.level, v_drill)',
      'public.auto_alarm_chain_head(null, g.dam_code, r.level, v_drill)',
      'x.level in (''watch'', ''warning'', ''evacuate'')',
      'perform public.auto_alarm_decide(v_new, g.code, v_hold, g.station_id)',
      'perform public.auto_alarm_decide(v_new, e.code, v_hold, e.station_id)'] loop
    if position(mark in chk) = 0 then
      raise exception 'auto_alarm_check() has changed: % not found', mark;
    end if;
  end loop;
  foreach mark in array array[
      'public.auto_alarm_chain(e.zone_id, e.dam_code, e.level, drill)',
      'v_channels := old.channels',
      'watch_line',
      'public.alert_drill_messages(f.level, codes)'] loop
    if position(mark in pub) = 0 then
      raise exception 'auto_alarm_publish() has changed: % not found', mark;
    end if;
  end loop;
end $$;

-------------------------------------------------------------------------------
-- 1. Covered: every tambon of the area has an alert in force at this level or worse, issued
--    since p_since. A drill counts only when p_drill. An empty or null area is never covered,
--    so a gauge with no area can never be "already warned".
-------------------------------------------------------------------------------
create function public.auto_alarm_covered(p_area text[], p_level public.alert_level,
                                          p_since timestamptz, p_drill boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(cardinality(p_area), 0) > 0
     and not exists (
       select 1 from unnest(p_area) as c(code)
        where not exists (
          select 1 from public.alerts al
            join public.alert_tambons at on at.alert_id = al.id
           where at.tambon = c.code
             and al.cancelled_at is null and al.superseded_by is null
             and public.alert_rank(al.level) >= public.alert_rank(p_level)
             and al.issued_at >= p_since
             and (not al.is_drill or p_drill)));
$$;
revoke all on function public.auto_alarm_covered(text[], public.alert_level, timestamptz, boolean)
  from public, anon, authenticated;
comment on function public.auto_alarm_covered(text[], public.alert_level, timestamptz, boolean) is
  'Whether every tambon of p_area has an alert in force at p_level or worse issued since p_since '
  '(a drill only when p_drill). False for an empty area.';

-------------------------------------------------------------------------------
-- 2. What a new alert over this area carries on from: alerts in force, same drill flag, their
--    whole area inside p_area, and either lower in level (a person's only while chain_human) or,
--    when p_same, at the same level and published by the alarm for a gauge (never a reservoir's
--    notice, which keeps its own all-clear). Worst first, then newest.
--    `alert_rank()` gives a return 0, so an all-clear is never in it.
-------------------------------------------------------------------------------
create function public.auto_alarm_chain_area(p_area text[], p_level public.alert_level,
                                             p_drill boolean, p_same boolean)
returns table (alert uuid, level public.alert_level, by_person boolean, tambons integer)
language sql stable security definer set search_path = '' as $$
  select a.id, a.level,
         not exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id),
         count(*)::integer
    from public.alerts a
    join public.alert_tambons t on t.alert_id = a.id
   where coalesce(cardinality(p_area), 0) > 0
     and a.cancelled_at is null and a.superseded_by is null
     and a.is_drill = p_drill
     and public.alert_rank(a.level) > 0
     and ((public.alert_rank(a.level) < public.alert_rank(p_level)
           and (coalesce((select (s.value ->> 'chain_human')::boolean from public.system_settings s
                           where s.key = 'auto_alarm'), true)
                or exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id)))
          or (p_same
              and public.alert_rank(a.level) = public.alert_rank(p_level)
              -- A gauge's own alert only: a reservoir's notice keeps its own all-clear path.
              and exists (select 1 from public.auto_alarm_events x
                           where x.alert_id = a.id and x.station_id is not null)))
   group by a.id, a.level, a.issued_at
  having count(*) = count(*) filter (where t.tambon = any (p_area))
   order by public.alert_rank(a.level) desc, a.issued_at desc
$$;
revoke all on function public.auto_alarm_chain_area(text[], public.alert_level, boolean, boolean)
  from public, anon, authenticated;
comment on function public.auto_alarm_chain_area(text[], public.alert_level, boolean, boolean) is
  'The alerts in force a new automatic alert over p_area should supersede: wholly inside it, same '
  'drill flag, lower in level (a person''s only while chain_human), or at the same level when '
  'p_same and published by the alarm for a gauge. Worst first, then newest.';

-------------------------------------------------------------------------------
-- 3. The tick. The definition of 20261205160000 with the 20261214220000 drill patch; changed
--    in the gauge loop (area, order, quiet, cover, draft replacement, chain), the dam loop's
--    chain call, the all-clear's "no pending draft" test and the held drafts' "a person acted".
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
  v_area text[];
  v_drill boolean := coalesce(cfg ->> 'mode', 'drill') <> 'real';
begin
  -- Larger areas first, then by code: a downstream gauge speaks before an upstream one inside it.
  for g in select q.station_id, q.zone_id, q.code, q.area
             from (select a.station_id, s.zone_id, s.code,
                          public.gauge_area(a.station_id) as area
                     from public.auto_alarm_gauges a
                     join public.stations s on s.id = a.station_id
                    where a.enabled and s.zone_id is not null) q
            order by coalesce(cardinality(q.area), 0) desc, q.code loop
    v_area := g.area;
    continue when coalesce(cardinality(v_area), 0) = 0;
    select * into r from public.auto_alarm_reading(g.station_id);
    continue when r.level is null;
    -- Quiet: this gauge has already spoken at this level or worse (or has a draft waiting).
    continue when exists (
      select 1 from public.auto_alarm_events x
       where x.station_id = g.station_id and x.level <> 'return'
         and public.alert_rank(x.level) >= public.alert_rank(r.level)
         and (x.status = 'pending' or x.created_at > now() - make_interval(hours => quiet))
         and x.status in ('pending', 'sent', 'auto_published', 'dismissed'));
    -- Already warned: every tambon of the area has this level or worse in force.
    continue when public.auto_alarm_covered(v_area, r.level, now() - interval '48 hours', v_drill);
    update public.auto_alarm_events set status = 'replaced', decided_at = now()
     where station_id = g.station_id and status = 'pending';
    v_hold := public.auto_alarm_suspect(g.station_id);
    -- The alert this one carries on from, if the area is already under one it supersedes.
    -- Decided again at publishing time, because a held draft can wait out its grace period.
    v_chain := (select c.alert from public.auto_alarm_chain_area(v_area, r.level, v_drill, true) c
                limit 1);
    insert into public.auto_alarm_events (zone_id, station_id, level, value, threshold,
                                          observed_at, deadline, held_reason, supersedes)
      values (g.zone_id, g.station_id, r.level, r.value, r.threshold, r.observed_at,
              case when v_hold is null then now() else now() + make_interval(mins => grace) end,
              v_hold, v_chain)
      returning id into v_new;
    perform public.auto_alarm_decide(v_new, g.code, v_hold, g.station_id);
    n := n + 1;
  end loop;

  for g in select a.dam_code, d.name ->> 'th' as name,
                  (select array_agg(t.tambon_code order by t.tambon_code)
                     from public.dam_tambons t
                    where t.dam_code = d.code and t.source = d.geometry_source) as area
             from public.auto_alarm_dams a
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
       where al.cancelled_at is null and al.superseded_by is null and (not al.is_drill or v_drill)
         and public.alert_rank(al.level) >= public.alert_rank(r.level)
         and al.issued_at > now() - interval '48 hours');
    update public.auto_alarm_events set status = 'replaced', decided_at = now()
     where dam_code = g.dam_code and status = 'pending';
    v_hold := public.auto_alarm_reservoir_suspect(g.dam_code);
    v_chain := (select c.alert from public.auto_alarm_chain_area(g.area, r.level, v_drill, false) c
                limit 1);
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
              -- No draft of the same gauge (or the same dam) waiting.
              and not exists (select 1 from public.auto_alarm_events y
                               where y.status = 'pending'
                                 and case when x.dam_code is not null
                                          then y.dam_code = x.dam_code
                                          else y.dam_code is null and y.station_id = x.station_id
                                     end)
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

  -- Held drafts whose grace time has run out.
  for e in select * from public.auto_alarm_events where status = 'pending' and deadline <= now() loop
    -- Real alerts issued since the draft cover its whole area: those stand.
    if e.level <> 'return' and e.dam_code is null and e.station_id is not null
       and public.auto_alarm_covered(public.gauge_area(e.station_id), e.level, e.created_at,
                                     false) then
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
comment on function public.auto_alarm_check() is
  'The automated alarm (safety rule 2). A gauge warns its area (gauge_area(): the reviewed list, '
  'else the whole zone) and is skipped only while every tambon of that area has an alert of the '
  'level it would raise, or worse, in force: a real alert in either mode, a drill only while the '
  'alarm is in drill mode. Quiet time and held drafts are per gauge (21 Dec 2026).';

-------------------------------------------------------------------------------
-- 4. Publishing. The definition of 20261205160000 with: a gauge's tambons from gauge_area(), an
--    empty area lapsing like a missing one, and the chain by area (same level too, for a gauge).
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
    -- The gauge's area: its reviewed list, else the whole zone (21 Dec 2026).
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
    -- whatever the gauge's area looks like now: the all-clear reaches exactly the people who
    -- were warned.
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
     * A step up carries on from the alerts already in force over the same ground (the owner,
     * 5 Dec 2026), and a gauge's alert also takes over the alarm's own alerts at the same level
     * that lie wholly inside its area (21 Dec 2026): what is published here replaces them instead
     * of standing beside them.
     *
     * Decided HERE and not only when the draft was made, because a held draft can sit out its
     * grace period while the ground changes under it. Nothing is ever lost by it: only an alert
     * whose own area is inside this one's is replaced, so everybody who was warned is warned
     * again, at the same or a higher level. And an alert is never refused for want of its
     * predecessor - if that alert has gone, the link is simply dropped and this alert goes out
     * alone.
     */
    select coalesce(array_agg(c.alert order by c.n), '{}'::uuid[]) into v_covered
      from public.auto_alarm_chain_area(codes, e.level, drill, e.dam_code is null)
           with ordinality as c(alert, level, by_person, tambons, n);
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
    -- Every alert this one covers, not only the chief of them: an alert left behind here
    -- would stand for ever, since the all-clear answers one alert and a reader would see two
    -- alerts at once for the same place.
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

-------------------------------------------------------------------------------
-- 5. The zone-keyed chain is no longer called by anything.
-------------------------------------------------------------------------------
drop function public.auto_alarm_chain_head(uuid, text, public.alert_level, boolean);
drop function public.auto_alarm_chain(uuid, text, public.alert_level, boolean);
