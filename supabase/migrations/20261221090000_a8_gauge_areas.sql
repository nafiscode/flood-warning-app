-- Per-gauge warning areas (design 2026-12-20): the places one gauge's water can reach, as a
-- list an admin has reviewed. Until a gauge's list is reviewed its area is the whole zone.
-- This migration holds the lists, the review mark and gauge_area() only; the alarm itself is
-- not touched here.

create table public.gauge_tambons (
  station_id uuid not null references public.stations (id) on delete cascade,
  tambon_code text not null references public.tambons (code),
  reason text not null check (reason in ('path', 'floodplain', 'backwater', 'manual')),
  primary key (station_id, tambon_code)
);
alter table public.gauge_tambons enable row level security;
revoke all on public.gauge_tambons from anon, authenticated;
grant select, insert, update, delete on public.gauge_tambons to authenticated;
create policy "gauge_tambons: admins read" on public.gauge_tambons for select to authenticated
  using (public.is_admin());
create policy "gauge_tambons: admins insert" on public.gauge_tambons for insert to authenticated
  with check (public.is_admin());
create policy "gauge_tambons: admins update" on public.gauge_tambons for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "gauge_tambons: admins delete" on public.gauge_tambons for delete to authenticated
  using (public.is_admin());

-- The review mark. Written only by admin_review_gauge_area() and by the triggers below.
create table public.gauge_area_reviews (
  station_id uuid primary key references public.stations (id) on delete cascade,
  reviewed_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles (user_id) on delete set null
);
alter table public.gauge_area_reviews enable row level security;
revoke all on public.gauge_area_reviews from anon, authenticated;
grant select on public.gauge_area_reviews to authenticated;
create policy "gauge_area_reviews: admins read" on public.gauge_area_reviews for select to authenticated
  using (public.is_admin());

-------------------------------------------------------------------------------
-- The review is lost when the list changes, or the station moves or changes zone.
-- Definer functions, so they work whoever writes (an admin, or the seed as postgres).
-------------------------------------------------------------------------------
create function public.gauge_tambons_drop_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('DELETE', 'UPDATE') then
    delete from public.gauge_area_reviews where station_id = old.station_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    delete from public.gauge_area_reviews where station_id = new.station_id;
  end if;
  return null;
end $$;
revoke all on function public.gauge_tambons_drop_review() from public, anon, authenticated;
-- A change of reason alone is not a change of list: it does not fire.
create trigger gauge_tambons_drop_review
  after insert or delete or update of tambon_code, station_id on public.gauge_tambons
  for each row execute function public.gauge_tambons_drop_review();

create function public.stations_drop_area_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Compared as bytes: no geometry operator resolves under an empty search_path.
  if extensions.st_asewkb(new.point) is distinct from extensions.st_asewkb(old.point) or new.zone_id is distinct from old.zone_id then
    delete from public.gauge_area_reviews where station_id = new.id;
  end if;
  return null;
end $$;
revoke all on function public.stations_drop_area_review() from public, anon, authenticated;
create trigger stations_drop_area_review
  after update of point, zone_id on public.stations
  for each row execute function public.stations_drop_area_review();

-------------------------------------------------------------------------------
-- Reviewed means a review row exists AND the gauge has at least one tambon row: a reviewed
-- gauge with an empty list is the whole zone, never an empty area.
-------------------------------------------------------------------------------
create function public.gauge_area_is_reviewed(p_station uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gauge_area_reviews r where r.station_id = p_station)
     and exists (select 1 from public.gauge_tambons t where t.station_id = p_station);
$$;
revoke all on function public.gauge_area_is_reviewed(uuid) from public, anon, authenticated;

create function public.gauge_area(p_station uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select case
    when public.gauge_area_is_reviewed(p_station) then
      coalesce((select array_agg(t.tambon_code order by t.tambon_code)
                  from public.gauge_tambons t where t.station_id = p_station), '{}'::text[])
    else
      coalesce((select array_agg(zt.tambon_code order by zt.tambon_code)
                  from public.stations s
                  join public.warning_zone_tambons zt on zt.zone_id = s.zone_id
                 where s.id = p_station), '{}'::text[])
  end;
$$;
revoke all on function public.gauge_area(uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- Admin console: one row per gauge with a zone, and the review switch.
-------------------------------------------------------------------------------
create function public.admin_gauge_areas()
returns table (station_id uuid, code text, armed boolean, reviewed_at timestamptz,
               zone_wide boolean, tambons jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.admin_only();
  return query
    select s.id, s.code, coalesce(a.enabled, false), r.reviewed_at,
           not public.gauge_area_is_reviewed(s.id),
           coalesce((select jsonb_agg(jsonb_build_object(
                       'code', t.code, 'name_th', t.name_th, 'name_en', t.name_en, 'reason', gt.reason)
                     order by t.code)
                       from public.gauge_tambons gt
                       join public.tambons t on t.code = gt.tambon_code
                      where gt.station_id = s.id), '[]'::jsonb)
      from public.stations s
      left join public.auto_alarm_gauges a on a.station_id = s.id
      left join public.gauge_area_reviews r on r.station_id = s.id
     where s.zone_id is not null
     order by s.code;
end $$;
revoke all on function public.admin_gauge_areas() from public, anon;
grant execute on function public.admin_gauge_areas() to authenticated;

create function public.admin_review_gauge_area(p_station uuid, p_reviewed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_only();
  if p_reviewed then
    if not exists (select 1 from public.gauge_tambons t where t.station_id = p_station) then
      raise exception 'This gauge has no tambons listed to review' using errcode = 'check_violation';
    end if;
    insert into public.gauge_area_reviews (station_id, reviewed_at, reviewed_by)
      values (p_station, now(), auth.uid())
      on conflict (station_id) do update
        set reviewed_at = excluded.reviewed_at, reviewed_by = excluded.reviewed_by;
  else
    delete from public.gauge_area_reviews where station_id = p_station;
  end if;
  insert into public.audit_log (actor, action, entity, entity_id, details)
    values (auth.uid(), case when p_reviewed then 'gauge_area_reviewed' else 'gauge_area_review_removed' end,
            'stations', p_station::text, '{}'::jsonb);
end $$;
revoke all on function public.admin_review_gauge_area(uuid, boolean) from public, anon;
grant execute on function public.admin_review_gauge_area(uuid, boolean) to authenticated;
