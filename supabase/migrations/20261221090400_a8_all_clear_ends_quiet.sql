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
create function public.auto_alarm_all_cleared(p_alert uuid, p_level public.alert_level) returns boolean
language sql stable security definer set search_path = '' as $$
  -- The alert and whatever it was folded into or replaced by, however many steps on.
  with recursive chain as (
    select a.id, a.superseded_by from public.alerts a where a.id = p_alert
    union
    select a.id, a.superseded_by from public.alerts a join chain c on a.id = c.superseded_by
  )
  select exists (
    select 1 from chain c
      join public.auto_alarm_events x on x.alert_id = c.id
     where x.level = 'return' and x.status = 'auto_published'
       -- Not if a person has had a say since that still counts against this reading: their own
       -- all-clear put straight over that automatic one, or an alert of theirs at this level or
       -- worse that they cancelled. A lower alert of theirs never holds back a higher one; one
       -- still in force is judged by what it covers, as any alert is. Only the person's own
       -- alerts after it are followed: at the next automatic alert the alarm has spoken again, and
       -- what a person does to that one is judged on its own event.
       and not exists (
         with recursive later as (
           select a.id, a.superseded_by, a.level, a.cancelled_at
             from public.alerts a
            where a.id = c.superseded_by
              and not exists (select 1 from public.auto_alarm_events y where y.alert_id = a.id)
           union
           select a.id, a.superseded_by, a.level, a.cancelled_at from public.alerts a
             join later l on a.id = l.superseded_by
            where not exists (select 1 from public.auto_alarm_events y where y.alert_id = a.id)
         )
         select 1 from later l
          where (l.id = c.superseded_by and l.level = 'return')
             or (l.cancelled_at is not null
                 and public.alert_rank(l.level) >= public.alert_rank(p_level))));
$$;
revoke all on function public.auto_alarm_all_cleared(uuid, public.alert_level) from public, anon, authenticated;

-- One clause is added to the gauge loop's quiet test. The rest of auto_alarm_check() is left as
-- installed, and the patch stops if the text it looks for is not there exactly once.
do $$
declare
  def text := replace(pg_get_functiondef('public.auto_alarm_check()'::regprocedure), E'\r', '');
  anchor constant text := 'and public.auto_alarm_folded_into_cancelled(x.alert_id))';
  added constant text := anchor || E'\n         -- The alarm has since said "safe": a new rise is new news.\n'
    || '         and not public.auto_alarm_all_cleared(x.alert_id, r.level)';
  found integer;
begin
  if (select md5(replace(p.prosrc, E'\r', '')) from pg_proc p
       where p.oid = 'public.auto_alarm_check()'::regprocedure)
     <> '197614431e074593fd127e9cb532c115' then
    raise exception 'auto_alarm_check() is not the one this migration was written from';
  end if;
  found := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if found <> 1 then
    raise exception 'auto_alarm_check(): expected the gauge quiet test once, found %', found;
  end if;
  execute replace(def, anchor, added);
end $$;

-- "Safe to return" never stands beside a new warning for the same place: an automatic alert also
-- replaces the alarm's own all-clear when that all-clear's whole area is inside the new one. An
-- all-clear that reaches further stays, for the people the new alert does not cover.
do $$
declare
  def text := replace(pg_get_functiondef('public.auto_alarm_publish(uuid)'::regprocedure), E'\r', '');
  anchor constant text := 'where id = any (v_covered) and superseded_by is null and cancelled_at is null;';
  added constant text := anchor || $add$
    update public.alerts a set superseded_by = v_alert
     where a.id <> v_alert and a.level = 'return' and a.is_drill = drill
       and a.superseded_by is null and a.cancelled_at is null
       and exists (select 1 from public.auto_alarm_events x
                    where x.alert_id = a.id and x.level = 'return')
       and not exists (select 1 from public.alert_tambons t
                        where t.alert_id = a.id and not (t.tambon = any (codes)));$add$;
  found integer;
begin
  if (select md5(replace(p.prosrc, E'\r', '')) from pg_proc p
       where p.oid = 'public.auto_alarm_publish(uuid)'::regprocedure)
     <> '7f12a883adb2276ed7469090fb998cbb' then
    raise exception 'auto_alarm_publish() is not the one this migration was written from';
  end if;
  found := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  if found <> 1 then
    raise exception 'auto_alarm_publish(): expected the replacing step once, found %', found;
  end if;
  execute replace(def, anchor, added);
end $$;
