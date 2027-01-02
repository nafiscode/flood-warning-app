/*
 * A tambon's level is the most severe alert in force on it, not the newest (29 Dec 2026).
 *
 * Alerts now follow a gauge's own area (20261221090100), so two gauges can leave two alerts at two
 * levels over one tambon: a Warning from the gauge upstream and, an hour later, a Watch from the
 * one below it over a wider area. "The newest wins" would then show Watch where a Warning stands,
 * and safety rule 3 says a level is never hidden or lowered. Among equals the newest still wins,
 * an all-clear shows only where nothing higher is in force, and drills stay out as before. An alert
 * past its next-update time counts like any other: stale is a marker, not a level.
 *
 * lib/public-status.ts alertForTambon() keeps the same rule for the screens.
 */
do $$
declare
  installed text;
begin
  select md5(replace(p.prosrc, E'\r', '')) into installed
    from pg_proc p where p.oid = to_regprocedure('public.tambon_level(text, public.hazard_type)');
  if installed is distinct from '6fd3d3ec9f60f50c8240a52ce5a0d48a' then
    raise exception 'public.tambon_level(text, hazard_type) is not the definition this migration was written from (found %)',
      coalesce(installed, 'no such function');
  end if;
end $$;

-- "create or replace" keeps the grants: everyone may read a tambon's level.
create or replace function public.tambon_level(p_tambon text,
                                               p_hazard public.hazard_type default 'flood')
returns public.alert_level
language sql stable set search_path = '' as $$
  select coalesce(
    (select a.level
       from public.alerts a
       join public.alert_tambons at on at.alert_id = a.id
      where at.tambon = p_tambon
        and a.hazard_type = p_hazard
        and not a.is_drill
        and a.superseded_by is null
        and a.cancelled_at is null
      -- alert_rank() gives an all-clear and Normal both 0; the all-clear sits just above.
      order by public.alert_rank(a.level) desc, (a.level = 'return') desc, a.issued_at desc
      limit 1),
    'normal'::public.alert_level)
$$;
