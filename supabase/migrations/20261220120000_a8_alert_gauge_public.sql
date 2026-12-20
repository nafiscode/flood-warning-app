-- The public answer names the river gauge that set off an automatic alert (owner, 20 Dec 2026), so
-- the map can open that gauge by itself. The station code only: gauges and their readings are
-- already public (station_status()), and nothing else from the alarm's snapshot is passed on.
-- public_alert_status() is otherwise as 20261109120100_a12_dam_operator.sql left it.

create or replace function public.public_alert_status()
returns table (
  alert_id uuid, hazard_type public.hazard_type, level public.alert_level, reason text,
  messages jsonb, issued_at timestamptz, next_update_at timestamptz,
  onset_from timestamptz, onset_to timestamptz, return_from timestamptz, return_to timestamptz,
  source text, tambons text[], details jsonb, drill boolean
)
language sql stable set search_path = '' as $$
  select a.id, a.hazard_type, a.level, a.reason, a.messages, a.issued_at, a.next_update_at,
         lower(a.expected_onset_window), upper(a.expected_onset_window),
         lower(a.expected_return_window), upper(a.expected_return_window),
         a.signals_snapshot ->> 'source',
         coalesce((select array_agg(at.tambon order by at.tambon)
                   from public.alert_tambons at where at.alert_id = a.id), '{}'),
         case a.signals_snapshot ->> 'kind'
           when 'dam_release' then jsonb_build_object(
                'kind', 'dam_release',
                'damCode', a.signals_snapshot ->> 'dam_code',
                'gatesOpenAt', a.signals_snapshot ->> 'gates_open_at',
                'releaseCms', a.signals_snapshot -> 'release_cms',
                'expectedEndAt', a.signals_snapshot ->> 'expected_end_at',
                'arrivalSource', a.signals_snapshot ->> 'arrival_source')
           when 'dam_release_end' then jsonb_build_object(
                'kind', 'dam_release_end',
                'damCode', a.signals_snapshot ->> 'dam_code',
                'gatesOpenAt', a.signals_snapshot ->> 'gates_open_at',
                'gatesClosedAt', a.signals_snapshot ->> 'gates_closed_at',
                'releaseCms', a.signals_snapshot -> 'release_cms',
                'arrivalSource', a.signals_snapshot ->> 'arrival_source')
           when 'auto_alarm' then jsonb_strip_nulls(jsonb_build_object(
                'kind', 'auto_alarm', 'gauge', a.signals_snapshot ->> 'gauge'))
           else null end,
         a.is_drill
  from public.alerts a
  where a.superseded_by is null and a.cancelled_at is null
  order by a.issued_at desc
$$;
grant execute on function public.public_alert_status() to anon, authenticated;
