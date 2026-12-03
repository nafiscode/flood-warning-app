-------------------------------------------------------------------------------
-- An admin's confirmed call must survive the trigger that clears it.
--
-- `admin_update_unit_contact` (26 Nov) refuses a verified team's new number unless the admin
-- ticks that they called it, and then records `poc_phone_verified_by_call = true`. It never
-- stuck: `reset_poc_phone_verified` (5 Oct) is a BEFORE UPDATE trigger that sets that same flag
-- back to false whenever `poc_phone` changes, in the very statement that set it. So the admin
-- path saved the new number with BOTH confirmations false, and the unit's point of contact
-- counted as unverified afterwards (`poc_phone_verified or poc_phone_verified_by_call` is what
-- registration reads).
--
-- The trigger's own rule is right and stays exactly as it is: a new number is not confirmed by
-- the old number's OTP, and nothing else may claim a call happened. Only this path knows a call
-- was made, because it refuses to save without one. So it writes the flag in a second statement,
-- which leaves `poc_phone` untouched - the trigger looks at `poc_phone`, finds it unchanged, and
-- does nothing. `poc_phone_verified` (the OTP) is left false, as before.
--
-- Found by tests/rls/admin-edit-team.test.ts, "a verified team's new number needs the call, and
-- is then unconfirmed by OTP", which has been red since the function went in.
-------------------------------------------------------------------------------
create or replace function public.admin_update_unit_contact(
  p_unit uuid,
  p_poc_name text,
  p_poc_phone text,
  p_phone_confirmed_by_call boolean default false,
  p_notify_team boolean default true
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.authority_status;
  v_old_name text;
  v_old_phone text;
  v_name text := btrim(coalesce(p_poc_name, ''));
  v_phone text := btrim(coalesce(p_poc_phone, ''));
  v_called boolean := coalesce(p_phone_confirmed_by_call, false);
  v_name_changed boolean;
  v_phone_changed boolean;
begin
  perform public.admin_only();
  select u.status into v_status from public.authority_units u where u.id = p_unit for update;
  if not found then
    raise exception 'No such unit' using errcode = 'no_data_found';
  end if;
  select c.poc_name, c.poc_phone into v_old_name, v_old_phone
    from public.authority_unit_contacts c where c.unit_id = p_unit for update;
  if not found then
    raise exception 'This unit has no contact on record' using errcode = 'no_data_found';
  end if;
  if char_length(v_name) not between 2 and 120 then
    raise exception 'The contact name must be 2 to 120 characters' using errcode = 'check_violation';
  end if;
  if v_phone !~ '^\+?[0-9]{8,15}$' then
    raise exception 'That contact phone is not a phone number' using errcode = 'check_violation';
  end if;

  v_name_changed := v_old_name is distinct from v_name;
  v_phone_changed := v_old_phone is distinct from v_phone;
  if not v_name_changed and not v_phone_changed then
    return;
  end if;
  if v_phone_changed and v_status = 'verified' and not v_called then
    raise exception 'Call the new number and confirm it before saving it'
      using errcode = 'check_violation';
  end if;

  update public.authority_unit_contacts
     set poc_name = v_name
   where unit_id = p_unit;
  if v_phone_changed then
    update public.authority_unit_contacts
       set poc_phone = v_phone,
           poc_phone_verified = false,
           poc_phone_verified_by_call = v_called
     where unit_id = p_unit;
    -- The trigger has just cleared the flag above, because poc_phone changed in that statement.
    -- This one changes the flag alone, so the trigger sees the same number and leaves it be.
    if v_called then
      update public.authority_unit_contacts
         set poc_phone_verified_by_call = true
       where unit_id = p_unit;
    end if;
  end if;

  insert into public.audit_log (actor, action, entity, entity_id, details)
  values ((select auth.uid()), 'admin_edit_unit_contact', 'authority_units', p_unit::text,
          jsonb_build_object(
            'name_changed', v_name_changed,
            'phone_changed', v_phone_changed,
            'phone_confirmed_by_call', v_phone_changed and v_called,
            'notify', coalesce(p_notify_team, true)));
end $$;
revoke all on function public.admin_update_unit_contact(uuid, text, text, boolean, boolean)
  from public, anon;
grant execute on function public.admin_update_unit_contact(uuid, text, text, boolean, boolean)
  to authenticated;
