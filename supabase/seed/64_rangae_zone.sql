-- A warning zone for อำเภอระแงะ, so X.73 บ้านตันหยงมัส can speak (the owner, 4 Dec 2026).
--
-- On 4 Dec X.73 passed its Watch line and nothing happened, correctly: the automatic alarm acts
-- only at Warning, the gauge was not armed, and `auto_alarm_check()` skips a station with no
-- warning zone - so even armed it would have stayed silent. X.73 stands in tambon ตันหยงมัส, and
-- none of the three existing zones (pattani_river, kolok, u_taphao) covers Ra-ngae.
--
-- The owner chose the smallest set that is certainly right: the seven tambons of ระแงะ, the
-- district the gauge stands in, 403 km². It can be widened later without undoing anything. What
-- it does NOT do is warn downstream - รือเสาะ and on into Pattani - where no gauge stands at all;
-- that is the wider Sai Buri zone, still to be decided.
--
-- X.73 is made the zone's KEY gauge, because `auto_alarm_reading()` grades a key gauge against
-- the zone's own `key_level_m` and can publish **Evacuate**, while every other gauge is graded
-- against its own Warning only. Without that, a river above 14.90 would have kept a Warning and
-- never reached Evacuate.
--
-- Safe to run twice. `signals_fetch()` loops over `warning_zones`, not over the feed config, but
-- it carries `continue when v_cfg is null`, so a zone the rain feed knows nothing about is
-- skipped rather than breaking the feed for the other three.

-- 1. The zone, its outline taken from its own tambons rather than written out as coordinates,
--    and then thinned to about a 56 m tolerance. The raw union of seven tambons came to 657
--    points and 13 KB - heavier than the 76-tambon Pattani zone at 485 - because the other three
--    outlines were simplified when the pipeline delineated them. The public map draws every zone
--    as a line on a phone over slow 3G, so this one is thinned to match: 186 points, 4 KB, the
--    same 403 km². Thinning changes only what is DRAWN. Who an alert reaches is
--    `warning_zone_tambons` below, never this outline, and the only two functions that read the
--    geometry at all (`warning_zone_map`, `admin_signals`) both only draw it.
insert into public.warning_zones (id, name, basin, hazard_type, geom)
select '96050000-1111-4000-8000-000000000001'::uuid,
       '{"th": "อำเภอระแงะ", "ms": "Daerah Rangae", "en": "Ra-ngae district"}'::jsonb,
       'rangae',
       'flood'::public.hazard_type,
       extensions.st_multi(extensions.st_simplifypreservetopology(
         extensions.st_union(t.geom), 0.0005))
  from public.tambons t
 where left(t.code, 4) = '9605'
on conflict (id) do nothing;

-- 2. Its seven tambons: who an alert from this zone reaches.
insert into public.warning_zone_tambons (zone_id, tambon_code)
select '96050000-1111-4000-8000-000000000001'::uuid, t.code
  from public.tambons t
 where left(t.code, 4) = '9605'
on conflict do nothing;

-- 3. The gauges standing inside it. Only a gauge that has no zone is taken, so this can never
--    move a gauge out of a zone somebody else put it in.
update public.stations
   set zone_id = '96050000-1111-4000-8000-000000000001'::uuid
 where code in ('X.73', 'X.73A')
   and zone_id is null;

-- 4. X.73 (ThaiWater 2582) is the key gauge; X.73A keeps no role, so it is graded on its own
--    Warning if it is ever armed. Written only if the zone has no entry yet, so an admin's later
--    change is never overwritten.
update public.system_settings
   set value = jsonb_set(value, '{zones,rangae}', '{"gauges": {"key": 2582}}'::jsonb, true)
 where key = 'signal_feed'
   and value -> 'zones' -> 'rangae' is null;

-- 5. Copy X.73's levels into the zone's threshold boxes, which is what the key-gauge path reads.
--    Provisional, and `gauge_levels_to_zone` keeps any threshold an admin set themselves.
select public.gauge_levels_to_zone(s.id, null)
  from public.stations s
 where s.code = 'X.73';
