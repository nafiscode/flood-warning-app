/*
 * The alarm's own all-clear ends a gauge's quiet time (the owner, 29 Dec 2026).
 *
 * After an automatic alert a gauge stays quiet for `quiet_hours` (12) at that level or lower. The
 * quiet time went on running after the alarm had said "safe to return", so a river that rose again
 * raised nothing, on anyone's phone or bell, until the 12 hours were up.
 *
 * Now an alert the alarm itself has since lifted no longer counts as quiet time: one that was
 * answered by an automatic all-clear, or folded into an alert that was. A person's all-clear, a
 * cancellation and a dismissed draft keep the quiet time as before: those are a person's judgement
 * of the gauge. The all-clear's own bar (min_hours, the margin under the threshold and under the
 * Watch line) stands between one alert and the next, so this cannot flap faster than that.
 * Reservoirs are unchanged.
 */
create function public.auto_alarm_all_cleared(p_alert uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  -- The alert and whatever it was folded into, however many steps on.
  with recursive chain as (
    select a.id, a.superseded_by from public.alerts a where a.id = p_alert
    union
    select a.id, a.superseded_by from public.alerts a join chain c on a.id = c.superseded_by
  )
  select exists (select 1 from chain c
                  join public.auto_alarm_events x on x.alert_id = c.id
                 where x.level = 'return' and x.status = 'auto_published');
$$;
revoke all on function public.auto_alarm_all_cleared(uuid) from public, anon, authenticated;

-- One clause is added to the gauge loop's quiet test. The rest of auto_alarm_check() is left as
-- installed, and the patch stops if the text it looks for is not there exactly once.
do $$
declare
  def text := replace(pg_get_functiondef('public.auto_alarm_check()'::regprocedure), E'\r', '');
  anchor constant text := 'and public.auto_alarm_folded_into_cancelled(x.alert_id))';
  added constant text := anchor || E'\n         -- The alarm has since said "safe": a new rise is new news.\n'
    || '         and not public.auto_alarm_all_cleared(x.alert_id)';
  found integer;
begin
  found := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if found <> 1 then
    raise exception 'auto_alarm_check(): expected the gauge quiet test once, found %', found;
  end if;
  execute replace(def, anchor, added);
end $$;
