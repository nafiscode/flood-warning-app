-- A6: an admin corrects the reason of a flood Watch that is in force, and nobody is told again.
--
-- WHAT CHANGES: the reason, in three languages (alerts.reason is the Thai one; reason_ms and
-- reason_en live in alerts.messages). Level, area, instructions, templates, issuer, issue time,
-- next update, validity, channels and the alert's id stay exactly as they were. No alert is
-- published, superseded or cancelled.
--
-- TWO ENTRIES are added to alerts.messages beside the reasons:
--   * reason_corrected_at - an automatic gauge alert's stored reason is not what the public sees
--     (the app words the gauge evidence itself), so the screens need to be told a person has
--     replaced it, or the correction would not show;
--   * reason_trigger - for an automatic alert only, the "CODE value m (level m) dd/mm hh:mm"
--     record that ended the old Thai reason, so the triggering reading is not lost with the text.
--
-- NOTHING IS SENT. At the time of writing no migration puts a trigger or rule on public.alerts or
-- publishes it to Realtime; push and LINE are asked for by the server after a publish. A trigger
-- or publication added from the dashboard would not be in this repository, so the function looks
-- for one when it runs and refuses rather than guess what it would send.

create function public.admin_correct_alert_reason(
  p_alert uuid,
  p_expected_th text,
  p_expected_ms text,
  p_expected_en text,
  p_reason_th text,
  p_reason_ms text,
  p_reason_en text,
  p_source_name text,
  p_source_url text,
  p_justification text
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  old public.alerts;
  v_th text := btrim(coalesce(p_reason_th, ''));
  v_ms text := btrim(coalesce(p_reason_ms, ''));
  v_en text := btrim(coalesce(p_reason_en, ''));
  v_source text := btrim(coalesce(p_source_name, ''));
  v_url text := btrim(coalesce(p_source_url, ''));
  v_why text := btrim(coalesce(p_justification, ''));
  v_messages jsonb;
  v_trigger text;
  v_at timestamptz := now();
begin
  perform public.admin_only();

  -- audit_log too: the correction writes a row there.
  if exists (select 1 from pg_catalog.pg_trigger g
              where g.tgrelid in ('public.alerts'::regclass, 'public.audit_log'::regclass)
                and not g.tgisinternal)
     or exists (select 1 from pg_catalog.pg_rewrite r
                 where r.ev_class = 'public.alerts'::regclass)
     or exists (select 1 from pg_catalog.pg_publication_tables p
                 where p.pubname = 'supabase_realtime'
                   and p.schemaname = 'public' and p.tablename = 'alerts') then
    raise exception 'public.alerts has a trigger, rule or publication this function cannot vouch for'
      using errcode = 'feature_not_supported';
  end if;

  if char_length(v_th) not between 10 and 1000
     or char_length(v_ms) not between 10 and 1000
     or char_length(v_en) not between 10 and 1000
     or char_length(v_source) not between 3 and 200
     or char_length(v_why) not between 10 and 500
     or concat(v_th, v_ms, v_en, v_source, v_why) ~ '[[:cntrl:]]' then
    raise exception 'A reason, source or justification is missing, too short, too long or not plain text'
      using errcode = 'check_violation';
  end if;
  if char_length(v_url) > 500
     or v_url !~* '^https://[^/?#@[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$' then
    raise exception 'The source must be an https address' using errcode = 'check_violation';
  end if;

  select a.* into old from public.alerts a where a.id = p_alert for update;
  if not found or old.superseded_by is not null or old.cancelled_at is not null
     or old.is_drill or old.hazard_type <> 'flood' or old.level <> 'watch' then
    raise exception 'That is not a flood Watch in force' using errcode = 'no_data_found';
  end if;

  -- The admin must have been looking at what is there now.
  if replace(old.reason, chr(13), '')
       is distinct from replace(coalesce(p_expected_th, ''), chr(13), '')
     or replace(coalesce(old.messages ->> 'reason_ms', ''), chr(13), '')
       is distinct from replace(coalesce(p_expected_ms, ''), chr(13), '')
     or replace(coalesce(old.messages ->> 'reason_en', ''), chr(13), '')
       is distinct from replace(coalesce(p_expected_en, ''), chr(13), '') then
    raise exception 'The reason has changed since it was read'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  if v_th = old.reason
     and v_ms = coalesce(old.messages ->> 'reason_ms', '')
     and v_en = coalesce(old.messages ->> 'reason_en', '') then
    raise exception 'Nothing would change' using errcode = 'check_violation';
  end if;

  v_messages := old.messages || jsonb_build_object(
    'reason_ms', v_ms,
    'reason_en', v_en,
    'reason_corrected_at', to_char(v_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  if old.signals_snapshot ->> 'kind' = 'auto_alarm' and not old.messages ? 'reason_trigger' then
    v_trigger := substring(old.reason from
      '(?:^|\s)([A-Za-z0-9._-]+ -?[0-9]+(?:\.[0-9]+)? m \(-?[0-9]+(?:\.[0-9]+)? m\) [0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2})$');
    if v_trigger is not null then
      v_messages := v_messages || jsonb_build_object('reason_trigger', v_trigger);
    end if;
  end if;

  update public.alerts set reason = v_th, messages = v_messages where id = p_alert;

  perform public.log_access('alert_reason_corrected', 'alerts', p_alert::text, jsonb_build_object(
    'old', jsonb_build_object('th', old.reason, 'ms', old.messages ->> 'reason_ms',
                              'en', old.messages ->> 'reason_en'),
    'new', jsonb_build_object('th', v_th, 'ms', v_ms, 'en', v_en),
    'source_name', v_source,
    'source_url', v_url,
    'justification', v_why));
  return v_at;
end $$;
revoke execute on function public.admin_correct_alert_reason(uuid, text, text, text, text, text,
  text, text, text, text) from public, anon;
grant execute on function public.admin_correct_alert_reason(uuid, text, text, text, text, text,
  text, text, text, text) to authenticated;
