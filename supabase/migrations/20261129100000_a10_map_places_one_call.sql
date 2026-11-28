-- The public map's safe places in ONE call, with each tambon's alert level looked up once.
--
-- Why (29 Nov 2026): the map route read the places 1,000 rows at a time, three requests per
-- visit, and asked for two computed fields on every row. Each one looked the tambon's level up
-- again for every place (2,566 times a page set, for 372 tambons) and checked place_checks for
-- every place, though no resident check exists yet. Measured on jaga-dev: about 1 s a page, 1.5 MB
-- of temporary files a call (the instance's work_mem is 2 MB), 10.8 GB of temp files in total.
--
-- Same answer as before, row for row: check_due_at is checked_at + place_check_window(level),
-- residents_said is still the function's own answer (called only for a place that has at least
-- one resident check, where it could say something; for any other place it returns null).
-- SECURITY INVOKER, like the computed fields it replaces, so row-level security is unchanged:
-- the caller sees the places policy lets them see, and the resident checks policy lets them see.
-- Returned as one jsonb array, not rows, because the API caps a set at 1,000 rows.
--
-- Shape of the query matters here (measured): the level lookup is MATERIALIZED, or the planner
-- re-runs it for every place; and the sort is over narrow columns, not over the finished JSON,
-- which would spill to disk at the instance's 2 MB work_mem.

create or replace function public.map_places()
returns jsonb
language sql stable set search_path = '' as $$
  with lv as materialized (
    select t.tambon, public.place_check_window(public.tambon_level(t.tambon)) as win
      from (select distinct p.tambon from public.safe_places p where p.tambon is not null) t
  ),
  s as (
    select sp.id, sp.name, sp.type, sp.status, sp.verification_status, sp.point,
           sp.freeboard_m, sp.flooded_2024, sp.flooded_2025, sp.capacity, sp.needs,
           sp.updated_at, sp.checked_at, sp.checked_source,
           -- A place with no tambon is at 'normal', as tambon_level(null) says.
           sp.checked_at + coalesce(lv.win, public.place_check_window('normal')) as check_due_at
      from public.safe_places sp
      left join lv on lv.tambon = sp.tambon
     where sp.status <> 'closed'
       and sp.suitable_for @> array['flood']::public.hazard_type[]
     order by sp.id
  )
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', s.id,
             'name', s.name,
             'type', s.type,
             'status', s.status,
             'verification_status', s.verification_status,
             'lon', extensions.st_x(s.point),
             'lat', extensions.st_y(s.point),
             'freeboard_m', s.freeboard_m,
             'flooded_2024', s.flooded_2024,
             'flooded_2025', s.flooded_2025,
             'capacity', s.capacity,
             'needs', s.needs,
             'updated_at', s.updated_at,
             'checked_at', s.checked_at,
             'checked_source', s.checked_source,
             'check_due_at', s.check_due_at,
             'residents_said',
               case when exists (select 1 from public.place_checks c
                                  where c.place_id = s.id and c.source = 'resident')
                    then (select public.residents_said(p2) from public.safe_places p2
                           where p2.id = s.id) end
           )), '[]'::jsonb)
    from s
$$;
grant execute on function public.map_places() to anon, authenticated;
