-- Per-gauge warning areas (the owner, 24 Dec 2026): which tambons the automated alarm of one
-- gauge warns. docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md, amended by
-- 2026-12-24-strict-gauge-area-design.md: a gauge's own tambon plus the tambons its water passes
-- through downstream ('path'), and whatever a person adds ('manual').
--
-- A list is only a proposal until an admin marks it reviewed. Until then, and whenever a list is
-- empty, the gauge's area is its whole warning zone, as it was. This migration changes nothing
-- about what the alarm does: nothing reads gauge_area() yet.

create table public.gauge_tambons (
  station_id uuid not null references public.stations (id) on delete cascade,
  tambon_code text not null references public.tambons (code),
  reason text not null check (reason in ('path', 'manual')),
  primary key (station_id, tambon_code)
);
alter table public.gauge_tambons enable row level security;
create policy "gauge_tambons: admins read" on public.gauge_tambons for select to authenticated
  using (public.is_admin());
create policy "gauge_tambons: admins insert" on public.gauge_tambons for insert to authenticated
  with check (public.is_admin());
create policy "gauge_tambons: admins update" on public.gauge_tambons for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "gauge_tambons: admins delete" on public.gauge_tambons for delete to authenticated
  using (public.is_admin());
revoke all on public.gauge_tambons from anon;

-- One row means: a person has read this gauge's list as it stands now.
create table public.gauge_area_reviews (
  station_id uuid primary key references public.stations (id) on delete cascade,
  reviewed_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles (user_id) on delete set null
);
alter table public.gauge_area_reviews enable row level security;
create policy "gauge_area_reviews: admins read" on public.gauge_area_reviews for select to authenticated
  using (public.is_admin());
-- Written only by admin_review_gauge_area(), which audits it.
revoke all on public.gauge_area_reviews from anon;
revoke insert, update, delete on public.gauge_area_reviews from authenticated;

-------------------------------------------------------------------------------
-- The mark is lost when what was reviewed changes: the list, or the station's place or zone.
-- security definer, because whoever edits a list may not write gauge_area_reviews.
-------------------------------------------------------------------------------
create function public.gauge_tambons_drop_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    delete from public.gauge_area_reviews where station_id = old.station_id;
  end if;
  if tg_op <> 'DELETE' then
    delete from public.gauge_area_reviews where station_id = new.station_id;
  end if;
  return null;
end $$;
revoke all on function public.gauge_tambons_drop_review() from public, anon, authenticated;

-- A row skipped by "on conflict do nothing" fires nothing, so re-running a seed keeps the mark.
create trigger gauge_tambons_changed after insert or delete on public.gauge_tambons
  for each row execute function public.gauge_tambons_drop_review();
-- Only the reason changing leaves the same tambons, so it keeps the mark.
create trigger gauge_tambons_moved after update of station_id, tambon_code on public.gauge_tambons
  for each row
  when (old.station_id is distinct from new.station_id or old.tambon_code is distinct from new.tambon_code)
  execute function public.gauge_tambons_drop_review();

create function public.stations_drop_gauge_area_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.gauge_area_reviews where station_id = new.id;
  return null;
end $$;
revoke all on function public.stations_drop_gauge_area_review() from public, anon, authenticated;

create trigger stations_gauge_area_changed after update of point, zone_id on public.stations
  for each row
  when (old.point is distinct from new.point or old.zone_id is distinct from new.zone_id)
  execute function public.stations_drop_gauge_area_review();

-------------------------------------------------------------------------------
-- The area itself. For the alarm's security definer functions; no client calls these.
-------------------------------------------------------------------------------
-- A review counts only with at least one 'path' row: an area is never empty because of it, and
-- rows added by hand alone can never narrow the alarm.
create function public.gauge_area_is_reviewed(p_station uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gauge_area_reviews r where r.station_id = p_station)
     and exists (select 1 from public.gauge_tambons t
                  where t.station_id = p_station and t.reason = 'path');
$$;
revoke all on function public.gauge_area_is_reviewed(uuid) from public, anon, authenticated;

create function public.gauge_area(p_station uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select case
    when public.gauge_area_is_reviewed(p_station) then
      array(select t.tambon_code from public.gauge_tambons t
             where t.station_id = p_station order by 1)
    else
      array(select z.tambon_code from public.stations s
              join public.warning_zone_tambons z on z.zone_id = s.zone_id
             where s.id = p_station order by 1)
  end;
$$;
revoke all on function public.gauge_area(uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- The admin console.
-------------------------------------------------------------------------------
create function public.admin_gauge_areas()
returns table (
  station_id uuid,
  code text,
  armed boolean,
  reviewed_at timestamptz,
  zone_wide boolean,
  tambons jsonb
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_only();
  return query
    select s.id, s.code, coalesce(a.enabled, false), r.reviewed_at,
           not public.gauge_area_is_reviewed(s.id),
           coalesce((select jsonb_agg(jsonb_build_object(
                              'code', t.tambon_code, 'name_th', m.name_th, 'name_en', m.name_en,
                              'reason', t.reason) order by t.tambon_code)
                       from public.gauge_tambons t
                       join public.tambons m on m.code = t.tambon_code
                      where t.station_id = s.id), '[]'::jsonb)
      from public.stations s
      left join public.auto_alarm_gauges a on a.station_id = s.id
      left join public.gauge_area_reviews r on r.station_id = s.id
     where s.zone_id is not null
     order by s.code, s.id;
end $$;
revoke all on function public.admin_gauge_areas() from public, anon;
grant execute on function public.admin_gauge_areas() to authenticated;

-- p_tambons is the list the admin's page showed. A mark is refused when the list is no longer
-- that one, so nobody vouches for a tambon they never read. Removing a mark needs no list: it
-- only widens the area back to the whole zone.
create function public.admin_review_gauge_area(p_station uuid, p_reviewed boolean,
                                               p_tambons text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare codes text[];
begin
  perform public.admin_only();
  -- No list changes between reading it here and marking it; a change waits, then drops the mark.
  lock table public.gauge_tambons in share mode;
  select array_agg(t.tambon_code order by t.tambon_code) into codes
    from public.gauge_tambons t where t.station_id = p_station;
  if p_reviewed then
    if not exists (select 1 from public.gauge_tambons t
                    where t.station_id = p_station and t.reason = 'path') then
      raise exception 'This gauge has no traced list to review' using errcode = 'check_violation';
    end if;
    if codes is distinct from array(select c from unnest(p_tambons) c order by c) then
      raise exception 'The list has changed since the page was read'
        using errcode = 'check_violation';
    end if;
    insert into public.gauge_area_reviews (station_id, reviewed_at, reviewed_by)
      values (p_station, now(), auth.uid())
    on conflict (station_id) do update
      set reviewed_at = excluded.reviewed_at, reviewed_by = excluded.reviewed_by;
  else
    delete from public.gauge_area_reviews where station_id = p_station;
  end if;
  -- The list goes into the log: it says what was marked, after the list has since changed.
  insert into public.audit_log (actor, action, entity, entity_id, details)
    values (auth.uid(),
            case when p_reviewed then 'gauge_area_reviewed' else 'gauge_area_review_removed' end,
            'stations', p_station,
            jsonb_build_object('tambons', coalesce(to_jsonb(codes), '[]'::jsonb)));
end $$;
revoke all on function public.admin_review_gauge_area(uuid, boolean, text[]) from public, anon;
grant execute on function public.admin_review_gauge_area(uuid, boolean, text[]) to authenticated;
