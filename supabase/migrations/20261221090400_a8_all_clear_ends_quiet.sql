/*
 * When a gauge's or a reservoir's quiet time is over (the owner, 29 to 31 Dec 2026).
 *
 * After an automatic alert a gauge or a reservoir stays quiet for `quiet_hours` (12) at that level or lower. That
 * ran on after the alarm had said "safe to return", and after an admin had all-cleared or lowered
 * the alert, so a river that rose again raised nothing. An automatic alert now stops counting as
 * quiet time when:
 *  - the alarm answered it with its own all-clear (itself, or the alert it was folded into);
 *  - a person's all-clear was put over it, or over anything after it. The one all-clear that keeps
 *    quiet is a person's, put straight over the automatic all-clear, covering the whole area;
 *  - a person lowered it (a Watch over a Warning) and the water has since risen by the margin
 *    above where it stood at that moment (10 cm for a river, 1% of capacity for a reservoir), or
 *    there was no reading then to compare with. A higher level than the one lowered is never
 *    held back, margin or not.
 * A cancellation and a dismissed draft keep the quiet time as before. A gauge that has spoken
 * again has a new quiet time, so one act of a person brings at most one new alert. An admin who
 * means to stop a gauge or a reservoir unticks it.
 */

-- The two margins, first guesses, kept where they can be changed without a migration.
update public.system_settings
   set value = value || jsonb_build_object(
         'lowered', jsonb_build_object('river_m', 0.10, 'reservoir_pct', 1))
 where key = 'auto_alarm' and not value ? 'lowered';
create function public.auto_alarm_quiet_ended(
  p_alert uuid, p_station uuid, p_dam text, p_level public.alert_level, p_value double precision
) returns boolean
language sql stable security definer set search_path = '' as $$
  -- The alert and whatever it was folded into or replaced by, however many steps on. `auto` is
  -- the alarm's own, and `old` marks which of them were.
  with recursive chain as (
    select a.id, a.superseded_by, a.level,
           exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id) as auto,
           exists (select 1 from public.auto_alarm_events x
                    where x.alert_id = a.id and x.level = 'return') as auto_return
      from public.alerts a where a.id = p_alert
    union
    select a.id, a.superseded_by, a.level,
           exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id),
           exists (select 1 from public.auto_alarm_events x
                    where x.alert_id = a.id and x.level = 'return')
      from public.alerts a join chain c on a.id = c.superseded_by
  ),
  -- Each place where a person replaced one of them.
  person as (
    select c.level as was, c.auto as was_auto, c.auto_return, a.id, a.level, a.issued_at
      from chain c join public.alerts a on a.id = c.superseded_by
     where not exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id)
  )
  select
    -- A person's all-clear over something other than the automatic all-clear.
    exists (select 1 from person p
             where p.level = 'return' and p.was <> 'return')
    -- A person lowered an automatic alert, and the water has since risen by the margin above
    -- where it stood then. A level above the lowered one never gets here: the quiet test only
    -- counts events at the new reading's level or higher.
    or exists (
      select 1 from person p
       cross join (select s.value as cfg from public.system_settings s
                    where s.key = 'auto_alarm') c
       cross join lateral (
         select case when p_dam is null then (
                  select o.value from public.observations o
                   where o.station_id = p_station and o.variable = 'water_level_msl'
                     and o.value is not null and o.ts <= p.issued_at
                     and o.ts >= p.issued_at - make_interval(secs =>
                           (coalesce((c.cfg ->> 'max_age_h')::double precision, 3) * 3600)::integer)
                   order by o.ts desc limit 1)
                else (
                  select r.storage_mcm::double precision from public.dam_readings r
                   where r.dam_code = p_dam and r.storage_mcm is not null
                     and r.observed_at <= p.issued_at
                     and r.observed_at >= p.issued_at - make_interval(secs => (coalesce(
                           (c.cfg -> 'reservoir' ->> 'max_age_h')::double precision, 48)
                           * 3600)::integer)
                   order by r.observed_at desc limit 1) end as was_at,
                case when p_dam is null
                     then coalesce((c.cfg -> 'lowered' ->> 'river_m')::double precision, 0.10)
                     else coalesce((c.cfg -> 'lowered' ->> 'reservoir_pct')::double precision, 1)
                          / 100 * (select d.storage_max_mcm::double precision from public.dams d
                                    where d.code = p_dam) end as margin) m
       where p.was_auto and p.level <> 'return'
         and public.alert_rank(p.level) < public.alert_rank(p.was)
         -- No reading then: it warns again. Rounded, so that a rise of exactly the margin counts.
         and coalesce(round((p_value - m.was_at)::numeric, 4) >= round(m.margin::numeric, 4), true))
    -- The alarm's own all-clear, unless a person has had a say since that still counts against
    -- this reading: their all-clear put straight over it for the whole of the area, or an
    -- alert of theirs at this level or worse that they cancelled. Only the person's own alerts
    -- after it are followed: at the next automatic alert the alarm has spoken again.
    or exists (
      select 1 from chain c
       where c.auto_return
         and not exists (
           with recursive later as (
             select a.id, a.superseded_by, a.level, a.cancelled_at
               from public.alerts a
              where a.id = c.superseded_by
                and not exists (select 1 from public.auto_alarm_events y where y.alert_id = a.id)
             union
             select a.id, a.superseded_by, a.level, a.cancelled_at from public.alerts a
               join later l on a.id = l.superseded_by
              where not exists (select 1 from public.auto_alarm_events y where y.alert_id = a.id)
           )
           select 1 from later l
            where (l.id = c.superseded_by and l.level = 'return'
                   and not exists (
                         select 1
                           from unnest(case when p_dam is null then public.gauge_area(p_station)
                                  else array(select t.tambon_code from public.dam_tambons t
                                               join public.dams d on d.code = t.dam_code
                                                and d.geometry_source = t.source
                                              where t.dam_code = p_dam) end) g(code)
                          where not exists (select 1 from public.alert_tambons t
                                             where t.alert_id = l.id and t.tambon = g.code)))
               or (l.cancelled_at is not null
                   and public.alert_rank(l.level) >= public.alert_rank(p_level))));
$$;
revoke all on function public.auto_alarm_quiet_ended(uuid, uuid, text, public.alert_level, double precision)
  from public, anon, authenticated;

-- One clause is added to each loop's quiet test, the gauges' and the reservoirs'. The rest of auto_alarm_check() is left as
-- installed, and the patch stops if the text it looks for is not there exactly once.
do $$
declare
  def text := replace(pg_get_functiondef('public.auto_alarm_check()'::regprocedure), E'\r', '');
  anchor constant text := 'and public.auto_alarm_folded_into_cancelled(x.alert_id))';
  added constant text := anchor || E'\n         -- Said safe, or lowered by a person and risen since: a new rise is new news.\n'
    || '         and not public.auto_alarm_quiet_ended(x.alert_id, g.station_id, null, r.level, r.value)';
  dam_anchor constant text := 'where x.dam_code = g.dam_code and x.level <> ''return''';
  dam_added constant text := dam_anchor || E'\n         and not public.auto_alarm_quiet_ended('
    || 'x.alert_id, null, g.dam_code, r.level, r.value)';
  found integer;
begin
  if (select md5(replace(p.prosrc, E'\r', '')) from pg_proc p
       where p.oid = 'public.auto_alarm_check()'::regprocedure)
     <> '197614431e074593fd127e9cb532c115' then
    raise exception 'auto_alarm_check() is not the one this migration was written from';
  end if;
  found := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if found <> 1 then
    raise exception 'auto_alarm_check(): expected the gauge quiet test once, found %', found;
  end if;
  def := replace(def, anchor, added);
  found := (length(def) - length(replace(def, dam_anchor, ''))) / length(dam_anchor);
  if found <> 1 then
    raise exception 'auto_alarm_check(): expected the reservoir quiet test once, found %', found;
  end if;
  execute replace(def, dam_anchor, dam_added);
end $$;

-- "Safe to return" never stands beside a new warning for the same place: an automatic alert also
-- replaces the alarm's own all-clear when that all-clear's whole area is inside the new one. An
-- all-clear that reaches further stays, for the people the new alert does not cover.
do $$
declare
  def text := replace(pg_get_functiondef('public.auto_alarm_publish(uuid)'::regprocedure), E'\r', '');
  anchor constant text := 'where id = any (v_covered) and superseded_by is null and cancelled_at is null;';
  added constant text := anchor || $add$
    update public.alerts a set superseded_by = v_alert
     where a.id <> v_alert and a.level = 'return' and a.is_drill = drill
       and a.superseded_by is null and a.cancelled_at is null
       and exists (select 1 from public.auto_alarm_events x
                    where x.alert_id = a.id and x.level = 'return')
       and not exists (select 1 from public.alert_tambons t
                        where t.alert_id = a.id and not (t.tambon = any (codes)));$add$;
  found integer;
begin
  if (select md5(replace(p.prosrc, E'\r', '')) from pg_proc p
       where p.oid = 'public.auto_alarm_publish(uuid)'::regprocedure)
     <> '7f12a883adb2276ed7469090fb998cbb' then
    raise exception 'auto_alarm_publish() is not the one this migration was written from';
  end if;
  found := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if found <> 1 then
    raise exception 'auto_alarm_publish(): expected the replacing step once, found %', found;
  end if;
  execute replace(def, anchor, added);
end $$;
