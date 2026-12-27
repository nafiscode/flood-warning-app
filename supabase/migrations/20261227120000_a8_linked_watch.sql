/*
 * A linked precautionary Watch: the Sai Buri alarm also puts Mai Kaen district on Watch
 * (the owner, 27 Dec 2026). Design, release steps and open questions: docs/linked-watch-handoff.md.
 *
 * REVIEW CANDIDATE. It ships SWITCHED OFF and publishes nothing until an admin turns it on.
 *
 * WHY. Khlong Koto, Mai Kaen and the Sai Buri river are one flood-management system, and none of
 * the district's four tambons is in the Sai Buri warning zone: the zone is measured from a
 * single-outlet flow grid with a 30% share rule, and that leaves all four out although each has
 * High or Medium flood-hazard land. So on 27 Dec 2026 an automatic Watch covered 60 tambons and
 * none of these. This is a precaution for low-lying canal and river land. It is NOT a finding that
 * any of the four is flooded, or at the same risk as the zone.
 *
 * SAFETY RULE 2. Code publishes here, so this widens the one exception, narrowly:
 *   - the only trigger is an alert the automated alarm itself published for a Sai Buri zone gauge,
 *     still in force, real (never a drill), with that gauge still ticked and its latest readings
 *     still at or above its Watch line;
 *   - the only thing published is a WATCH, for exactly four tambons, whatever level the source is;
 *   - nothing here ever publishes a Warning, an Evacuate or an all-clear, and the source ending
 *     neither cancels the Watch nor says the four are safe: a person does that.
 *
 * WHAT IT DOES NOT TOUCH. No existing function, table, zone, gauge, threshold, alert, follower or
 * setting is changed. The source alert is only read. Switching off stops it.
 *
 * IT NEVER HIDES A STRONGER ALERT. Every screen shows the newest alert naming a tambon, so a
 * tambon already under a Watch or worse from anything else is left off the linked Watch, and is
 * added only when that ends. A newer alert wins on those screens by itself.
 */

-------------------------------------------------------------------------------
-- 1. The switch. `armed_since` is when it was last turned on: a source alert issued before that
--    never sets it off by itself (no retroactive send).
-------------------------------------------------------------------------------
insert into public.system_settings (key, value, note) values
  ('linked_watch', '{"enabled": false, "armed_since": null}'::jsonb,
   'The linked precautionary Watch for Mai Kaen district on a Sai Buri automatic alarm. Off until '
   || 'an admin turns it on with admin_set_linked_watch(true).')
on conflict (key) do nothing;

create function public.linked_watch_targets() returns text[]
language sql immutable set search_path = '' as $$
  -- Sai Thong, Mai Kaen, Talo Krai Thong, Don Sai.
  select array['940801', '940802', '940803', '940804']
$$;
revoke all on function public.linked_watch_targets() from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 2. What it remembers: one row, so there is only ever one linked Watch.
-------------------------------------------------------------------------------
create table public.linked_watch_state (
  link text primary key check (link = 'sai_buri_mai_kaen'),
  -- The linked Watch in force, as last seen.
  alert_id uuid references public.alerts (id) on delete set null,
  source_alert_id uuid references public.alerts (id) on delete set null,
  source_rank integer,
  -- Since when there has been no source alert. Null while there is one.
  source_lost_at timestamptz,
  -- Set when a person ended the linked Watch: nothing again unless the source rises above this.
  dismissed_rank integer,
  updated_at timestamptz not null default now()
);
alter table public.linked_watch_state enable row level security;
create policy "linked_watch_state: admins read" on public.linked_watch_state
  for select to authenticated using (public.is_admin());
revoke all on public.linked_watch_state from anon;
revoke insert, update, delete, truncate on public.linked_watch_state from authenticated;
insert into public.linked_watch_state (link) values ('sai_buri_mai_kaen');

-- What is owed to phones and LINE, each handed out once.
create table public.linked_watch_outbox (
  alert_id uuid not null references public.alerts (id) on delete cascade,
  channel text not null check (channel in ('push', 'line', 'admins')),
  tambon text not null default '',
  queued_at timestamptz not null default now(),
  claimed_at timestamptz,
  primary key (alert_id, channel, tambon)
);
alter table public.linked_watch_outbox enable row level security;
revoke all on public.linked_watch_outbox from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 3. The words. Thai first. They say precaution, low-lying canal and river land, and that
--    flooding there is not confirmed. They ask for the Watch actions and nothing stronger.
-------------------------------------------------------------------------------
insert into public.alert_templates (code, level, hazard_type, label, reason, messages, active)
values ('linked_watch_sai_buri', 'watch', 'flood',
  jsonb_build_object(
    'th', 'เฝ้าระวังไว้ก่อน อ.ไม้แก่น (เชื่อมกับแม่น้ำสายบุรี)',
    'ms', 'Berjaga-jaga awal, daerah Mai Kaen (bersambung dengan Sungai Saiburi)',
    'en', 'Precautionary watch, Mai Kaen district only (linked to the Sai Buri River)'),
  jsonb_build_object(
    'th', $why_th$เฝ้าระวังไว้ก่อน เพราะมีการแจ้งเตือนน้ำท่วมแม่น้ำสายบุรี ซึ่งเชื่อมกับคลองใน อ.ไม้แก่น ยังไม่ยืนยันว่ามีน้ำท่วมในพื้นที่นี้$why_th$,
    'ms', $why_ms$Langkah awal kerana ada amaran banjir bagi Sungai Saiburi, yang bersambung dengan terusan di daerah Mai Kaen. Banjir di sini belum disahkan.$why_ms$,
    'en', $why_en$A precaution, because there is a flood alert on the Sai Buri River, which connects with canals in Mai Kaen district. Flooding here is not confirmed.$why_en$),
  jsonb_build_object(
    'th', $msg_th$เฝ้าระวังน้ำท่วมไว้ก่อนในพื้นที่ {area} โดยเฉพาะที่ลุ่มต่ำริมคลองและแม่น้ำ มีการแจ้งเตือนน้ำท่วมแม่น้ำสายบุรี ซึ่งเชื่อมกับคลองใน อ.ไม้แก่น ยังไม่ยืนยันว่ามีน้ำท่วมในพื้นที่ของท่าน ชาร์จโทรศัพท์ เตรียมเอกสารสำคัญ ยา และกระเป๋าฉุกเฉิน สังเกตระดับน้ำในคลอง และติดตามการแจ้งเตือนครั้งถัดไป หากต้องการความช่วยเหลือ ให้กด SOS ในแอป หรือโทร 1784 หรือ 1669$msg_th$,
    'ms', $msg_ms$Berjaga-jaga banjir sebagai langkah awal di {area}, terutamanya kawasan rendah di tepi terusan dan sungai. Ada amaran banjir bagi Sungai Saiburi, yang bersambung dengan terusan di daerah Mai Kaen. Banjir di kawasan anda belum disahkan. Cas telefon, sediakan dokumen penting, ubat dan beg kecemasan, perhatikan paras air terusan, dan ikuti kemas kini seterusnya. Jika perlukan bantuan, tekan SOS dalam aplikasi atau telefon 1784 atau 1669.$msg_ms$,
    'en', $msg_en$Precautionary flood watch for {area}, especially low-lying land beside canals and rivers. There is a flood alert on the Sai Buri River, which connects with canals in Mai Kaen district. Flooding in your area is not confirmed. Charge your phone, get documents, medicine and a go-bag ready, watch the canal water level, and follow the next update. If you need help, press SOS in the app or call 1784 or 1669.$msg_en$),
  true);

-------------------------------------------------------------------------------
-- 4. What it reads.
-------------------------------------------------------------------------------
-- The source alerts in force. `fresh`: the gauge is still ticked, still in the zone, and its
-- latest readings (two, inside the alarm's age limit) still reach at least its Watch line.
create function public.linked_watch_sources()
returns table (
  alert_id uuid, level public.alert_level, rank integer, issued_at timestamptz,
  next_update_at timestamptz, issued_by uuid, zone_id uuid, station_id uuid, gauge text,
  value double precision, threshold double precision, observed_at timestamptz,
  fresh boolean, suspect boolean
)
language sql stable security definer set search_path = '' as $$
  select a.id, a.level, public.alert_rank(a.level), a.issued_at, a.next_update_at, a.issued_by,
         e.zone_id, e.station_id, s.code, e.value, e.threshold, e.observed_at,
         coalesce(g.enabled, false) and s.zone_id = e.zone_id
           and exists (select 1 from public.auto_alarm_reading(e.station_id) r
                        where public.alert_rank(r.level) > 0),
         g.suspect_since is not null
    from public.alerts a
    join public.auto_alarm_events e
      on e.alert_id = a.id and e.status = 'auto_published'
     and e.level in ('watch', 'warning', 'evacuate')
    join public.warning_zones z on z.id = e.zone_id and z.basin = 'sai_buri'
    join public.stations s on s.id = e.station_id
    left join public.auto_alarm_gauges g on g.station_id = s.id
   where a.cancelled_at is null and a.superseded_by is null and not a.is_drill
     and a.hazard_type = 'flood' and a.level in ('watch', 'warning', 'evacuate')
     and a.signals_snapshot ->> 'kind' = 'auto_alarm'
     and not a.signals_snapshot ? 'linked'
$$;
revoke all on function public.linked_watch_sources() from public, anon, authenticated;

-- The targets that some other real flood alert in force already holds at Watch or above.
-- With `p_before`, only alerts no newer than that: the ones the linked Watch would hide.
create function public.linked_watch_covered(p_before timestamptz default null) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct t.tambon), '{}'::text[])
    from public.alerts a join public.alert_tambons t on t.alert_id = a.id
   where a.cancelled_at is null and a.superseded_by is null and not a.is_drill
     and a.hazard_type = 'flood' and a.level in ('watch', 'warning', 'evacuate')
     and not a.signals_snapshot ? 'linked'
     and (p_before is null or a.issued_at <= p_before)
     and t.tambon = any (public.linked_watch_targets())
$$;
revoke all on function public.linked_watch_covered(timestamptz) from public, anon, authenticated;

-- The targets a PERSON has given the all-clear since the trigger. Their word stands.
create function public.linked_watch_cleared(p_since timestamptz) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct t.tambon), '{}'::text[])
    from public.alerts a join public.alert_tambons t on t.alert_id = a.id
   where not a.is_drill and a.hazard_type = 'flood' and a.level = 'return'
     and a.issued_at >= p_since
     and not exists (select 1 from public.auto_alarm_events x where x.alert_id = a.id)
     and t.tambon = any (public.linked_watch_targets())
$$;
revoke all on function public.linked_watch_cleared(timestamptz) from public, anon, authenticated;

create function public.linked_watch_queue(p_alert uuid, p_codes text[], p_channels text[])
returns void language sql security definer set search_path = '' as $$
  insert into public.linked_watch_outbox (alert_id, channel, tambon)
  select p_alert, ch, c from unnest(p_channels) ch, unnest(p_codes) c
  on conflict do nothing
$$;
revoke all on function public.linked_watch_queue(uuid, text[], text[])
  from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 5. The one thing that publishes, extends or trims the linked Watch.
--    Returns what it did, for the tests and the admin who catches up.
-------------------------------------------------------------------------------
create function public.linked_watch_sync(p_catch_up uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'linked_watch');
  alarm jsonb := (select s.value from public.system_settings s where s.key = 'auto_alarm');
  quiet integer := coalesce((alarm ->> 'quiet_hours')::integer, 12);
  st public.linked_watch_state;
  cur public.alerts;
  src record;
  f record;
  tpl uuid;
  again boolean := false;
  result text := 'unchanged';
  wanted text[];
  held text[];
  gone text[];
  added text[];
  roads text[];
  until_at timestamptz;
  v_new uuid;
begin
  if not coalesce((cfg ->> 'enabled')::boolean, false) then return 'off'; end if;
  if coalesce(alarm ->> 'mode', 'drill') <> 'real' then return 'drill_mode'; end if;

  -- One at a time, and no alert may be written while this decides: otherwise a person's Warning
  -- could be committed unseen beside it. Readers are not blocked. It gives way, never the person:
  -- a publish that is replacing the linked Watch holds its row and then wants the table, so the
  -- row is only asked for without waiting, or the two would deadlock. Next minute tries again.
  perform set_config('lock_timeout', '5s', true);
  begin
    lock table public.alerts in share row exclusive mode;
    select * into st from public.linked_watch_state where link = 'sai_buri_mai_kaen' for update;
    if st.alert_id is not null then
      perform 1 from public.alerts a where a.id = st.alert_id for update nowait;
    end if;
  exception when lock_not_available then return 'busy';
  end;

  -- Did the linked Watch end since last time? This function forgets the ones it ends itself, so
  -- a cancel here is a person's; so is a replacement, unless the alarm published it.
  if st.alert_id is not null then
    select * into cur from public.alerts where id = st.alert_id;
    if cur.cancelled_at is not null or cur.superseded_by is not null then
      if cur.cancelled_at is not null
         or not exists (select 1 from public.auto_alarm_events x
                         where x.alert_id = cur.superseded_by) then
        st.dismissed_rank := coalesce(st.source_rank, 3);
        perform public.log_access('linked_watch_dismissed', 'alerts', st.alert_id::text,
                                  jsonb_build_object('source_rank', st.dismissed_rank));
      end if;
      st.alert_id := null;
      update public.linked_watch_state
         set alert_id = null, dismissed_rank = st.dismissed_rank, updated_at = now()
       where link = st.link;
    end if;
  end if;

  if not exists (select 1 from public.linked_watch_sources()) then
    -- The source has ended. The linked Watch stays as it is: the water may still be on its way,
    -- and only a person may take it down.
    if st.source_lost_at is null then
      update public.linked_watch_state set source_lost_at = now(), updated_at = now()
       where link = st.link;
      if st.alert_id is not null then
        perform public.log_access('linked_watch_source_ended', 'alerts', st.alert_id::text,
                                  jsonb_build_object('source_alert', st.source_alert_id));
      end if;
    end if;
    return 'no_source';
  end if;

  select s.* into src from public.linked_watch_sources() s
   where s.fresh and (p_catch_up is null or s.alert_id = p_catch_up)
   order by s.rank desc, s.issued_at desc limit 1;
  if not found then
    if p_catch_up is not null
       and not exists (select 1 from public.linked_watch_sources() s
                        where s.alert_id = p_catch_up) then
      return 'no_source';
    end if;
    return 'source_stale';
  end if;

  -- Gone for longer than the alarm's quiet window: what returns is a new flood episode.
  again := st.source_lost_at is not null
       and st.source_lost_at <= now() - make_interval(hours => quiet);
  -- Anything that would announce (a first Watch, or a new episode's) needs a source alert issued
  -- since the switch was turned on, or an admin's catch-up. Keeping a standing one does not.
  if p_catch_up is null and (st.alert_id is null or again)
     and src.issued_at < coalesce((cfg ->> 'armed_since')::timestamptz, 'infinity') then
    return 'before_armed';
  end if;
  if again then st.dismissed_rank := null; end if;
  if st.dismissed_rank is not null and p_catch_up is null and src.rank <= st.dismissed_rank then
    update public.linked_watch_state set source_lost_at = null, updated_at = now()
     where link = st.link;
    return 'dismissed';
  end if;
  st.dismissed_rank := null;

  select x.id into tpl from public.alert_templates x
   where x.code = 'linked_watch_sai_buri' and x.active;
  until_at := greatest(src.next_update_at,
                       now() + make_interval(hours => coalesce((alarm ->> 'next_update_h')::integer, 3)));
  select coalesce(array_agg(c order by c), '{}'::text[]) into wanted
    from unnest(public.linked_watch_targets()) c
   where not c = any (public.linked_watch_covered())
     and not c = any (public.linked_watch_cleared(src.issued_at));

  if st.alert_id is null or again then
    if tpl is null then return 'no_template'; end if;
    if cardinality(wanted) = 0 then return 'covered'; end if;
    select * into f from public.alert_fill(tpl, wanted, null);
    -- The roads an automatic Watch of the alarm's own travels.
    roads := case when coalesce((alarm ->> 'line')::boolean, true)
                   and coalesce((alarm ->> 'watch_line')::boolean, false)
                  then array['push', 'line']::text[] else array['push']::text[] end;
    -- `kind` stays 'auto_alarm' so every screen says no admin issued it; `linked` marks it apart.
    insert into public.alerts (hazard_type, level, reason, messages, issued_by, next_update_at,
                               is_drill, template_id, signals_snapshot, channels)
      values (f.hazard_type, 'watch'::public.alert_level, f.reason, f.messages, src.issued_by,
              until_at, false, tpl,
              jsonb_build_object(
                'kind', 'auto_alarm', 'subject', src.gauge, 'value', src.value,
                'threshold', src.threshold, 'observed_at', src.observed_at, 'reviewed', false,
                'linked', jsonb_build_object('link', st.link, 'source_alert', src.alert_id,
                                             'source_zone', src.zone_id,
                                             'source_level', src.level)),
              roads)
      returning id into v_new;
    insert into public.alert_tambons (alert_id, tambon) select v_new, c from unnest(wanted) c;
    if st.alert_id is not null then
      update public.alerts set superseded_by = v_new
       where id = st.alert_id and superseded_by is null and cancelled_at is null;
    end if;
    perform public.linked_watch_queue(v_new, wanted, roads);
    insert into public.linked_watch_outbox (alert_id, channel) values (v_new, 'admins');
    perform public.log_access('alert_linked_watch_published', 'alerts', v_new::text,
      jsonb_build_object('link', st.link, 'level', 'watch', 'tambons', wanted,
                         'source_alert', src.alert_id, 'source_gauge', src.gauge,
                         'source_level', src.level, 'value', src.value,
                         'threshold', src.threshold, 'observed_at', src.observed_at,
                         'source_suspect', src.suspect, 'catch_up', p_catch_up is not null,
                         'replaces', st.alert_id));
    update public.linked_watch_state
       set alert_id = v_new, source_alert_id = src.alert_id, source_rank = src.rank,
           source_lost_at = null, dismissed_rank = null, updated_at = now()
     where link = st.link;
    return 'published';
  end if;

  -- One linked Watch already stands. Keep it true to what else is in force.
  select * into cur from public.alerts where id = st.alert_id;
  select coalesce(array_agg(t.tambon order by t.tambon), '{}'::text[]) into held
    from public.alert_tambons t where t.alert_id = st.alert_id;
  select coalesce(array_agg(c order by c), '{}'::text[]) into gone
    from unnest(held) c where c = any (public.linked_watch_covered(cur.issued_at));
  select coalesce(array_agg(c order by c), '{}'::text[]) into added
    from unnest(wanted) c where tpl is not null and not c = any (held);

  if cardinality(gone) + cardinality(added) > 0 then
    delete from public.alert_tambons where alert_id = st.alert_id and tambon = any (gone);
    insert into public.alert_tambons (alert_id, tambon) select st.alert_id, c from unnest(added) c;
    select coalesce(array_agg(t.tambon order by t.tambon), '{}'::text[]) into held
      from public.alert_tambons t where t.alert_id = st.alert_id;
    perform public.log_access('linked_watch_changed', 'alerts', st.alert_id::text,
                              jsonb_build_object('added', added, 'removed', gone, 'tambons', held));
    if cardinality(held) = 0 then
      update public.alerts set cancelled_at = now() where id = st.alert_id;
      update public.linked_watch_state set alert_id = null, updated_at = now()
       where link = st.link;
      return 'covered';
    end if;
    if tpl is not null then
      select * into f from public.alert_fill(tpl, held, null);
      update public.alerts set messages = f.messages where id = st.alert_id;
    end if;
    perform public.linked_watch_queue(st.alert_id, added, cur.channels);
    result := 'updated';
  end if;

  if src.alert_id is distinct from st.source_alert_id then
    -- A fresh source alert is a fresh look at the river: move the next-update time, say nothing.
    update public.alerts
       set next_update_at = greatest(next_update_at, until_at),
           signals_snapshot = jsonb_set(jsonb_set(signals_snapshot,
             '{linked,source_alert}', to_jsonb(src.alert_id)),
             '{linked,source_level}', to_jsonb(src.level))
     where id = st.alert_id;
    perform public.log_access('linked_watch_source_updated', 'alerts', st.alert_id::text,
                              jsonb_build_object('source_alert', src.alert_id,
                                                 'source_level', src.level));
    result := 'updated';
  end if;
  update public.linked_watch_state
     set source_alert_id = src.alert_id, source_rank = src.rank, source_lost_at = null,
         dismissed_rank = null, updated_at = now()
   where link = st.link;
  return result;
end $$;
revoke all on function public.linked_watch_sync(uuid) from public, anon, authenticated;

create function public.linked_watch_tick() returns text
language sql security definer set search_path = '' as $$ select public.linked_watch_sync(null) $$;
revoke all on function public.linked_watch_tick() from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 6. The admin's three: the switch, a look, and the one-off catch-up.
-------------------------------------------------------------------------------
create function public.admin_set_linked_watch(p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_only();
  if not coalesce(p_on, false) then
    -- What was owed and not yet sent is dropped, so turning it on again sends nothing old.
    update public.linked_watch_outbox set claimed_at = now() where claimed_at is null;
  end if;
  update public.system_settings
     set value = jsonb_build_object(
           'enabled', coalesce(p_on, false),
           'armed_since', case
             when not coalesce(p_on, false) then null
             when (value ->> 'enabled')::boolean then value -> 'armed_since'
             else to_jsonb(now()) end),
         updated_by = auth.uid(), updated_at = now()
   where key = 'linked_watch';
  perform public.log_access('linked_watch_switch', 'system_settings', 'linked_watch',
                            jsonb_build_object('enabled', coalesce(p_on, false)));
end $$;
revoke all on function public.admin_set_linked_watch(boolean) from public, anon, authenticated;
grant execute on function public.admin_set_linked_watch(boolean) to authenticated;

-- What there is to catch up, and whom it would cover. Reads only.
create function public.admin_linked_watch_preview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := (select s.value from public.system_settings s where s.key = 'linked_watch');
  st public.linked_watch_state;
  src record;
begin
  perform public.admin_only();
  select * into st from public.linked_watch_state where link = 'sai_buri_mai_kaen';
  select s.* into src from public.linked_watch_sources() s
   order by s.fresh desc, s.rank desc, s.issued_at desc limit 1;
  return jsonb_build_object(
    'enabled', coalesce((cfg ->> 'enabled')::boolean, false),
    'armedSince', cfg -> 'armed_since',
    'source', case when src.alert_id is null then null else jsonb_build_object(
                'id', src.alert_id, 'level', src.level, 'gauge', src.gauge,
                'value', src.value, 'threshold', src.threshold, 'issuedAt', src.issued_at,
                'fresh', src.fresh, 'suspect', src.suspect) end,
    'wouldCover', to_jsonb(array(
       select c from unnest(public.linked_watch_targets()) c
        where src.alert_id is not null
          and not c = any (public.linked_watch_covered())
          and not c = any (public.linked_watch_cleared(src.issued_at))
        order by c)),
    'alreadyCovered', to_jsonb(public.linked_watch_covered()),
    'current', st.alert_id,
    'dismissed', st.dismissed_rank is not null);
end $$;
revoke all on function public.admin_linked_watch_preview() from public, anon, authenticated;
grant execute on function public.admin_linked_watch_preview() to authenticated;

-- For an alert already in force when the switch was turned on, after a person has checked it.
-- Names the alert, so what was looked at is what is acted on. Logged with who asked.
create function public.admin_linked_watch_catch_up(p_source uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_only();
  if not coalesce((select (s.value ->> 'enabled')::boolean from public.system_settings s
                    where s.key = 'linked_watch'), false) then
    raise exception 'Switch the linked Watch on first'
      using errcode = 'object_not_in_prerequisite_state';
  end if;
  if p_source is null then
    raise exception 'Name the source alert' using errcode = 'check_violation';
  end if;
  perform public.log_access('linked_watch_catch_up', 'alerts', p_source::text, '{}'::jsonb);
  return public.linked_watch_sync(p_source);
end $$;
revoke all on function public.admin_linked_watch_catch_up(uuid) from public, anon, authenticated;
grant execute on function public.admin_linked_watch_catch_up(uuid) to authenticated;

-------------------------------------------------------------------------------
-- 7. Delivery. The same row shapes the alarm's own delivery hands the server, behind the same
--    gate token. Unlike those, these are granted to `anon`: the server's tick has no session.
-------------------------------------------------------------------------------
create function public.linked_watch_push_due(p_token text)
returns table (kind text, endpoint text, keys jsonb, locale text, data jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  a public.alerts;
  codes text[];
begin
  if not public.push_gate_ok(p_token) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not coalesce((select (s.value ->> 'enabled')::boolean from public.system_settings s
                    where s.key = 'linked_watch'), false) then
    return;
  end if;
  for a in
    select x.* from public.alerts x
     where x.cancelled_at is null and x.superseded_by is null and not x.is_drill
       and x.id in (select o.alert_id from public.linked_watch_outbox o
                     where o.claimed_at is null and o.channel in ('push', 'admins')
                       and o.queued_at > now() - interval '1 day')
  loop
    -- Every admin learns that it has gone out.
    update public.linked_watch_outbox o set claimed_at = now()
     where o.alert_id = a.id and o.channel = 'admins' and o.claimed_at is null;
    if found then
      return query select 'auto_alarm_sent'::text, ps.endpoint, ps.keys, ps.locale,
        jsonb_build_object(
          'event', a.id, 'alert', a.id, 'level', a.level, 'clear', false, 'drill', false,
          'gauge', a.signals_snapshot ->> 'subject',
          'value', round((a.signals_snapshot ->> 'value')::numeric, 2),
          'zone', jsonb_build_object('th', 'พื้นที่เชื่อมโยง อ.ไม้แก่น',
                                     'ms', 'Kawasan berkait Mai Kaen',
                                     'en', 'Mai Kaen linked area'))
        from public.profiles p join public.push_subscriptions ps on ps.user_id = p.user_id
       where p.role in ('admin', 'super_admin');
    end if;
    with claimed as (
      update public.linked_watch_outbox o set claimed_at = now()
       where o.alert_id = a.id and o.channel = 'push' and o.claimed_at is null
       returning o.tambon
    )
    select array_agg(c.tambon) into codes from claimed c
     -- Still on the Watch, and not given a stronger or equal alert of its own meanwhile.
     where c.tambon in (select t.tambon from public.alert_tambons t where t.alert_id = a.id)
       and not c.tambon = any (public.linked_watch_covered());
    continue when codes is null;
    return query select 'alert'::text, ps.endpoint, ps.keys, ps.locale,
      jsonb_build_object('id', a.id, 'level', a.level, 'messages', a.messages, 'drill', false)
      from public.push_subscriptions ps
     where ps.tambons && codes;
  end loop;
end $$;
revoke all on function public.linked_watch_push_due(text) from public, anon, authenticated;
grant execute on function public.linked_watch_push_due(text) to anon, authenticated;

-- Only people with a place in the four. Somebody with no place was told about the source alert
-- itself, and a second, weaker message about another district would only confuse.
create function public.linked_watch_line_due(p_token text)
returns table (alert_id uuid, level public.alert_level, messages jsonb,
               template_messages jsonb, next_update_at timestamptz, tambons integer,
               line_user_id text, locale text, placeless boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  a public.alerts;
  codes text[];
begin
  if not public.push_gate_ok(p_token) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not coalesce((select (s.value ->> 'enabled')::boolean from public.system_settings s
                    where s.key = 'linked_watch'), false) then
    return;
  end if;
  for a in
    select x.* from public.alerts x
     where x.cancelled_at is null and x.superseded_by is null and not x.is_drill
       and 'line' = any (x.channels)
       and x.id in (select o.alert_id from public.linked_watch_outbox o
                     where o.claimed_at is null and o.channel = 'line'
                       and o.queued_at > now() - interval '1 day')
  loop
    with claimed as (
      update public.linked_watch_outbox o set claimed_at = now()
       where o.alert_id = a.id and o.channel = 'line' and o.claimed_at is null
       returning o.tambon
    )
    select array_agg(c.tambon) into codes from claimed c
     where c.tambon in (select t.tambon from public.alert_tambons t where t.alert_id = a.id)
       and not c.tambon = any (public.linked_watch_covered());
    continue when codes is null;
    return query
      select a.id, a.level, a.messages,
             (select t.messages from public.alert_templates t where t.id = a.template_id),
             a.next_update_at,
             (select count(*)::integer from public.alert_tambons t where t.alert_id = a.id),
             p.line_user_id, p.preferred_locale::text, false
        from public.profiles p
       where p.line_user_id is not null
         and (p.home_tambon = any (codes)
              or exists (select 1 from public.saved_places sp
                          where sp.user_id = p.user_id and sp.notify and sp.tambon = any (codes)))
         and not exists (select 1 from public.line_follows f
                          where f.line_user_id = p.line_user_id and not f.following);
  end loop;
end $$;
revoke all on function public.linked_watch_line_due(text) from public, anon, authenticated;
grant execute on function public.linked_watch_line_due(text) to anon, authenticated;

create function public.linked_watch_line_sent(p_token text, p_alert uuid, p_recipients integer,
                                              p_failed integer, p_used integer, p_limit integer)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not public.push_gate_ok(p_token) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.alerts a
                  where a.id = p_alert and a.signals_snapshot ? 'linked') then
    return null;
  end if;
  return public.line_alert_recorded(p_alert, p_recipients, p_failed, p_used, p_limit);
end $$;
revoke all on function public.linked_watch_line_sent(text, uuid, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function
  public.linked_watch_line_sent(text, uuid, integer, integer, integer, integer)
  to anon, authenticated;

-------------------------------------------------------------------------------
-- 8. Every minute, in a job of its own, so a fault here cannot stop the alarm. While switched
--    off it returns at once without taking a lock.
-------------------------------------------------------------------------------
select cron.unschedule('jaga-linked-watch')
 where exists (select 1 from cron.job where jobname = 'jaga-linked-watch');
select cron.schedule('jaga-linked-watch', '* * * * *', 'select public.linked_watch_tick()');
