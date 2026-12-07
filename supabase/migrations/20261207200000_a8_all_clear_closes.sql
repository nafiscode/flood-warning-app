/*
 * An all-clear closes itself an hour after it is published (the owner, 7 Dec 2026).
 *
 * On 7 December at 22:35 Bangkok the alarm published a real all-clear over 76 tambons, and
 * somebody cancelled it by hand at 23:58. Left alone it would have stood as the alert in force
 * for a day - its own next-update time is 24 hours - and then carried the grey "not updated
 * since" marker, which is nonsense on a message that says the water has gone.
 *
 * An all-clear is an announcement, not a state. Once people have had time to see it, the right
 * thing for a place is to show nothing at all: normal. So a `return` alert in force closes itself
 * `clear.close_after_h` hours after it was issued - one hour - exactly as an admin cancelling it
 * would, and it is written to `audit_log` with no actor, so it is never mistaken for a person's
 * doing.
 *
 * THE SAFETY LINE, and it is the only thing that matters here: this can close NOTHING but an
 * all-clear. The level is tested in the statement itself, so no Watch, Warning or Evacuate can
 * ever be ended by it, whatever its age (safety rule 3: a level is never hidden or downgraded).
 * It does not send anything, it does not publish anything, and it cannot bring an alert back.
 *
 * It closes a human all-clear as well as the alarm's own. Unlike the chain of 5 December, which
 * retires a person's Watch and needed the owner's word, removing an all-clear takes nothing away
 * from anybody: what is left is "normal", which is what an all-clear says. A drill all-clear is
 * closed too - a drill left standing is worse than a real one.
 *
 * Set `clear.close_after_h` to 0 (or null) to switch this off and go back to all-clears standing
 * until somebody cancels them.
 */

-------------------------------------------------------------------------------
-- 1. The hour.
-------------------------------------------------------------------------------
update public.system_settings
   set value = jsonb_set(value, '{clear}', (value -> 'clear')
                 || jsonb_build_object('close_after_h', 1)),
       note = note || ' `clear.close_after_h`: how long an all-clear stands before it closes '
                   || 'itself and the place reads normal again. 0 or null leaves it standing.'
 where key = 'auto_alarm';

-------------------------------------------------------------------------------
-- 2. The closing. Returns how many it closed.
-------------------------------------------------------------------------------
create function public.alert_auto_close() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  hours double precision := (select (s.value -> 'clear' ->> 'close_after_h')::double precision
                               from public.system_settings s where s.key = 'auto_alarm');
  n integer := 0;
  a record;
begin
  -- Off when the setting is missing, null or not positive.
  if hours is null or hours <= 0 then
    return 0;
  end if;
  for a in
    update public.alerts set cancelled_at = now()
     where level = 'return'                      -- the safety line: nothing else, ever
       and cancelled_at is null
       and superseded_by is null
       and issued_at <= now() - make_interval(secs => (hours * 3600)::integer)
     returning id, issued_at, is_drill, signals_snapshot ->> 'kind' as kind
  loop
    insert into public.audit_log (actor, action, entity, entity_id, details)
      values (null, 'alert_auto_closed', 'alerts', a.id,
              jsonb_build_object('level', 'return', 'kind', coalesce(a.kind, 'human'),
                                 'drill', a.is_drill, 'issued_at', a.issued_at,
                                 'after_hours', hours));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.alert_auto_close() from public, anon, authenticated;
comment on function public.alert_auto_close() is
  'Closes an all-clear that has stood for clear.close_after_h hours, so the place reads normal '
  'again. It can end no other level, sends nothing and publishes nothing.';

-------------------------------------------------------------------------------
-- 3. Every five minutes, the same pace as the alarm's own tick. An all-clear may therefore
--    stand up to five minutes past its hour, which is of no consequence to anybody.
-------------------------------------------------------------------------------
select cron.unschedule('jaga-alert-close')
 where exists (select 1 from cron.job where jobname = 'jaga-alert-close');
select cron.schedule('jaga-alert-close', '*/5 * * * *', 'select public.alert_auto_close()');
