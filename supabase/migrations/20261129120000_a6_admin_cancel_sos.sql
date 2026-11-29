-- An admin can cancel an open SOS at any time (owner, 29 Nov 2026).
--
-- Clearing a case as obsolete (20261127130000) waits for 72 hours of silence. A request sent from
-- outside the four provinces, a test, or a case that cannot be acted on should not have to wait
-- that long to leave the list. This lets an admin close any open case no unit holds, at any age,
-- with a written reason.
--
--   * Closed as `dismissed`, with its own event `cancelled_by_admin` (so the history says what
--     happened and the reason is kept), and a line in audit_log. Nothing is deleted.
--   * A case a unit holds is never taken from it: the team's own work is theirs to release or
--     finish. The admin cannot cancel it from here.
--   * Never automatic. A sender who is still waiting can send again at once: a new SOS from the
--     same device is a new case once the old one is closed (safety rule 1).
--   * Reopen now undoes either way of closing. Its body is the live one with the one event added.

create function public.admin_sos_cancel(p_sos_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.sos_requests;
begin
  perform public.admin_only();
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'Cancelling a case needs a reason' using errcode = 'check_violation';
  end if;
  select * into s from public.sos_requests r where r.id = p_sos_id for update;
  if not found then
    raise exception 'No such case' using errcode = 'no_data_found';
  end if;
  if s.status not in ('received', 'assigned', 'en_route', 'on_site') or s.closed_at is not null then
    raise exception 'That case is closed already' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.sos_claims c where c.sos_id = s.id and c.released_at is null) then
    raise exception 'A unit holds that case' using errcode = 'check_violation';
  end if;
  update public.sos_requests set status = 'dismissed', closed_at = now() where id = s.id;
  insert into public.sos_events (sos_id, event, actor_id, note)
  values (s.id, 'cancelled_by_admin', (select auth.uid()), left(p_reason, 1000));
  perform public.log_access('cancel_sos', 'sos_requests', s.id::text,
                            jsonb_build_object('outside_tambon', s.tambon is null));
end $$;

revoke execute on function public.admin_sos_cancel(uuid, text) from public, anon;
grant execute on function public.admin_sos_cancel(uuid, text) to authenticated;

create or replace function public.admin_sos_reopen(p_sos_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.sos_requests;
  last_event text;
begin
  perform public.admin_only();
  select * into s from public.sos_requests r where r.id = p_sos_id for update;
  if not found then
    raise exception 'No such case' using errcode = 'no_data_found';
  end if;
  select e.event into last_event from public.sos_events e
   where e.sos_id = s.id
     and e.event in ('cleared_obsolete', 'cancelled_by_admin', 'reopened_by_admin')
   order by e.created_at desc, e.id desc limit 1;
  if s.status <> 'dismissed'
     or coalesce(last_event, '') not in ('cleared_obsolete', 'cancelled_by_admin') then
    raise exception 'That case was not cleared as obsolete' using errcode = 'check_violation';
  end if;
  update public.sos_requests set status = 'received', closed_at = null where id = s.id;
  insert into public.sos_events (sos_id, event, actor_id)
  values (s.id, 'reopened_by_admin', (select auth.uid()));
  perform public.log_access('reopen_sos', 'sos_requests', s.id::text, '{}'::jsonb);
end $$;
