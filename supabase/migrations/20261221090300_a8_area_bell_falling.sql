-- Per-gauge warning areas (the owner, 24 Dec 2026), part 3: the admins' "rising gauge" bell and the
-- public "water falling" marker follow each gauge's own area, not its whole zone.
-- docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md, "Bell and map".
--
-- zone_water_falling() now gives one row per (zone, gauge), so a zone may have several. It gives
-- none for a zone where another of those rivers is not falling, nor for ground another river's
-- own alert covers while that river is not falling: the screens show the deepest row, which must
-- not stand in for a river that is still up.

-- Stop if either function is not the one these definitions were written from.
do $$
declare
  want record;
begin
  for want in
    select * from (values
      ('gauge_at_watch', '77df611cc2c001ec946b02dbfdac708d'),
      ('zone_water_falling', '3defbdee2990b7d915b07f2f37940ce6')
    ) as v (name, md5)
  loop
    if not exists (
      select 1 from pg_proc p
       where p.oid = to_regprocedure('public.' || want.name || '()')
         and md5(replace(p.prosrc, E'\r', '')) = want.md5
    ) then
      raise exception 'public.%() differs from the body this migration was written from', want.name;
    end if;
  end loop;
end $$;

CREATE OR REPLACE FUNCTION public.gauge_at_watch()
 RETURNS TABLE(station_id uuid, code text, basin text, value double precision, watch_m double precision, warning_m double precision, observed_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with cfg as (
    select coalesce((s.value ->> 'watch_window_h')::double precision, 6) as age
      from public.system_settings s where s.key = 'auto_alarm'
  ),
  last2 as (
    select s.id,
           (array_agg(o.value order by o.ts desc))[1] as newest,
           (array_agg(o.value order by o.ts desc))[2] as before,
           (array_agg(o.ts order by o.ts desc))[1] as at,
           count(*) as k
      from public.stations s
      cross join cfg
      join lateral (
        select ob.value, ob.ts from public.observations ob
         where ob.station_id = s.id and ob.variable = 'water_level_msl' and ob.value is not null
           and ob.ts >= now() - make_interval(secs => (cfg.age * 3600)::integer)
         order by ob.ts desc limit 2) o on true
     group by s.id
  )
  select s.id, s.code, z.basin, l2.newest, gl.watch_m, gl.warning_m, l2.at
    from public.stations s
    join public.warning_zones z on z.id = s.zone_id
    join public.gauge_levels gl on gl.station_id = s.id
    join last2 l2 on l2.id = s.id
   where l2.k = 2
     and gl.watch_m is not null
     and l2.newest >= gl.watch_m
     and l2.before >= gl.watch_m
     -- Below Warning: above it the alarm and its own bell line have the floor.
     and (gl.warning_m is null or l2.newest < gl.warning_m)
     -- The reading is the river, not the sea or a turbine (same test as the arm-all sweep).
     and exists (select 1 from public.season_baseflow b where b.station_id = s.id)
     and cardinality(public.gauge_area(s.id)) > 0
     -- Some place the gauge's water reaches is still under nothing of Watch or worse, by any
     -- hand (a drill warns nobody). An alert elsewhere in its zone silences nothing.
     and not public.auto_alarm_covered(public.gauge_area(s.id), 'watch', '-infinity', false)
   order by (l2.newest - gl.watch_m) desc, s.code
$function$;

comment on function public.gauge_at_watch() is
  'River gauges standing above their own Watch level on their last two fresh readings, below Warning, with part of their area under no Watch or worse. Advisory, for the admins'' bell only: it can never publish or suggest an alert (safety rule 2).';

CREATE OR REPLACE FUNCTION public.zone_water_falling()
 RETURNS TABLE(zone_id uuid, basin text, gauge text, value double precision, peak_m double precision, drop_m double precision, observed_at timestamp with time zone, since timestamp with time zone, tambons text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  age double precision := coalesce((cfg ->> 'max_age_h')::double precision, 3);
  win integer := greatest(coalesce((cfg -> 'falling' ->> 'window_h')::integer, 6), 1);
  min_drop double precision := coalesce((cfg -> 'falling' ->> 'min_drop_m')::double precision, 0.1);
begin
  return query
  -- Alerts in force that ask something of people. The all-clear and Normal are left out: there is
  -- nothing left to mark as improving.
  with recursive live as (
    select a.id from public.alerts a
     where a.cancelled_at is null and a.superseded_by is null
       and public.alert_rank(a.level) > 0
  ),
  -- The gauges that raised an alert the alarm published itself.
  fired as (
    select e.zone_id, e.station_id, e.alert_id
      from public.auto_alarm_events e
      join live a on a.id = e.alert_id
     where e.station_id is not null and e.zone_id is not null
  ),
  -- A zone with any other alert in force is also judged at its key gauge.
  keyed as (
    select z.zone_id, k.id as station_id
      from (select distinct zt.zone_id
              from live a
              join public.alert_tambons t on t.alert_id = a.id
              join public.warning_zone_tambons zt on zt.tambon_code = t.tambon
             where not exists (select 1 from fired f where f.alert_id = a.id)) z
     cross join lateral (
       select s.id from public.stations s
        where s.zone_id = z.zone_id and public.gauge_role(s.id) = 'key'
        limit 1) k
  ),
  -- What a live alert replaced, down the chain, stopping at an all-clear (as the all-clear's own
  -- test does). Those rivers may still be up.
  older as (
    select a.id from public.alerts a
      join live l on a.superseded_by = l.id
     where public.alert_rank(a.level) > 0
    union
    select a.id from older o
      join public.alerts a on a.superseded_by = o.id
     where public.alert_rank(a.level) > 0
  ),
  cand as (
    select c.zone_id, c.station_id, bool_or(c.own) as own, bool_or(c.raised) as raised,
           bool_or(c.keyed) as keyed
      from (select f.zone_id, f.station_id, true as own, true as raised, false as keyed
              from fired f
             union all
            select k.zone_id, k.station_id, true, false, true from keyed k
             union all
            -- The gauges of replaced alerts: they can veto, and get no row from this.
            select e.zone_id, e.station_id, false, true, false
              from public.auto_alarm_events e
              join older o on o.id = e.alert_id
             where e.station_id is not null and e.zone_id is not null) c
     group by c.zone_id, c.station_id
  ),
  judged as (
    select c.own, c.raised, c.keyed,
           c.zone_id, w.basin, s.code, l.newest, p.high, l.at, p.at as since,
           public.gauge_area(s.id) as area,
           -- Two fresh readings, not on the way up, and clearly below the window's peak. Anything
           -- else, a silent gauge included, is not falling.
           coalesce(l.k = 2 and l.newest <= l.before and l.newest <= p.high - min_drop, false)
             as down
      from cand c
      join public.stations s on s.id = c.station_id
      join public.warning_zones w on w.id = c.zone_id
     cross join lateral (
       select count(*) as k,
              (array_agg(o.value order by o.ts desc))[1] as newest,
              (array_agg(o.value order by o.ts desc))[2] as before,
              (array_agg(o.ts order by o.ts desc))[1] as at
         from (select ob.value, ob.ts from public.observations ob
                where ob.station_id = s.id and ob.variable = 'water_level_msl'
                  and ob.value is not null
                  and ob.ts >= now() - make_interval(secs => (age * 3600)::integer)
                order by ob.ts desc limit 2) o) l
     cross join lateral (
       select max(ob.value) as high,
              (array_agg(ob.ts order by ob.value desc, ob.ts asc))[1] as at
         from public.observations ob
        where ob.station_id = s.id and ob.variable = 'water_level_msl'
          and ob.value is not null
          and ob.ts >= now() - make_interval(hours => win)) p
  )
  -- The gauge's own area travels with the row, so a screen holding an alert can tell whether this
  -- is the river behind it without a second request.
  select j.zone_id, j.basin, j.code, j.newest, j.high,
         round((j.high - j.newest)::numeric, 2)::double precision, j.at, j.since, j.area
    from judged j
   where j.own and j.down and cardinality(j.area) > 0
     -- A marker must never read as a reason to stand down: none while another of these rivers in
     -- the same zone is not falling, nor while one that raised an alert over any of the same
     -- ground is not. A neighbouring zone's key gauge counts too where an alert no gauge raised
     -- covers this ground and also some of that zone's alone; a shared tambon is not enough.
     and not exists (
       select 1 from judged o
        where not o.down
          and (o.zone_id = j.zone_id
               or (o.raised and o.area && j.area)
               or (o.keyed and exists (
                     select 1 from live a
                      where not exists (select 1 from fired f where f.alert_id = a.id)
                        and exists (select 1 from public.alert_tambons t
                                     where t.alert_id = a.id and t.tambon = any (j.area))
                        and exists (
                              select 1 from public.alert_tambons t
                                join public.warning_zone_tambons zt on zt.tambon_code = t.tambon
                               where t.alert_id = a.id and zt.zone_id = o.zone_id
                                 and not exists (
                                       select 1 from public.warning_zone_tambons x
                                        where x.tambon_code = t.tambon
                                          and x.zone_id <> o.zone_id))))))
   order by j.zone_id, j.code;
end $function$;

comment on function public.zone_water_falling() is
  'Rivers behind an alert in force that are measurably falling, one row per zone and gauge: the gauges of automatic alerts, and the key gauge where another alert is in force, each with its own area. No row while another such river of the zone, one whose own alert (in force or replaced) shares the ground, or one a person''s alert reaches from this ground into its own zone, is not falling. A marker for the map, the alert card and the admins - never a level, never an all-clear (safety rule 3).';
