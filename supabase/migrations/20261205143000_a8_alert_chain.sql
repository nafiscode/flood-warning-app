/*
 * A rising river is one alert, not a pile of them (the owner, 5 Dec 2026).
 *
 * This morning showed why. At 05:14 Bangkok the owner published a Watch for the Bang Nara by
 * hand, 16 tambons. At 10:05 X.73 crossed its Warning line and the alarm published a real
 * Warning to the same 16 tambons - as a SEPARATE alert, with the Watch left standing. For two
 * and a half hours those tambons carried two alerts at two levels, and the map's pager said
 * "1 of 2". At 12:34 somebody cancelled the Watch by hand. That tidying up is what this
 * migration does by itself.
 *
 * The rule: when the alarm publishes a level for a zone (or a dam), every alert already in
 * force whose own area lies INSIDE that alert's area, and whose level is LOWER, is superseded
 * by it. Three things follow from "inside" and "lower", and they are the whole safety argument:
 *
 *   - Nobody is dropped. The new alert reaches the zone's whole tambon list, which contains the
 *     area of everything it replaces, so every person who was warned is warned again - at the
 *     higher level. An alert reaching further than this zone is never touched, so a warning for
 *     one basin can never retire a province-wide alert, nor swell to cover it.
 *   - No level is ever hidden or lowered (safety rule 3). The chain only ever runs upwards:
 *     Watch -> Warning -> Evacuate. The all-clear is the one step down, and it already worked
 *     this way - it answers the alert it supersedes and reaches exactly that alert's area.
 *   - A drill supersedes a drill and a real alert a real one, never across, the same rule the
 *     all-clear has carried since October.
 *
 * It replaces an alert a PERSON issued, if that alert is lower and inside the zone, because that
 * is what the owner asked for and what they did by hand this morning. Code may not publish an
 * alert (safety rule 2) and this does not: a person's Watch is retired only by a higher alert
 * that the owner's own ticked gauge has already caused to be published. `auto_alarm.chain_human`
 * turns that half off in one statement, leaving the alarm chaining only its own alerts; it starts
 * on, as asked. Nothing here publishes anything that was not published before.
 *
 * Why the decision is made at publishing time and not when the draft is written: a held draft can
 * sit out its grace period, and in those twenty minutes an admin may cancel, replace or raise
 * something. The draft still records its link so the console can show it, but the link is
 * checked again before it is used, and an upgrade is never refused for want of its predecessor.
 */

-------------------------------------------------------------------------------
-- 1. The switch.
-------------------------------------------------------------------------------
update public.system_settings
   set value = value || jsonb_build_object('chain_human', true),
       note = note || ' `chain_human`: whether a step up also supersedes an alert a person '
                   || 'issued over the same ground, when it is lower and inside this zone.'
 where key = 'auto_alarm';

-------------------------------------------------------------------------------
-- 1b. The table allowed a link only on an all-clear, which is the assumption being lifted.
--     Nothing replaces the check: `supersedes` is a foreign key to `alerts`, and which alerts
--     may be superseded is decided by auto_alarm_chain() below, where the reasoning lives.
--
--     Note while here, for whoever reads this next: auto_alarm_events_level_check allows only
--     warning, evacuate and return. The alarm has never drafted a Watch and does not now - it
--     grades at Warning and above - so a Watch in a chain is always one a person issued.
-------------------------------------------------------------------------------
alter table public.auto_alarm_events
  drop constraint if exists auto_alarm_events_supersedes_is_return;

-------------------------------------------------------------------------------
-- 2. What a new alert at this level carries on from: the alerts in force whose area is inside
--    this zone's (or this dam's) and whose level is lower, worst first, then newest.
--
--    `alert_rank()` gives a return 0, so an all-clear in force is never in this list; and an
--    alert with no tambons at all cannot be "inside" anything, which the `having` guards.
-------------------------------------------------------------------------------
create function public.auto_alarm_chain(p_zone uuid, p_dam text, p_level public.alert_level,
                                        p_drill boolean)
returns table (alert uuid, level public.alert_level, by_person boolean, tambons integer)
language sql stable security definer set search_path = '' as $$
  with area as (
    select t.tambon_code as code from public.warning_zone_tambons t
      where p_zone is not null and t.zone_id = p_zone
    union
    select t.tambon_code from public.dam_tambons t
      join public.dams d on d.code = t.dam_code and d.geometry_source = t.source
     where p_dam is not null and t.dam_code = p_dam
  )
  select a.id, a.level,
         not exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id),
         count(*)::integer
    from public.alerts a
    join public.alert_tambons t on t.alert_id = a.id
   where a.cancelled_at is null and a.superseded_by is null
     and a.is_drill = p_drill
     and public.alert_rank(a.level) < public.alert_rank(p_level)
     and public.alert_rank(a.level) > 0
     and (coalesce((select (s.value ->> 'chain_human')::boolean from public.system_settings s
                     where s.key = 'auto_alarm'), true)
          or exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id))
   group by a.id, a.level, a.issued_at
  having count(*) = count(*) filter (where t.tambon in (select code from area))
     and (select count(*) from area) > 0
   order by public.alert_rank(a.level) desc, a.issued_at desc
$$;
revoke all on function public.auto_alarm_chain(uuid, text, public.alert_level, boolean)
  from public, anon, authenticated;
comment on function public.auto_alarm_chain(uuid, text, public.alert_level, boolean) is
  'The alerts in force that a new automatic alert at this level should carry on from: lower in '
  'level, their whole area inside this zone''s or this dam''s, same drill flag. Worst first.';

/** Just the chief of them, for the draft to record. */
create function public.auto_alarm_chain_head(p_zone uuid, p_dam text, p_level public.alert_level,
                                             p_drill boolean)
returns uuid language sql stable security definer set search_path = '' as $$
  select c.alert from public.auto_alarm_chain(p_zone, p_dam, p_level, p_drill) c limit 1
$$;
revoke all on function public.auto_alarm_chain_head(uuid, text, public.alert_level, boolean)
  from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 3. The tick records the link when it drafts a step up.
--    This is the LIVE definition (pg_get_functiondef, 5 Dec 2026, so it carries the rain guard
--    of 20261205060000 and auto_alarm_decide) with the link added and nothing else changed.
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
end $$
;

-------------------------------------------------------------------------------
-- 4. Publishing honours the link, and sweeps up every lower alert it covers.
--    Again the LIVE definition with two changes: the block that decides the chain for a level
--    that is not a return, and the superseding at the end, which was return-only before.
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
            case when coalesce((cfg ->> 'line')::boolean, true)
                 then array['push', 'line']::text[] else array['push']::text[] end)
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

-------------------------------------------------------------------------------
-- 5. The one alert in force tonight, for the record: X.73's real Warning over the Bang Nara,
--    published at 10:05 Bangkok. Nothing is changed here - the Watch that stood beside it was
--    already cancelled by hand at 12:34, and this migration only decides what happens NEXT
--    time, which may be soon: X.73 was at 14.54 m at 13:00, with Evacuate at 14.90.
-------------------------------------------------------------------------------
