-- A flood report an admin has accepted shows on the public map as a mark of its own (the owner,
-- 4 Dec 2026), and the reporter's own card can take them to the spot.
--
-- Until now a report reached the map only inside a hexagon, and a hexagon needed two different
-- people (decision 22 Oct 2026: in the countryside one person's hexagon nearly points at one
-- house). That rule stays for reports nobody has checked. A report an admin has APPROVED has been
-- looked at by a person, so it is moderated data in the sense of safety rule 6: it is drawn at the
-- CENTRE of its hexagon (600 m sides, the same fixed UTM 47N grid as report_hex_bins), never at
-- the point the reporter sent, and carries no reporter, no text and no photo.
--
-- It is still never an alert: no level, no alert colour. The app says it is a resident's report
-- that an admin has checked, not an announcement from Jaga (safety rule 2).

-------------------------------------------------------------------------------
-- The centre of the hexagon a point falls in. Internal: it works from a report's own point.
-------------------------------------------------------------------------------
create function public.report_hex_centre(p extensions.geometry)
returns extensions.geometry
language sql stable set search_path = '' as $$
  select extensions.st_transform(extensions.st_centroid(h.geom), 4326)
  from extensions.st_hexagongrid(
         600, extensions.st_expand(extensions.st_transform(p, 32647), 1)) h
  where extensions.st_intersects(h.geom, extensions.st_transform(p, 32647))
  order by extensions.st_distance(
             extensions.st_centroid(h.geom), extensions.st_transform(p, 32647))
  limit 1
$$;
revoke execute on function public.report_hex_centre(extensions.geometry)
  from public, anon, authenticated;

-------------------------------------------------------------------------------
-- For everyone: the standing reports an admin has approved, one mark per hexagon.
-- The time is cut to the hour, as on the hexagons.
-------------------------------------------------------------------------------
create function public.approved_report_marks()
returns table (
  lat double precision, lon double precision, tambon text,
  reports integer, deepest public.depth_ref, latest timestamptz
)
language sql stable security definer set search_path = '' as $$
  with r as (
    select s.tambon, s.depth_ref, s.created_at,
           extensions.st_y(public.report_hex_centre(s.point)) as lat,
           extensions.st_x(public.report_hex_centre(s.point)) as lon
    from public.standing_flood_reports() s
    join public.reports x on x.id = s.id
    where x.moderation_status = 'approved'
  )
  select r.lat, r.lon,
         (array_agg(r.tambon order by r.created_at desc))[1],
         count(*)::integer, max(r.depth_ref), date_trunc('hour', max(r.created_at))
  from r
  where r.lat is not null and r.lon is not null
  group by r.lat, r.lon
  order by max(r.created_at) desc
  limit 500
$$;
revoke execute on function public.approved_report_marks() from public;
grant execute on function public.approved_report_marks() to anon, authenticated;

-------------------------------------------------------------------------------
-- The reporter's own reports: now with what an admin has decided, and the hexagon's centre to
-- fly the map to. The reporter's own point is not handed back: the spot the map opens on is the
-- same one everybody sees.
-------------------------------------------------------------------------------
drop function public.my_flood_reports();
create function public.my_flood_reports()
returns table (
  id uuid, tambon text, name_th text, name_en text, depth_ref public.depth_ref,
  created_at timestamptz, state text,
  moderation text, mark_lat double precision, mark_lon double precision
)
language sql stable security definer set search_path = '' as $$
  select r.id, r.tambon, t.name_th, t.name_en, r.depth_ref, r.created_at,
         case
           when r.moderation_status = 'hidden' then 'hidden'
           when r.ended_at is not null then 'ended'
           when exists (select 1 from public.standing_flood_reports() s where s.id = r.id)
             then 'standing'
           when r.created_at <= now() - make_interval(
                  hours => public.setting_int('flood_reports', 'stand_hours', 72)) then 'expired'
           else 'cleared'
         end,
         r.moderation_status::text,
         extensions.st_y(c.g), extensions.st_x(c.g)
  from public.reports r
  left join public.tambons t on t.code = r.tambon
  cross join lateral (select public.report_hex_centre(r.point) as g) c
  where r.reporter_id = (select auth.uid())
    and r.hazard_type = 'flood'
    and r.depth_ref is distinct from 'dry'
    and r.created_at > now() - interval '7 days'
  order by r.created_at desc
  limit 20
$$;
revoke execute on function public.my_flood_reports() from public, anon;
grant execute on function public.my_flood_reports() to authenticated;
