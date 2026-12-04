-- "The water is going down": the zone under an alert says so, by itself (the owner, 5 Dec 2026).
--
-- The owner asked that a zone whose alert fired be marked automatically once its river starts to
-- fall - "it should automatically mark the zone which fired the alert as water level has
-- decreased" - and chose that it show on the public map, on the alert card and to admins.
--
-- ## What this is not
--
-- It is **not** an all-clear, and nothing here can publish, cancel, supersede or downgrade an
-- alert. The alert keeps its level, its badge and its words until the automatic all-clear's much
-- harder test passes (clearly below the line that fired it, for several fresh readings, after six
-- hours, and now with the rain asked too - 20261205060000) or until an admin acts. Safety rule 3
-- is explicit that a level is never hidden or downgraded; this is one more line of context beside
-- it, like the grey "not updated since" marker, and it carries no colour of its own.
--
-- That matters most in the gap this fills. Between the peak and the all-clear there is often half
-- a day in which the river is plainly falling and the app said nothing about it, so the only
-- honest reading of the screen was "still as bad as it was". Now it says what the gauge says,
-- with the number and the time, and says in the same breath that the alert still stands.
--
-- ## How "falling" is decided
--
-- Per zone with an alert in force, from the gauge that **fired** it where there is one (the
-- station on the automatic event behind the alert), else the zone's key gauge:
--
--   * the newest reading must be fresh, inside `auto_alarm.max_age_h`, or nothing is said: a
--     gauge that has stopped reporting is not falling, it is silent (SKN002 today);
--   * it must be at least `falling.min_drop_m` below the highest reading of the last
--     `falling.window_h` hours;
--   * and it must be no higher than the reading before it. Without that last test a river that
--     peaked, fell and is rising again would be called falling the whole way back up, because it
--     is still under the old peak.
--
-- Two readings fifteen minutes apart is a thin basis for a word as consequential as "falling", so
-- the wording on every screen is the measurement itself - fallen so many metres since such a time
-- at this station - not a judgement about what the river will do next (safety rule 8).
--
-- ## A shared tambon makes the neighbour eligible too
--
-- "An alert is in force in this zone" means an in-force alert names one of the zone's tambons -
-- the same rule lib/zone-layer.ts already draws the map's zone line by. Five tambons belong to two
-- basins at once (4 Dec 2026), so a Bang Nara warning can make the Sai Buri zone eligible as well.
-- That is right rather than awkward: those tambons' land drains to both rivers. Each zone is then
-- measured on ITS OWN gauge, so the marker never borrows another river's fall.

-------------------------------------------------------------------------------
-- 1. The settings.
-------------------------------------------------------------------------------
update public.system_settings
   set value = value || jsonb_build_object('falling', jsonb_build_object(
         'window_h', 6, 'min_drop_m', 0.1)),
       note = note || ' `falling`: how far below the last hours'' peak a gauge must be before a '
                   || 'zone under an alert is marked as falling. It is a marker, never a level.'
 where key = 'auto_alarm';

-------------------------------------------------------------------------------
-- 2. Which zones are falling, and by how much.
--
--    Public on purpose: every figure in it is already on the public map (a gauge's reading and
--    the time it was read). It carries no identity, no report and no SOS (safety rule 6).
-------------------------------------------------------------------------------
create function public.zone_water_falling()
returns table (zone_id uuid, basin text, gauge text, value double precision,
               peak_m double precision, drop_m double precision,
               observed_at timestamptz, since timestamptz, tambons text[])
language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  age double precision := coalesce((cfg ->> 'max_age_h')::double precision, 3);
  win integer := greatest(coalesce((cfg -> 'falling' ->> 'window_h')::integer, 6), 1);
  drop_m double precision := coalesce((cfg -> 'falling' ->> 'min_drop_m')::double precision, 0.1);
  z record;
  st record;
  last2 record;
  top record;
begin
  for z in
    -- Every zone with an alert in force that asks something of people. The all-clear and Normal
    -- are left out: there is nothing left to mark as improving.
    select distinct zt.zone_id as id, w.basin
      from public.alerts a
      join public.alert_tambons t on t.alert_id = a.id
      join public.warning_zone_tambons zt on zt.tambon_code = t.tambon
      join public.warning_zones w on w.id = zt.zone_id
     where a.cancelled_at is null and a.superseded_by is null
       and public.alert_rank(a.level) >= public.alert_rank('watch')
  loop
    -- The gauge that fired it, if the automatic path did; else the zone's key gauge.
    select s.id, s.code into st
      from public.auto_alarm_events e
      join public.stations s on s.id = e.station_id
      join public.alerts a on a.id = e.alert_id
     where e.zone_id = z.id and e.level in ('warning', 'evacuate')
       and a.cancelled_at is null and a.superseded_by is null
     order by e.created_at desc
     limit 1;
    if st.id is null then
      select s.id, s.code into st from public.stations s
       where s.zone_id = z.id and public.gauge_role(s.id) = 'key'
       limit 1;
    end if;
    continue when st.id is null;

    -- The last two readings, the newest of them fresh.
    select count(*) as k,
           (array_agg(o.value order by o.ts desc))[1] as newest,
           (array_agg(o.value order by o.ts desc))[2] as before,
           (array_agg(o.ts order by o.ts desc))[1] as at
      into last2
      from (select ob.value, ob.ts from public.observations ob
             where ob.station_id = st.id and ob.variable = 'water_level_msl'
               and ob.value is not null
               and ob.ts >= now() - make_interval(secs => (age * 3600)::integer)
             order by ob.ts desc limit 2) o;
    continue when last2.k < 2;
    -- Still going down, or flat: a river on its way back up is not falling.
    continue when last2.newest > last2.before;

    -- The peak of the window it is being measured against.
    select max(ob.value) as high,
           (array_agg(ob.ts order by ob.value desc, ob.ts asc))[1] as at
      into top
      from public.observations ob
     where ob.station_id = st.id and ob.variable = 'water_level_msl'
       and ob.value is not null
       and ob.ts >= now() - make_interval(hours => win);
    continue when top.high is null;
    continue when last2.newest > top.high - drop_m;

    -- The zone's own tambons travel with it, so a screen holding an alert can tell whether this
    -- is the river behind it without a second request. The same list warning_zone_map() already
    -- publishes to the map.
    return query select z.id, z.basin, st.code, last2.newest, top.high,
                        round((top.high - last2.newest)::numeric, 2)::double precision,
                        last2.at, top.at,
                        (select array_agg(t.tambon_code order by t.tambon_code)
                           from public.warning_zone_tambons t where t.zone_id = z.id);
  end loop;
end $$;
revoke all on function public.zone_water_falling() from public;
grant execute on function public.zone_water_falling() to anon, authenticated;
comment on function public.zone_water_falling() is
  'Zones under an alert whose river is measurably falling: the gauge that fired the alert (else '
  'the key gauge), its newest fresh reading, the peak of the last falling.window_h hours and the '
  'drop between them. A marker for the map, the alert card and the admins - never a level, never '
  'an all-clear (safety rule 3).';
